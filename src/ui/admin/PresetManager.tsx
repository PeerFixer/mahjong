import React, { useCallback, useEffect, useState } from 'react';
import { DEFAULT_RULE_CONFIG, validateRuleConfig, type RuleConfig } from '../../core';
import type { ManagedPreset } from '../../protocol';
import {
  ApiClientError,
  createAdminPreset,
  deleteAdminPreset,
  duplicateAdminPreset,
  fetchAdminPresets,
  reorderAdminPresets,
  setDefaultAdminPreset,
  updateAdminPreset,
} from '../../session';
import { RuleConfigEditor } from '../components/RuleConfigEditor';
import { formatRuleSetName, getRuleConfigTags } from '../utils/format';

export interface PresetManagerProps {
  onUnauthorized: () => void;
  onChanged?: () => void;
}

interface EditorState {
  readonly mode: 'create' | 'edit' | 'view';
  readonly presetId?: string;
  readonly name: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly config: RuleConfig;
}

export const PresetManager: React.FC<PresetManagerProps> = ({
  onUnauthorized,
  onChanged,
}) => {
  const [presets, setPresets] = useState<readonly ManagedPreset[]>([]);
  const [defaultPresetId, setDefaultPresetId] = useState<string>('henan_hun');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);

  const handleApiError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiClientError && err.code === 'UNAUTHORIZED') {
        onUnauthorized();
        return;
      }
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : '操作失败，请重试',
      });
    },
    [onUnauthorized],
  );

  const loadPresets = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAdminPresets();
      setPresets(data.presets);
      setDefaultPresetId(data.defaultPresetId);
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const handleDuplicate = async (preset: ManagedPreset) => {
    setBusyId(preset.id);
    setMessage(null);
    try {
      const res = await duplicateAdminPreset(preset.id);
      setMessage({ type: 'ok', text: `已复制生成自定义预设「${res.preset.name}」` });
      await loadPresets();
      onChanged?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleSetDefault = async (preset: ManagedPreset) => {
    setBusyId(preset.id);
    setMessage(null);
    try {
      const res = await setDefaultAdminPreset(preset.id);
      setDefaultPresetId(res.defaultPresetId);
      setMessage({ type: 'ok', text: `已将「${preset.name}」设为全站默认预设` });
      onChanged?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyId(null);
    }
  };

  const enabledCount = presets.filter((p) => p.enabled).length;

  const getPresetDisplayName = useCallback(
    (id: string) => presets.find((p) => p.id === id)?.name ?? id,
    [presets],
  );

  const handleToggleEnabled = async (preset: ManagedPreset) => {
    if (preset.enabled && enabledCount <= 1) return;
    setBusyId(preset.id);
    setMessage(null);
    try {
      const res = await updateAdminPreset(preset.id, { enabled: !preset.enabled });
      setDefaultPresetId(res.defaultPresetId);
      const fallbackName = getPresetDisplayName(res.defaultPresetId);
      setMessage({
        type: 'ok',
        text: res.fallbackToDefault
          ? `已停用「${preset.name}」，全站默认预设已自动回退至「${fallbackName}」`
          : `已${res.preset.enabled ? '启用' : '停用'}「${preset.name}」`,
      });
      await loadPresets();
      onChanged?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (preset: ManagedPreset) => {
    if (preset.isBuiltin) return;
    const confirmed = window.confirm(`确定要删除自定义预设「${preset.name}」吗？此操作不可撤销。`);
    if (!confirmed) return;

    setBusyId(preset.id);
    setMessage(null);
    try {
      const res = await deleteAdminPreset(preset.id);
      setDefaultPresetId(res.defaultPresetId);
      const fallbackName = getPresetDisplayName(res.defaultPresetId);
      setMessage({
        type: 'ok',
        text: res.fallbackToDefault
          ? `已删除「${preset.name}」，全站默认预设已自动回退至「${fallbackName}」`
          : `已删除自定义预设「${preset.name}」`,
      });
      await loadPresets();
      onChanged?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= presets.length) return;
    const reordered = [...presets];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);

    setBusyId(moved.id);
    setMessage(null);
    try {
      const res = await reorderAdminPresets(reordered.map((p) => p.id));
      setPresets(res.presets);
      setDefaultPresetId(res.defaultPresetId);
      onChanged?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEditor = async () => {
    if (!editor || editor.mode === 'view') return;
    const trimmedName = editor.name.trim();
    if (!trimmedName || trimmedName.length > 40) {
      setMessage({ type: 'err', text: '预设名称须为 1~40 个字符' });
      return;
    }
    const validation = validateRuleConfig(editor.config);
    if (!validation.valid) {
      setMessage({ type: 'err', text: `规则配置非法：${validation.errors.join('；')}` });
      return;
    }
    if (
      editor.config.ruleSetId === 'henan' &&
      !editor.config.enableHun &&
      editor.config.enableFourHunWin
    ) {
      setMessage({ type: 'err', text: '未启用混儿牌时不能开启四混儿必胡' });
      return;
    }

    setBusyId(editor.presetId ?? 'create');
    setMessage(null);
    try {
      if (editor.mode === 'create') {
        const res = await createAdminPreset({
          name: trimmedName,
          description: editor.description.trim(),
          enabled: editor.enabled,
          config: { ...editor.config, presetId: 'custom' },
        });
        setMessage({ type: 'ok', text: `已创建自定义预设「${res.preset.name}」` });
      } else if (editor.mode === 'edit' && editor.presetId) {
        const res = await updateAdminPreset(editor.presetId, {
          name: trimmedName,
          description: editor.description.trim(),
          enabled: editor.enabled,
          config: { ...editor.config, presetId: 'custom' },
        });
        setDefaultPresetId(res.defaultPresetId);
        const fallbackName = getPresetDisplayName(res.defaultPresetId);
        setMessage({
          type: 'ok',
          text: res.fallbackToDefault
            ? `已保存「${res.preset.name}」，因停用默认预设已自动回退至「${fallbackName}」`
            : `已保存「${res.preset.name}」`,
        });
      }
      setEditor(null);
      await loadPresets();
      onChanged?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-amber-100">玩法预设管理</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            内置 5 个预设（3 河南 + 2 国标）受只读保护（可启用/停用、复制为新预设、设为全站默认）；后台变更仅影响新房或等待席重新选定的房间，不影响进行中的对局。
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            setEditor({
              mode: 'create',
              name: '',
              description: '',
              enabled: true,
              config: { ...DEFAULT_RULE_CONFIG, presetId: 'custom' },
            })
          }
          className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs sm:text-sm shadow cursor-pointer transition"
        >
          + 新建自定义预设
        </button>
      </div>

      {/* Feedback Banner */}
      {message && (
        <div
          className={`p-3 rounded-xl border text-xs sm:text-sm flex items-center justify-between ${
            message.type === 'ok'
              ? 'bg-emerald-950/70 border-emerald-500/50 text-emerald-200'
              : 'bg-rose-950/80 border-rose-500/60 text-rose-200'
          }`}
        >
          <span>{message.text}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            className="text-xs opacity-75 hover:opacity-100 cursor-pointer"
          >
            关闭
          </button>
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="p-8 text-center text-slate-400 text-sm">正在加载预设列表...</div>
      ) : (
        <div className="space-y-3">
          {presets.map((preset, index) => {
            const isDefault = preset.id === defaultPresetId;
            const isRowBusy = busyId === preset.id;
            const isLastEnabled = preset.enabled && enabledCount <= 1;
            return (
              <div
                key={preset.id}
                className={`p-4 rounded-xl border flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition ${
                  !preset.enabled
                    ? 'bg-slate-900/45 border-slate-800/70 opacity-65'
                    : isDefault
                      ? 'bg-emerald-950/60 border-amber-400/60'
                      : 'bg-slate-900/75 border-slate-800'
                }`}
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-slate-500">#{index + 1}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        preset.config.ruleSetId === 'mcr'
                          ? 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                          : 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200'
                      }`}
                    >
                      {formatRuleSetName(preset.config.ruleSetId)}
                    </span>
                    <span className="font-bold text-base text-white">{preset.name}</span>
                    {preset.isBuiltin ? (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 text-[10px] font-semibold">
                        内置只读
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-semibold">
                        自定义
                      </span>
                    )}
                    {isDefault && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-extrabold">
                        全站默认
                      </span>
                    )}
                    {!preset.enabled && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-700 text-slate-300 text-[10px] font-semibold">
                        已停用
                      </span>
                    )}
                  </div>

                  {preset.description && (
                    <p className="text-xs text-slate-300/90">{preset.description}</p>
                  )}

                  <div className="flex flex-wrap gap-1.5 pt-0.5 text-[10px]">
                    {getRuleConfigTags(preset.config).map((tag) => (
                      <span
                        key={tag}
                        className={`px-1.5 py-0.5 rounded border ${
                          preset.config.ruleSetId === 'mcr'
                            ? 'bg-sky-950/70 text-sky-200 border-sky-800/70'
                            : 'bg-slate-800 text-slate-300 border-slate-700'
                        }`}
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isRowBusy || index === 0}
                    onClick={() => void handleMove(index, -1)}
                    className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200 text-xs cursor-pointer"
                    title="上移"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={isRowBusy || index === presets.length - 1}
                    onClick={() => void handleMove(index, 1)}
                    className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200 text-xs cursor-pointer"
                    title="下移"
                  >
                    ↓
                  </button>

                  {!isDefault && (
                    <button
                      type="button"
                      disabled={isRowBusy || !preset.enabled}
                      title={!preset.enabled ? '已停用的预设不能设为默认' : undefined}
                      onClick={() => void handleSetDefault(preset)}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 disabled:opacity-35 disabled:cursor-not-allowed border border-amber-400/50 text-amber-200 text-xs font-semibold cursor-pointer transition"
                    >
                      设为默认
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isRowBusy || isLastEnabled}
                    title={isLastEnabled ? '至少保留一个启用预设' : undefined}
                    onClick={() => void handleToggleEnabled(preset)}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition ${
                      preset.enabled
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-300 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer'
                        : 'bg-emerald-600/25 hover:bg-emerald-600/40 border-emerald-500/50 text-emerald-200 disabled:opacity-35 cursor-pointer'
                    }`}
                  >
                    {preset.enabled ? '停用' : '启用'}
                  </button>

                  <button
                    type="button"
                    disabled={isRowBusy}
                    onClick={() => void handleDuplicate(preset)}
                    className="px-2.5 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/40 text-sky-200 text-xs font-semibold cursor-pointer transition"
                  >
                    复制为新预设
                  </button>

                  {preset.isBuiltin ? (
                    <button
                      type="button"
                      onClick={() =>
                        setEditor({
                          mode: 'view',
                          presetId: preset.id,
                          name: preset.name,
                          description: preset.description,
                          enabled: preset.enabled,
                          config: { ...preset.config },
                        })
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs cursor-pointer"
                    >
                      查看规则
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() =>
                          setEditor({
                            mode: 'edit',
                            presetId: preset.id,
                            name: preset.name,
                            description: preset.description,
                            enabled: preset.enabled,
                            config: { ...preset.config },
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-semibold cursor-pointer"
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() => void handleDelete(preset)}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-900/60 hover:bg-rose-800 border border-rose-500/40 text-rose-200 text-xs font-semibold cursor-pointer"
                      >
                        删除
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Editor Modal */}
      {editor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="w-full max-w-4xl my-auto rounded-2xl bg-slate-950 border border-emerald-700/60 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-base font-bold text-amber-100">
                {editor.mode === 'create'
                  ? '新建自定义玩法预设'
                  : editor.mode === 'edit'
                    ? '编辑自定义玩法预设'
                    : '查看内置预设规则（只读）'}
              </h3>
              <button
                type="button"
                onClick={() => setEditor(null)}
                className="text-xs px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                关闭
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-300">
                    预设名称 (1~40 字符)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    disabled={editor.mode === 'view'}
                    value={editor.name}
                    onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                    placeholder="例如：好友娱乐快速 4 局"
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 focus:border-amber-400 focus:outline-none text-sm text-white disabled:opacity-60"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-emerald-300">
                    预设说明 (选填，最多 200 字符)
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    disabled={editor.mode === 'view'}
                    value={editor.description}
                    onChange={(e) => setEditor({ ...editor, description: e.target.value })}
                    placeholder="简述该玩法的特点"
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 focus:border-amber-400 focus:outline-none text-sm text-white disabled:opacity-60"
                  />
                </div>
              </div>

              {editor.mode !== 'view' && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editor.enabled}
                    onChange={(e) => setEditor({ ...editor, enabled: e.target.checked })}
                    className="accent-emerald-500"
                  />
                  启用该预设（前台开房列表可见）
                </label>
              )}

              <RuleConfigEditor
                config={editor.config}
                readOnly={editor.mode === 'view'}
                onChange={(nextConfig) => setEditor({ ...editor, config: nextConfig })}
              />
            </div>

            <div className="px-5 py-3.5 border-t border-slate-800 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setEditor(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                {editor.mode === 'view' ? '关闭' : '取消'}
              </button>
              {editor.mode !== 'view' && (
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void handleSaveEditor()}
                  className="px-6 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs sm:text-sm cursor-pointer transition"
                >
                  {busyId ? '保存中...' : '保存预设'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
