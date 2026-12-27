import React from 'react';
import {
  HENAN_HUN_PRESET,
  MCR_STANDARD_PRESET,
  resolveMinFan,
  validateRuleConfig,
  type RuleConfig,
  type RuleSetId,
} from '../../core';

export interface RuleConfigEditorProps {
  config: RuleConfig;
  readOnly?: boolean;
  /** 允许直接切换玩法大类（河南麻将 / 国标麻将），默认可编辑时开启 */
  allowRuleSetSwitch?: boolean;
  onChange?: (next: RuleConfig) => void;
}

export const RuleConfigEditor: React.FC<RuleConfigEditorProps> = ({
  config,
  readOnly = false,
  allowRuleSetSwitch = true,
  onChange,
}) => {
  const isMcr = config.ruleSetId === 'mcr';
  const currentMinFan = resolveMinFan(config);

  const handleSwitchRuleSet = (target: RuleSetId) => {
    if (readOnly || !onChange || target === config.ruleSetId) return;
    if (target === 'mcr') {
      onChange({
        ...MCR_STANDARD_PRESET,
        presetId: 'custom',
      });
    } else {
      onChange({
        ...HENAN_HUN_PRESET,
        presetId: 'custom',
      });
    }
  };

  const update = (patch: Partial<RuleConfig>) => {
    if (readOnly || !onChange) return;
    const next: RuleConfig = {
      ...config,
      ...patch,
      presetId: 'custom',
    };
    if (next.ruleSetId === 'henan' && !next.enableHun && next.enableFourHunWin) {
      onChange({ ...next, enableFourHunWin: false });
      return;
    }
    onChange(next);
  };

  const validation = validateRuleConfig(config);
  const extraErrors: string[] = [];
  if (config.ruleSetId === 'henan' && !config.enableHun && config.enableFourHunWin) {
    extraErrors.push('未启用混儿牌时不能开启四混儿必胡');
  }
  const allErrors = [...validation.errors, ...extraErrors];

  return (
    <div className="space-y-3.5">
      {/* Gameplay Family Switcher */}
      {allowRuleSetSwitch && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
          <div>
            <div className="text-xs font-semibold text-slate-300">玩法体系</div>
            <div className="text-[11px] text-slate-400">
              {isMcr
                ? '国家体育总局 1998 版国标麻将（81 番种 · 8 分底 · 严格轮庄）'
                : '河南推倒胡 / 郑州带混体系（支持混儿牌、下跑与独立杠分）'}
            </div>
          </div>

          <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-700">
            <button
              type="button"
              disabled={readOnly}
              onClick={() => handleSwitchRuleSet('henan')}
              className={`px-3 py-1.5 text-xs rounded-md transition ${
                readOnly ? 'cursor-default' : 'cursor-pointer'
              } ${
                !isMcr
                  ? 'bg-emerald-600 text-white font-bold shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              河南麻将
            </button>
            <button
              type="button"
              disabled={readOnly}
              onClick={() => handleSwitchRuleSet('mcr')}
              className={`px-3 py-1.5 text-xs rounded-md transition ${
                readOnly ? 'cursor-default' : 'cursor-pointer'
              } ${
                isMcr
                  ? 'bg-sky-600 text-white font-bold shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              国标麻将 (MCR)
            </button>
          </div>
        </div>
      )}

      {isMcr ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {/* 国标牌池与动作 */}
          <div className="p-3.5 rounded-xl bg-slate-900/75 border border-sky-900/50 space-y-3">
            <h3 className="text-xs font-semibold text-sky-300 uppercase tracking-wider">
              牌池与吃牌
            </h3>

            <ToggleRow
              label="启用花牌（8 张）"
              hint={
                config.includeFlowers
                  ? '144张（含春夏秋冬梅兰竹菊，系统自动补花）'
                  : '136张（无花牌，仅万条筒与风箭）'
              }
              checked={config.includeFlowers}
              disabled={readOnly}
              onChange={(v) => update({ includeFlowers: v })}
            />

            <ToggleRow
              label="允许吃牌"
              hint={config.allowChi ? '仅下家可吃上家打出的序数牌' : '关闭吃牌，仅可碰/杠'}
              checked={config.allowChi}
              disabled={readOnly}
              onChange={(v) => update({ allowChi: v })}
            />

            <div className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 text-[11px] text-slate-400 space-y-1">
              <div className="text-slate-300 font-medium">国标固定规则口径</div>
              <div>• 含风箭牌（136 基础张）· 无混儿 · 无下跑 · 无独立杠分</div>
              <div>• 严格每局逆时针轮庄，每 4 局推进 1 个圈风</div>
            </div>
          </div>

          {/* 起胡门槛与仲裁 */}
          <div className="p-3.5 rounded-xl bg-slate-900/75 border border-sky-900/50 space-y-3">
            <h3 className="text-xs font-semibold text-sky-300 uppercase tracking-wider">
              起胡门槛与仲裁
            </h3>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium text-slate-200">起胡番数门槛</div>
                  <div className="text-[11px] text-slate-400">花牌番数不计入起胡门槛</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-700">
                    {([0, 8] as const).map((fan) => (
                      <button
                        key={fan}
                        type="button"
                        disabled={readOnly}
                        onClick={() => update({ minFan: fan })}
                        className={`px-2 py-1 text-xs rounded-md transition ${
                          readOnly ? 'cursor-default' : 'cursor-pointer'
                        } ${
                          currentMinFan === fan
                            ? 'bg-sky-600 text-white font-semibold'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {fan === 0 ? '0 番' : '8 番'}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={88}
                    step={1}
                    disabled={readOnly}
                    value={currentMinFan}
                    onChange={(e) => {
                      const raw = e.target.value;
                      if (raw === '') {
                        update({ minFan: 0 });
                        return;
                      }
                      const parsed = Number.parseInt(raw, 10);
                      if (!Number.isNaN(parsed) && parsed >= 0) {
                        update({ minFan: parsed });
                      }
                    }}
                    aria-label="自定义起胡番数"
                    className="w-14 px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 focus:border-sky-400 focus:outline-none text-xs text-center font-mono text-amber-200 disabled:opacity-60"
                  />
                </div>
              </div>
            </div>

            <ToggleRow
              label="一炮多响"
              hint={
                config.allowMultiWin
                  ? '多人同时点炮胡牌全部结算'
                  : '国标默认：逆时针最近一家截胡'
              }
              checked={config.allowMultiWin}
              disabled={readOnly}
              onChange={(v) => update({ allowMultiWin: v })}
            />

            <ToggleRow
              label="允许抢杠胡"
              hint="仅针对补杠生效，禁止抢暗杠，按普通点炮结算"
              checked={config.allowRobbingKong}
              disabled={readOnly}
              onChange={(v) => update({ allowRobbingKong: v })}
            />

            <ToggleRow
              label="过水限制"
              hint="弃胡后摸牌前禁点炮；弃碰同圈禁碰（不限吃）"
              checked={config.enablePassRestriction}
              disabled={readOnly}
              onChange={(v) => update({ enablePassRestriction: v })}
            />
          </div>

          {/* 计分与整场局制 */}
          <div className="p-3.5 rounded-xl bg-slate-900/75 border border-sky-900/50 space-y-3">
            <h3 className="text-xs font-semibold text-sky-300 uppercase tracking-wider">
              计分与整场局制
            </h3>

            <div className="p-2.5 rounded-lg bg-slate-950/75 border border-slate-800 text-[11px] text-slate-300 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">标准底分</span>
                <span className="font-bold text-amber-300">{config.baseScore} 分底</span>
              </div>
              <div className="text-slate-400">
                自摸：三家各付 <span className="text-slate-200">{config.baseScore} + 番</span>
              </div>
              <div className="text-slate-400">
                点炮：放炮者付 <span className="text-slate-200">{config.baseScore} + 番</span>，另两家各付{' '}
                <span className="text-slate-200">{config.baseScore}</span>
              </div>
            </div>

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
                      ? 'bg-sky-600 text-white font-semibold'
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
                      ? 'bg-sky-600 text-white font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  自由局
                </button>
              </div>
            </div>

            {config.matchMode === 'fixed' && (
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium text-slate-200">总局数</div>
                  <div className="text-[11px] text-slate-400">4局=东风圈 · 16局=四圈</div>
                </div>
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
      ) : (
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
      )}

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
