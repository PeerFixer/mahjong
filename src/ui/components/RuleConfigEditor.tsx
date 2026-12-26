import React from 'react';
import { validateRuleConfig, type RuleConfig } from '../../core';

export interface RuleConfigEditorProps {
  config: RuleConfig;
  readOnly?: boolean;
  onChange?: (next: RuleConfig) => void;
}

export const RuleConfigEditor: React.FC<RuleConfigEditorProps> = ({
  config,
  readOnly = false,
  onChange,
}) => {
  const update = (patch: Partial<RuleConfig>) => {
    if (readOnly || !onChange) return;
    const next: RuleConfig = {
      ...config,
      ...patch,
      presetId: 'custom',
    };
    if (!next.enableHun && next.enableFourHunWin) {
      onChange({ ...next, enableFourHunWin: false });
      return;
    }
    onChange(next);
  };

  const validation = validateRuleConfig(config);
  const extraErrors: string[] = [];
  if (!config.enableHun && config.enableFourHunWin) {
    extraErrors.push('未启用混儿牌时不能开启四混儿必胡');
  }
  const allErrors = [...validation.errors, ...extraErrors];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {/* 牌池与混儿 */}
        <div className="p-3.5 rounded-xl bg-slate-900/75 border border-slate-800 space-y-3">
          <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            牌池与混儿
          </h3>

          <ToggleRow
            label="牌池带风箭牌"
            hint={config.includeHonors ? '136张（含东南西北中发白）' : '108张（仅万条筒）'}
            checked={config.includeHonors}
            disabled={readOnly}
            onChange={(v) => update({ includeHonors: v })}
          />

          <ToggleRow
            label="启用混儿牌（癞子）"
            hint={config.enableHun ? '牌尾翻混，无混硬胡×2' : '纯素局，无混儿无硬胡'}
            checked={config.enableHun}
            disabled={readOnly}
            onChange={(v) =>
              update({
                enableHun: v,
                enableFourHunWin: v ? true : false,
              })
            }
          />

          <ToggleRow
            label="四混儿必胡"
            hint={config.enableHun ? '手牌集齐 4 张混儿直接胡牌 (×2)' : '需先启用混儿牌'}
            checked={config.enableHun && config.enableFourHunWin}
            disabled={readOnly || !config.enableHun}
            onChange={(v) => update({ enableFourHunWin: v })}
          />
        </div>

        {/* 胡牌与仲裁 */}
        <div className="p-3.5 rounded-xl bg-slate-900/75 border border-slate-800 space-y-3">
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
                disabled={readOnly}
                onClick={() => update({ winMode: 'self_draw_only' })}
                className={`px-2 py-1 text-xs rounded-md transition ${
                  readOnly ? 'cursor-default' : 'cursor-pointer'
                } ${
                  config.winMode === 'self_draw_only'
                    ? 'bg-emerald-600 text-white font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                仅自摸
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => update({ winMode: 'allow_discard' })}
                className={`px-2 py-1 text-xs rounded-md transition ${
                  readOnly ? 'cursor-default' : 'cursor-pointer'
                } ${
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
            disabled={readOnly}
            onChange={(v) => update({ allowRobbingKong: v })}
          />

          <ToggleRow
            label="一炮多响"
            hint={config.allowMultiWin ? '多人同时胡牌全部结算' : '逆时针最近一家截胡'}
            checked={config.allowMultiWin}
            disabled={readOnly}
            onChange={(v) => update({ allowMultiWin: v })}
          />

          <ToggleRow
            label="过水限制"
            hint="弃胡后摸牌前禁点炮；弃碰同牌同圈禁碰"
            checked={config.enablePassRestriction}
            disabled={readOnly}
            onChange={(v) => update({ enablePassRestriction: v })}
          />
        </div>

        {/* 计分与局制 */}
        <div className="p-3.5 rounded-xl bg-slate-900/75 border border-slate-800 space-y-3">
          <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
            计分与局制
          </h3>

          <ToggleRow
            label="开局下跑"
            hint="发牌前四家各选 0~3 跑，不参与翻倍"
            checked={config.enableXiaPao}
            disabled={readOnly}
            onChange={(v) => update({ enableXiaPao: v })}
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-slate-200">基础底分</span>
            <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-700">
              {([1, 2, 5] as const).map((score) => (
                <button
                  key={score}
                  type="button"
                  disabled={readOnly}
                  onClick={() => update({ baseScore: score })}
                  className={`px-2 py-1 text-xs rounded-md transition ${
                    readOnly ? 'cursor-default' : 'cursor-pointer'
                  } ${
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
                  disabled={readOnly}
                  onClick={() => update({ dealerExtraBase: extra })}
                  className={`px-2 py-1 text-xs rounded-md transition ${
                    readOnly ? 'cursor-default' : 'cursor-pointer'
                  } ${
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
            disabled={readOnly}
            onChange={(v) => update({ keepKongOnDraw: v })}
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium text-slate-200">局制模式</span>
            <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-700">
              <button
                type="button"
                disabled={readOnly}
                onClick={() => update({ matchMode: 'fixed' })}
                className={`px-2 py-1 text-xs rounded-md transition ${
                  readOnly ? 'cursor-default' : 'cursor-pointer'
                } ${
                  config.matchMode === 'fixed'
                    ? 'bg-emerald-600 text-white font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                定局制
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => update({ matchMode: 'free' })}
                className={`px-2 py-1 text-xs rounded-md transition ${
                  readOnly ? 'cursor-default' : 'cursor-pointer'
                } ${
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
                    disabled={readOnly}
                    onClick={() => update({ totalRounds: rounds })}
                    className={`px-2 py-1 text-xs rounded-md transition ${
                      readOnly ? 'cursor-default' : 'cursor-pointer'
                    } ${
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

      {allErrors.length > 0 && (
        <div className="p-2.5 rounded-lg bg-rose-950/70 border border-rose-500/60 text-rose-200 text-xs">
          配置校验失败：{allErrors.join('；')}
        </div>
      )}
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
      disabled ? 'opacity-65 cursor-default' : 'cursor-pointer'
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
