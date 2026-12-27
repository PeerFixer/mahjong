import React, { useState } from 'react';
import type { RuleConfig } from '../../core';
import {
  BUILTIN_PRESETS,
  DEFAULT_RULE_CONFIG,
  validateRuleConfig,
  type BuiltinPresetId,
} from '../../core';
import { formatRuleSummary, getRuleConfigTags } from '../utils/format';
import { RuleConfigEditor } from './RuleConfigEditor';

export interface SetupPanelProps {
  initialConfig?: RuleConfig;
  onStartMatch: (config: RuleConfig) => void;
}

const BUILTIN_ID_SET: ReadonlySet<string> = new Set(BUILTIN_PRESETS.map((p) => p.id));

export const SetupPanel: React.FC<SetupPanelProps> = ({
  initialConfig = DEFAULT_RULE_CONFIG,
  onStartMatch,
}) => {
  const [config, setConfig] = useState<RuleConfig>(initialConfig);
  const [activePreset, setActivePreset] = useState<BuiltinPresetId | 'custom'>(
    BUILTIN_ID_SET.has(initialConfig.presetId)
      ? (initialConfig.presetId as BuiltinPresetId)
      : 'custom',
  );

  const handleSelectPreset = (presetId: BuiltinPresetId) => {
    const preset = BUILTIN_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePreset(presetId);
    setConfig({ ...preset.config });
  };

  const handleCustomChange = (next: RuleConfig) => {
    setActivePreset('custom');
    setConfig(next);
  };

  const validation = validateRuleConfig(config);
  const henanPresets = BUILTIN_PRESETS.filter((p) => p.config.ruleSetId === 'henan');
  const mcrPresets = BUILTIN_PRESETS.filter((p) => p.config.ruleSetId === 'mcr');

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
                  麻将双玩法 · 单机对战台
                </h1>
                <p className="text-xs sm:text-sm text-emerald-300/80">
                  支持河南麻将 & 国标麻将（1998 81番）· 1 真人 vs 3 本地策略 AI · 严格零和计分与完整回放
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
          {/* Grouped Presets */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-emerald-300">
                1. 选择玩法预设
              </h2>
              <span className="text-xs text-slate-400">
                支持河南麻将 / 国标麻将一键切换，下方可微调细节
              </span>
            </div>

            {/* Henan Group */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold">
                  河南麻将
                </span>
                <span className="text-[11px] text-slate-400">带混儿 / 推倒胡 / 下跑与杠分</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {henanPresets.map((preset) => {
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
                        <span className="font-bold text-sm text-slate-100">{preset.name}</span>
                        {isSelected && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 shrink-0">
                            已选
                          </span>
                        )}
                      </div>
                      <p className="text-xs leading-relaxed text-slate-300/90">
                        {preset.description}
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {getRuleConfigTags(preset.config)
                          .slice(0, 4)
                          .map((tag) => (
                            <span
                              key={tag}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700"
                            >
                              {tag}
                            </span>
                          ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* MCR Group */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-400/40 text-sky-300 text-xs font-bold">
                  国标麻将 (MCR 1998)
                </span>
                <span className="text-[11px] text-slate-400">
                  144 张带花 · 81 番种体系 · 允许吃牌 · 8 分底严格轮庄
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {mcrPresets.map((preset) => {
                  const isSelected = activePreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset.id)}
                      className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-sky-950/65 border-amber-400 ring-2 ring-amber-400/35 shadow-lg shadow-sky-950/50'
                          : 'bg-slate-900/70 border-slate-700/80 hover:border-sky-500/60 hover:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="font-bold text-sm text-slate-100">{preset.name}</span>
                        {isSelected && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 shrink-0">
                            已选
                          </span>
                        )}
                      </div>
                      <p className="text-xs leading-relaxed text-slate-300/90">
                        {preset.description}
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {getRuleConfigTags(preset.config)
                          .slice(0, 5)
                          .map((tag) => (
                            <span
                              key={tag}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-sky-950/80 text-sky-200 border border-sky-800/70"
                            >
                              {tag}
                            </span>
                          ))}
                      </div>
                    </button>
                  );
                })}
              </div>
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

            <RuleConfigEditor config={config} onChange={handleCustomChange} />
          </section>

          {/* Footer Action */}
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-slate-800">
            <div className="text-xs text-slate-400">
              当前规则摘要：
              <span className="text-slate-200 font-medium">{formatRuleSummary(config)}</span>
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
