import React from 'react';
import type {
  ReplayRecord,
  RoundSettlement,
  RuleConfig,
  SeatIndex,
  TileKind,
  Wind,
} from '../../core';
import type { MatchSummary } from '../../session';
import {
  formatMeldType,
  formatPrevalentWind,
  formatSeatLabel,
  formatTileKindName,
  formatTileName,
  formatWind,
  formatWinType,
  sortHandTiles,
} from '../utils/format';
import { TileView } from './TileView';

export interface SettlementModalProps {
  roundIndex: number;
  settlement: RoundSettlement;
  hunKind: TileKind | null;
  config?: RuleConfig;
  prevalentWind?: Wind;
  seatWinds?: readonly [Wind, Wind, Wind, Wind];
  matchSummary: MatchSummary;
  latestReplay: ReplayRecord | null;
  seatNames?: readonly [string, string, string, string];
  isHost?: boolean;
  onNextRound: () => void;
  onRematch?: () => void;
  onBackToWaiting?: () => void;
  onEnterReplay: () => void;
  onResetToSetup: () => void;
  onInspectBoard: () => void;
}

const SEATS: readonly SeatIndex[] = [0, 1, 2, 3];

export const SettlementModal: React.FC<SettlementModalProps> = ({
  roundIndex,
  settlement,
  hunKind,
  config,
  prevalentWind,
  seatWinds,
  matchSummary,
  latestReplay,
  seatNames,
  isHost = true,
  onNextRound,
  onRematch,
  onBackToWaiting,
  onEnterReplay,
  onResetToSetup,
  onInspectBoard,
}) => {
  const isMcr = config?.ruleSetId === 'mcr';
  const isWin = settlement.outcome === 'win';
  const isMatchComplete = matchSummary.isMatchComplete;
  const labelOf = (seat: SeatIndex) => seatNames?.[seat] ?? formatSeatLabel(seat, 0);

  const rankedSeats = [...SEATS].sort(
    (a, b) => matchSummary.scores[b] - matchSummary.scores[a],
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-4xl my-auto rounded-2xl bg-slate-950/95 border border-amber-400/45 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 bg-gradient-to-r from-emerald-950/90 via-slate-900 to-emerald-950/90 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className={`px-3 py-1 rounded-lg font-extrabold text-sm ${
                isWin
                  ? 'bg-gradient-to-r from-amber-500 to-rose-500 text-white'
                  : 'bg-slate-700 text-slate-200'
              }`}
            >
              {isWin ? formatWinType(settlement.winType) : '流局荒庄'}
            </span>
            <div>
              <h2 className="text-lg font-bold text-white flex flex-wrap items-center gap-2">
                {isMcr && prevalentWind && (
                  <span className="text-xs px-2 py-0.5 rounded bg-sky-500/20 text-sky-200 border border-sky-400/40 font-semibold">
                    {formatPrevalentWind(prevalentWind)}
                  </span>
                )}
                <span>第 {roundIndex} 局结算明细</span>
                {isMatchComplete && (
                  <span className="text-xs px-2 py-0.5 rounded bg-amber-400/20 text-amber-300 border border-amber-400/40">
                    整场定局已结束
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {isMcr && (
                  <span className="mr-3">
                    下局圈风：
                    <strong className="text-sky-300">
                      {formatPrevalentWind(settlement.nextPrevalentWind)}
                    </strong>
                  </span>
                )}
                下局庄家：
                <strong className="text-amber-300">
                  {labelOf(settlement.nextDealerSeat)}
                </strong>
                {settlement.loserSeat !== undefined && (
                  <span className="ml-3">
                    {settlement.winType === 'robbing_kong' ? '被抢杠者：' : '放炮者：'}
                    <strong className="text-rose-300">
                      {labelOf(settlement.loserSeat)}
                    </strong>
                  </span>
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onInspectBoard}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-medium cursor-pointer transition"
          >
            收起查看桌面
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-6 space-y-5 overflow-y-auto">
          {/* Winners Hands & Scoring Breakdown */}
          {isWin ? (
            <div className="space-y-4">
              {settlement.winners.map((winner) => {
                const { sorted } = sortHandTiles(winner.hand, hunKind, winner.winTile);
                const winnerFlowers = winner.flowers ?? [];
                const baseFan = winner.baseFan ?? winner.totalFan ?? 0;
                const flowerFan = winner.flowerFan ?? winnerFlowers.length;
                const totalFan = winner.totalFan ?? baseFan + flowerFan;
                const sortedFanItems = isMcr
                  ? [...winner.multipliers].sort((a, b) => (b.fan ?? 0) - (a.fan ?? 0))
                  : winner.multipliers;

                return (
                  <div
                    key={winner.seat}
                    className="p-4 rounded-xl bg-slate-900/90 border border-amber-500/35 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 text-xs font-bold">
                          胡牌赢家
                        </span>
                        {seatWinds && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-600 text-emerald-300 text-xs font-bold">
                            {formatWind(seatWinds[winner.seat])}风
                          </span>
                        )}
                        <span className="font-bold text-base text-white">
                          {labelOf(winner.seat)}
                        </span>
                      </div>

                      {isMcr ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300">
                            底分 <strong className="text-amber-300">{winner.baseScore}</strong>
                          </span>
                          <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/40 text-sky-200">
                            基本番 <strong>{baseFan}</strong>
                          </span>
                          {flowerFan > 0 && (
                            <span className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-400/40 text-rose-200">
                              花牌 <strong>+{flowerFan}</strong>
                            </span>
                          )}
                          <span className="px-2.5 py-0.5 rounded bg-amber-500/25 border border-amber-400/60 text-amber-200 font-extrabold">
                            总计 {totalFan} 番
                          </span>
                        </div>
                      ) : (
                        <div className="text-xs text-slate-300">
                          底分 <strong className="text-amber-300">{winner.baseScore}</strong> · 总倍数{' '}
                          <strong className="text-amber-300">×{winner.totalMultiplier}</strong>
                        </div>
                      )}
                    </div>

                    {/* Hand + Win Tile + Melds + Flowers */}
                    <div className="flex flex-wrap items-center gap-3 p-3 rounded-lg bg-emerald-950/50 border border-emerald-800/40">
                      <div className="flex flex-wrap items-center gap-1">
                        {sorted.map((tid) => (
                          <TileView key={tid} tileId={tid} size="sm" hunKind={hunKind} />
                        ))}
                        <div className="ml-2 pl-2 border-l border-emerald-700/50 flex items-center gap-1">
                          <TileView
                            tileId={winner.winTile}
                            size="sm"
                            hunKind={hunKind}
                            isWinTile
                          />
                          <span className="text-[10px] text-rose-300 font-semibold">胡</span>
                        </div>
                      </div>

                      {winner.melds.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pl-2 border-l border-white/10">
                          {winner.melds.map((meld, idx) => (
                            <div
                              key={idx}
                              className="flex items-center gap-0.5 bg-black/30 px-1.5 py-1 rounded border border-white/10"
                            >
                              {meld.tiles.map((tid) => (
                                <TileView
                                  key={tid}
                                  tileId={tid}
                                  size="xs"
                                  hunKind={hunKind}
                                />
                              ))}
                              <span className="ml-1 text-[10px] text-slate-400">
                                {formatMeldType(meld.type)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {isMcr && winnerFlowers.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pl-2 border-l border-rose-400/25">
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-400/40 text-rose-200 text-[10px] font-bold">
                            花 ×{winnerFlowers.length}
                          </span>
                          {winnerFlowers.map((fid) => (
                            <TileView
                              key={fid}
                              tileId={fid}
                              size="xs"
                              title={formatTileName(fid)}
                            />
                          ))}
                        </div>
                      )}
                    </div>

                    {/* MCR 81-Fan Breakdown Table vs Henan Multipliers */}
                    {isMcr ? (
                      <div className="rounded-lg bg-slate-950/85 border border-slate-800 overflow-hidden">
                        <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
                          <span className="font-semibold text-sky-300">
                            国标 81 番逐项明细（按番值降序）
                          </span>
                          <span className="text-slate-400">共 {sortedFanItems.length} 项</span>
                        </div>

                        {sortedFanItems.length > 0 ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:gap-px bg-slate-800/60">
                            {sortedFanItems.map((item, idx) => {
                              const isFlowerItem =
                                item.code === 'flower_tiles' ||
                                item.code === 'flower' ||
                                item.label.includes('花牌');
                              const count = item.count ?? 1;
                              return (
                                <div
                                  key={`${item.code}-${idx}`}
                                  className="px-3.5 py-2 bg-slate-950/95 flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span
                                      className={`font-semibold truncate ${
                                        isFlowerItem ? 'text-rose-200' : 'text-slate-100'
                                      }`}
                                    >
                                      {item.label}
                                    </span>
                                    {count > 1 && (
                                      <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] text-amber-300 font-mono">
                                        ×{count}
                                      </span>
                                    )}
                                    {isFlowerItem && (
                                      <span className="text-[10px] text-rose-400/80">
                                        (不计入起胡门槛)
                                      </span>
                                    )}
                                  </div>
                                  <span
                                    className={`font-bold tabular-nums shrink-0 ${
                                      isFlowerItem ? 'text-rose-300' : 'text-amber-300'
                                    }`}
                                  >
                                    +{item.fan ?? 0} 番
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="px-3.5 py-2.5 text-xs text-slate-400">
                            无番种明细
                          </div>
                        )}

                        <div className="px-3.5 py-2 border-t border-slate-800 bg-slate-900/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex flex-wrap items-center gap-3 text-slate-300">
                            <span>
                              基本番合计：<strong className="text-sky-300">{baseFan} 番</strong>
                            </span>
                            <span>
                              花牌番：<strong className="text-rose-300">{flowerFan} 番</strong>
                            </span>
                          </div>
                          <span className="font-extrabold text-amber-300">
                            最终总番数：{totalFan} 番
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-slate-400">翻倍项：</span>
                        {winner.multipliers.length > 0 ? (
                          winner.multipliers.map((m, idx) => (
                            <span
                              key={`${m.code}-${idx}`}
                              className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 font-semibold"
                            >
                              {m.label} ×{m.factor}
                            </span>
                          ))
                        ) : (
                          <span className="text-slate-400">平胡无额外翻倍（×1）</span>
                        )}
                      </div>
                    )}

                    {/* Transfers */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                      {winner.transfers.map((tr, idx) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 flex items-center justify-between"
                        >
                          <div className="text-slate-300">
                            <div>
                              {labelOf(tr.fromSeat)} → {labelOf(tr.toSeat)}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {isMcr
                                ? tr.cardScore > winner.baseScore
                                  ? `底分 ${winner.baseScore} + ${tr.cardScore - winner.baseScore} 番`
                                  : `底分 ${winner.baseScore}`
                                : `牌型分 ${tr.cardScore} + 下跑分 ${tr.paoScore}`}
                            </div>
                          </div>
                          <span className="font-bold text-amber-300 text-sm">
                            {tr.total} 分
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-700 text-sm text-slate-300 flex flex-wrap items-center justify-between gap-2">
              {isMcr ? (
                <>
                  <span>牌墙已摸完，本局流局荒庄，四家净盈亏均为 0 分，下局严格逆时针轮庄。</span>
                  <span className="px-2.5 py-1 rounded text-xs font-semibold bg-slate-800 text-slate-300 border border-slate-600">
                    国标流局零和
                  </span>
                </>
              ) : (
                <>
                  <span>牌墙已摸完，本局流局荒庄，下局由原庄家继续连庄。</span>
                  <span
                    className={`px-2.5 py-1 rounded text-xs font-semibold ${
                      settlement.kongKept
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    }`}
                  >
                    {settlement.kongKept ? '荒庄不荒杠：已生效杠分保留' : '荒庄荒杠：本局杠分作废'}
                  </span>
                </>
              )}
            </div>
          )}

          {/* Kong Records (Henan only — MCR has no independent kong scoring) */}
          {!isMcr && (
            <div className="p-4 rounded-xl bg-slate-900/75 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  本局杠分明细
                </h3>
                {!isWin && !settlement.kongKept && settlement.kongRecords.length > 0 && (
                  <span className="text-[11px] text-rose-400">（流局作废，不计入盈亏）</span>
                )}
              </div>
              {settlement.kongRecords.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {settlement.kongRecords.map((rec, idx) => (
                    <div
                      key={idx}
                      className={`p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 flex items-center justify-between ${
                        rec.invalidated || (!isWin && !settlement.kongKept)
                          ? 'opacity-50 line-through'
                          : ''
                      }`}
                    >
                      <div>
                        <span className="font-semibold text-slate-200">
                          {labelOf(rec.actorSeat)} · {formatMeldType(rec.kongType)}【
                          {formatTileKindName(rec.tileKind)}】
                        </span>
                        {rec.fromSeat !== undefined && (
                          <span className="text-slate-400 ml-1">
                            (由 {labelOf(rec.fromSeat)} 点杠)
                          </span>
                        )}
                        {rec.invalidated && (
                          <span className="ml-1.5 text-rose-400">(被抢杠作废)</span>
                        )}
                      </div>
                      <span className="font-bold text-emerald-300">
                        +{rec.scoreDeltas[rec.actorSeat]}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500">本局无开杠记录</div>
              )}
            </div>
          )}

          {/* 4-Player Net Deltas & Cumulative Scores */}
          <div className="rounded-xl bg-slate-900/75 border border-slate-800 overflow-hidden">
            <table className="w-full text-xs sm:text-sm text-left">
              <thead className="bg-slate-950/80 text-slate-400 text-xs">
                <tr>
                  <th className="px-4 py-2.5">玩家</th>
                  <th className="px-4 py-2.5">{isMcr ? '本局门风' : '下跑'}</th>
                  <th className="px-4 py-2.5">本局净盈亏</th>
                  <th className="px-4 py-2.5">累计总分</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {SEATS.map((seat) => {
                  const delta = settlement.netDeltas[seat];
                  const total = settlement.cumulativeScores[seat];
                  return (
                    <tr key={seat} className="hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-semibold text-slate-100">
                        {labelOf(seat)}
                      </td>
                      <td className="px-4 py-2.5 text-amber-300">
                        {isMcr
                          ? seatWinds
                            ? `${formatWind(seatWinds[seat])}风`
                            : '-'
                          : `${settlement.xiapaoBySeat[seat]} 跑`}
                      </td>
                      <td
                        className={`px-4 py-2.5 font-bold tabular-nums ${
                          delta > 0
                            ? 'text-emerald-400'
                            : delta < 0
                              ? 'text-rose-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {delta > 0 ? `+${delta}` : delta}
                      </td>
                      <td
                        className={`px-4 py-2.5 font-bold tabular-nums ${
                          total > 0
                            ? 'text-emerald-300'
                            : total < 0
                              ? 'text-rose-300'
                              : 'text-slate-200'
                        }`}
                      >
                        {total > 0 ? `+${total}` : total}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Match Summary Leaderboard when fixed match ends */}
          {isMatchComplete && (
            <div className="p-4 rounded-xl bg-gradient-to-br from-amber-950/45 via-slate-900 to-slate-950 border border-amber-400/50 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-amber-200">
                  整场定局总结榜单（共 {matchSummary.roundsPlayed} 局）
                </h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {rankedSeats.map((seat, idx) => {
                  const score = matchSummary.scores[seat];
                  return (
                    <div
                      key={seat}
                      className={`p-3 rounded-xl border ${
                        idx === 0
                          ? 'bg-amber-500/15 border-amber-400 text-amber-100'
                          : 'bg-slate-950/80 border-slate-700 text-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-bold">
                          第 {idx + 1} 名 · {labelOf(seat)}
                        </span>
                        {idx === 0 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 font-extrabold">
                            MVP
                          </span>
                        )}
                      </div>
                      <div
                        className={`text-xl font-extrabold tabular-nums ${
                          score > 0
                            ? 'text-emerald-300'
                            : score < 0
                              ? 'text-rose-300'
                              : 'text-slate-200'
                        }`}
                      >
                        {score > 0 ? `+${score}` : score} 分
                      </div>
                      <div className="mt-1.5 text-[11px] text-slate-400 space-y-0.5">
                        <div>
                          胡牌 {matchSummary.winCounts[seat]} 次（自摸{' '}
                          {matchSummary.selfDrawCounts[seat]} 次）
                        </div>
                        <div>单局最高 +{matchSummary.maxSingleRoundGain[seat]} 分</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-slate-800 bg-slate-950 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onResetToSetup}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-sm font-semibold cursor-pointer transition"
          >
            离开房间
          </button>

          <div className="flex flex-wrap items-center gap-3">
            {latestReplay && (
              <button
                type="button"
                onClick={onEnterReplay}
                className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-bold shadow-md shadow-sky-600/25 cursor-pointer transition"
              >
                查看牌谱回放
              </button>
            )}

            {isHost ? (
              <>
                {onBackToWaiting && (
                  <button
                    type="button"
                    onClick={onBackToWaiting}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-sm font-semibold cursor-pointer transition"
                  >
                    返回等待席
                  </button>
                )}

                {isMatchComplete ? (
                  onRematch && (
                    <button
                      type="button"
                      onClick={onRematch}
                      className="px-6 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-sm font-extrabold shadow-lg shadow-amber-500/25 cursor-pointer transition"
                    >
                      再来一场
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={onNextRound}
                    className="px-6 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-sm font-extrabold shadow-lg shadow-amber-500/25 cursor-pointer transition"
                  >
                    下一局
                  </button>
                )}
              </>
            ) : (
              <span className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-400 text-xs">
                {isMatchComplete
                  ? '等待房主选择“再来一场”或“返回等待席”...'
                  : '等待房主点击“下一局”...'}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
