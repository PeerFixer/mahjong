import React, { useState } from 'react';
import type { RuleConfig } from '../../core';
import {
  BUILTIN_PRESETS,
  DEFAULT_RULE_CONFIG,
  validateRuleConfig,
  type BuiltinHenanPresetId,
} from '../../core';

export interface SetupPanelProps {
  initialConfig?: RuleConfig;
  onStartMatch: (config: RuleConfig) => void;
}

export const SetupPanel: React.FC<SetupPanelProps> = ({
  initialConfig = DEFAULT_RULE_CONFIG,
  onStartMatch,
}) => {
  const [config, setConfig] = useState<RuleConfig>(initialConfig);
  const [activePreset, setActivePreset] = useState<BuiltinHenanPresetId | 'custom'>(
    initialConfig.presetId === 'henan_hun' ||
      initialConfig.presetId === 'henan_plain' ||
      initialConfig.presetId === 'henan_nowind'
      ? initialConfig.presetId
      : 'custom',
  );

  const handleSelectPreset = (presetId: BuiltinHenanPresetId) => {
    const preset = BUILTIN_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePreset(presetId);
    setConfig({ ...preset.config });
  };

  const updateConfig = (patch: Partial<RuleConfig>) => {
    setActivePreset('custom');
    setConfig((prev) => {
      const next: RuleConfig = {
        ...prev,
        ...patch,
        presetId: 'custom',
      };
      if (!next.enableHun && next.enableFourHunWin) {
        return { ...next, enableFourHunWin: false };
      }
      return next;
    });
  };

  const validation = validateRuleConfig(config);

  return (
    <div className="min-h-screen w-full mahjong-felt flex items-center justify-center p-4 sm:p-8 overflow-y-auto">
      <div className="w-full max-w-5xl bg-slate-950/85 backdrop-blur-md border border-emerald-700/50 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-emerald-800/60 bg-gradient-to-r from-emerald-950/90 via-slate-900/90 to-emerald-950/90 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-300 font-bold text-lg">
                中
              </span>
              <div>
                <h1 className="text-xl sm:text-2xl font-bold tracking-wide text-amber-100">
                  河南麻将 · 单机对战台
                </h1>
                <p className="text-xs sm:text-sm text-emerald-300/80">
                  1 名真人玩家（南/底位） vs 3 名本地策略 AI · 严格零和计分与完整牌谱回放
                </p>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-full bg-emerald-900/70 border border-emerald-600/40 text-emerald-200">
              {activePreset === 'custom'
                ? '自定义规则'
                : BUILTIN_PRESETS.find((p) => p.id === activePreset)?.name}
            </span>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {/* Presets */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-emerald-300">
                1. 选择玩法预设
              </h2>
              <span className="text-xs text-slate-400">点击卡片快速应用预设，下方可微调细节</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {BUILTIN_PRESETS.map((preset) => {
                const isSelected = activePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-900/55 border-amber-400 ring-2 ring-amber-400/35 shadow-lg shadow-emerald-950/50'
                        : 'bg-slate-900/70 border-slate-700/80 hover:border-emerald-500/60 hover:bg-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="font-bold text-base text-slate-100">{preset.name}</span>
                      {isSelected && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-400 text-slate-950">
                          已选
                        </span>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-slate-300/90">{preset.description}</p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                        {preset.config.includeHonors ? '136张带风' : '108张无风'}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                        {preset.config.enableHun ? '带混儿' : '纯素无混'}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                        {preset.config.winMode === 'self_draw_only' ? '仅自摸' : '可点炮'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Rule Fine-tuning */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-emerald-300">
                2. 规则微调配置
              </h2>
              {activePreset === 'custom' && (
                <span className="text-xs px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                  已进入自定义配置 (custom)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* 牌池与混儿 */}
              <div className="p-4 rounded-xl bg-slate-900/75 border border-slate-800 space-y-3">
                <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  牌池与混儿
                </h3>

                <ToggleRow
                  label="牌池带风箭牌"
                  hint={config.includeHonors ? '136张（含东南西北中发白）' : '108张（仅万条筒）'}
                  checked={config.includeHonors}
                  onChange={(v) => updateConfig({ includeHonors: v })}
                />

                <ToggleRow
                  label="启用混儿牌（癞子）"
                  hint={config.enableHun ? '牌尾翻混，含混可百搭，无混硬胡×2' : '纯素局，无混儿无硬胡'}
                  checked={config.enableHun}
                  onChange={(v) =>
                    updateConfig({
                      enableHun: v,
                      enableFourHunWin: v ? true : false,
                    })
                  }
                />

                <ToggleRow
                  label="四混儿必胡"
                  hint={config.enableHun ? '手牌集齐 4 张混儿直接胡牌 (×2)' : '需先启用混儿牌'}
                  checked={config.enableHun && config.enableFourHunWin}
                  disabled={!config.enableHun}
                  onChange={(v) => updateConfig({ enableFourHunWin: v })}
                />
              </div>

              {/* 胡牌与响应 */}
              <div className="p-4 rounded-xl bg-slate-900/75 border border-slate-800 space-y-3">
                <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  胡牌与仲裁
                </h3>

                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-slate-200">胡牌方式</div>
                    <div className="text-[11px] text-slate-400">仅自摸模式下仍可抢杠胡</div>
                  </div>
                  <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-700">
                    <button
                      type="button"
                      onClick={() => updateConfig({ winMode: 'self_draw_only' })}
                      className={`px-2.5 py-1 text-xs rounded-md transition cursor-pointer ${
                        config.winMode === 'self_draw_only'
                          ? 'bg-emerald-600 text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      仅自摸
                    </button>
                    <button
                      type="button"
                      onClick={() => updateConfig({ winMode: 'allow_discard' })}
                      className={`px-2.5 py-1 text-xs rounded-md transition cursor-pointer ${
                        config.winMode === 'allow_discard'
                          ? 'bg-emerald-600 text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      可点炮
                    </button>
                  </div>
                </div>

                <ToggleRow
                  label="允许抢杠胡"
                  hint="补杠时他家可抢杠胡，被抢者包赔三家"
                  checked={config.allowRobbingKong}
                  onChange={(v) => updateConfig({ allowRobbingKong: v })}
                />

                <ToggleRow
                  label="一炮多响"
                  hint={config.allowMultiWin ? '多人同时胡牌全部结算' : '逆时针最近一家截胡'}
                  checked={config.allowMultiWin}
                  onChange={(v) => updateConfig({ allowMultiWin: v })}
                />

                <ToggleRow
                  label="过水限制"
                  hint="弃胡后摸牌前禁点炮；弃碰同牌同圈禁碰"
                  checked={config.enablePassRestriction}
                  onChange={(v) => updateConfig({ enablePassRestriction: v })}
                />
              </div>

              {/* 计分与局制 */}
              <div className="p-4 rounded-xl bg-slate-900/75 border border-slate-800 space-y-3">
                <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  计分与局制
                </h3>

                <ToggleRow
                  label="开局下跑"
                  hint="发牌前四家各选 0~3 跑，不参与翻倍"
                  checked={config.enableXiaPao}
                  onChange={(v) => updateConfig({ enableXiaPao: v })}
                />

                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-200">基础底分</span>
                  <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-700">
                    {([1, 2, 5] as const).map((score) => (
                      <button
                        key={score}
                        type="button"
                        onClick={() => updateConfig({ baseScore: score })}
                        className={`px-2.5 py-1 text-xs rounded-md transition cursor-pointer ${
                          config.baseScore === score
                            ? 'bg-emerald-600 text-white font-semibold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {score} 分
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-200">庄家加底</span>
                  <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-700">
                    {([0, 1] as const).map((extra) => (
                      <button
                        key={extra}
                        type="button"
                        onClick={() => updateConfig({ dealerExtraBase: extra })}
                        className={`px-2.5 py-1 text-xs rounded-md transition cursor-pointer ${
                          config.dealerExtraBase === extra
                            ? 'bg-emerald-600 text-white font-semibold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {extra === 0 ? '不加底' : '+1 分'}
                      </button>
                    ))}
                  </div>
                </div>

                <ToggleRow
                  label="荒庄不荒杠"
                  hint={config.keepKongOnDraw ? '流局保留已生效杠分' : '流局杠分全部作废'}
                  checked={config.keepKongOnDraw}
                  onChange={(v) => updateConfig({ keepKongOnDraw: v })}
                />

                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-200">局制模式</span>
                  <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-700">
                    <button
                      type="button"
                      onClick={() => updateConfig({ matchMode: 'fixed' })}
                      className={`px-2.5 py-1 text-xs rounded-md transition cursor-pointer ${
                        config.matchMode === 'fixed'
                          ? 'bg-emerald-600 text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      定局制
                    </button>
                    <button
                      type="button"
                      onClick={() => updateConfig({ matchMode: 'free' })}
                      className={`px-2.5 py-1 text-xs rounded-md transition cursor-pointer ${
                        config.matchMode === 'free'
                          ? 'bg-emerald-600 text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      自由局
                    </button>
                  </div>
                </div>

                {config.matchMode === 'fixed' && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-200">总局数</span>
                    <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-700">
                      {([4, 8, 16] as const).map((rounds) => (
                        <button
                          key={rounds}
                          type="button"
                          onClick={() => updateConfig({ totalRounds: rounds })}
                          className={`px-2.5 py-1 text-xs rounded-md transition cursor-pointer ${
                            config.totalRounds === rounds
                              ? 'bg-amber-500 text-slate-950 font-semibold'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {rounds} 局
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {!validation.valid && (
            <div className="p-3 rounded-lg bg-rose-950/70 border border-rose-500/60 text-rose-200 text-xs">
              配置校验失败：{validation.errors.join('；')}
            </div>
          )}

          {/* Footer Action */}
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-slate-800">
            <div className="text-xs text-slate-400">
              当前规则摘要：
              <span className="text-slate-200 font-medium">
                {config.includeHonors ? '136张' : '108张'} ·{' '}
                {config.enableHun ? '带混儿' : '纯素'} ·{' '}
                {config.winMode === 'self_draw_only' ? '仅自摸' : '允许点炮'} ·{' '}
                {config.enableXiaPao ? '下跑' : '无下跑'} · 底分 {config.baseScore} ·{' '}
                {config.matchMode === 'fixed' ? `定局 ${config.totalRounds} 局` : '自由无限局'}
              </span>
            </div>
            <button
              type="button"
              disabled={!validation.valid}
              onClick={() => onStartMatch(config)}
              className="w-full sm:w-auto px-8 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 disabled:opacity-50 text-slate-950 font-bold text-base shadow-lg shadow-amber-500/25 transition cursor-pointer"
            >
              开始对局
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface ToggleRowProps {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}

const ToggleRow: React.FC<ToggleRowProps> = ({
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}) => (
  <label
    className={`flex items-center justify-between gap-3 ${
      disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
    }`}
  >
    <div>
      <div className="text-sm font-medium text-slate-200">{label}</div>
      <div className="text-[11px] text-slate-400">{hint}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
        checked
          ? 'bg-emerald-500 border-emerald-400'
          : 'bg-slate-800 border-slate-600'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-1'
        }`}
      />
    </button>
  </label>
);
