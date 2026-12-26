import {
  FULL_TILE_COUNT,
  MahjongError,
  STANDARD_TILE_COUNT,
  isValidTileId,
} from '../../core';
import type {
  GameState,
  KongScoreRecord,
  KongType,
  RoundSettlement,
  RuleConfig,
  SeatIndex,
  TileId,
  TileKind,
  TransferDetail,
  WinType,
  Wind,
  WinnerBreakdown,
} from '../../core';
import type { HuEvaluator } from '../../algo/types';
import type { DealerRotationPolicy, RuleSet, ScoreCalculator, WinContext } from '../types';

const WIND_CYCLE: readonly Wind[] = ['east', 'south', 'west', 'north'];
const ALL_SEATS: readonly SeatIndex[] = [0, 1, 2, 3];
const MCR_BASE_SCORE = 8;

/**
 * 国标麻将（MCR）轮庄策略占位骨架（二期接入）：
 * - 每局严格按门风逆时针轮庄（无连庄）
 * - 每 4 局进 1 圈风（东 -> 南 -> 西 -> 北 -> 东），共 16 局
 */
export class McrDealerRotationPolicyStub implements DealerRotationPolicy {
  getNextRoundDealer(
    state: GameState,
    _outcome: 'win' | 'draw',
    _winnerSeats: readonly SeatIndex[],
    _loserSeat?: SeatIndex,
  ): { readonly nextDealerSeat: SeatIndex; readonly nextPrevalentWind: Wind } {
    const nextDealerSeat = ((state.dealerSeat + 1) % 4) as SeatIndex;
    const currentWindIdx = WIND_CYCLE.indexOf(state.prevalentWind);
    const shouldAdvanceWind = state.roundIndex % 4 === 0;
    const nextPrevalentWind = shouldAdvanceWind
      ? WIND_CYCLE[(currentWindIdx + 1) % WIND_CYCLE.length]
      : state.prevalentWind;

    return {
      nextDealerSeat,
      nextPrevalentWind,
    };
  }
}

/**
 * 国标麻将（MCR）计分器占位骨架（二期接入）：
 * - 二期需实现不含花牌 >= 8 番起胡门槛与 81 番种不重复原则计算器
 * - 当前为 Phase 2 占位实现，保证契约类型完整与零和守恒
 */
export class McrScoreCalculatorStub implements ScoreCalculator {
  private readonly rotationPolicy: DealerRotationPolicy;

  constructor(rotationPolicy: DealerRotationPolicy = new McrDealerRotationPolicyStub()) {
    this.rotationPolicy = rotationPolicy;
  }

  /** Phase 2 placeholder: MCR requires >= 8 fan excluding flowers; stub checks canHu. */
  meetsMinWinThreshold(ctx: WinContext, _config: RuleConfig): boolean {
    return ctx.evaluation.canHu;
  }

  createKongScoreRecord(
    kongType: KongType,
    actorSeat: SeatIndex,
    tileKind: TileKind,
    fromSeat?: SeatIndex,
  ): KongScoreRecord {
    // MCR has no independent kong score transfers; kongs contribute to fan at win settlement.
    return {
      kongType,
      actorSeat,
      ...(fromSeat !== undefined ? { fromSeat } : {}),
      tileKind,
      scoreDeltas: [0, 0, 0, 0],
    };
  }

  calculateWinSettlement(
    state: GameState,
    winContexts: readonly WinContext[],
    winType: WinType,
    loserSeat?: SeatIndex,
  ): RoundSettlement {
    if (winContexts.length === 0) {
      throw new MahjongError(
        'INTERNAL_INVARIANT_VIOLATION',
        'McrScoreCalculatorStub requires at least one WinContext',
      );
    }

    const netDeltas: [number, number, number, number] = [0, 0, 0, 0];
    const winners: WinnerBreakdown[] = [];

    // Phase 2 placeholder: 8-point base score without full 81-fan computation.
    for (const ctx of winContexts) {
      const winnerSeat = ctx.winnerSeat;
      const transfers: TransferDetail[] = [];

      if (winType === 'self_draw') {
        for (const otherSeat of ALL_SEATS) {
          if (otherSeat === winnerSeat) continue;
          transfers.push({
            fromSeat: otherSeat,
            toSeat: winnerSeat,
            cardScore: MCR_BASE_SCORE,
            paoScore: 0,
            total: MCR_BASE_SCORE,
          });
          netDeltas[otherSeat] -= MCR_BASE_SCORE;
          netDeltas[winnerSeat] += MCR_BASE_SCORE;
        }
      } else {
        const payerSeat = loserSeat ?? ((winnerSeat + 1) % 4 as SeatIndex);
        for (const otherSeat of ALL_SEATS) {
          if (otherSeat === winnerSeat) continue;
          const amount = MCR_BASE_SCORE;
          const fromSeat = otherSeat === payerSeat ? payerSeat : otherSeat;
          transfers.push({
            fromSeat,
            toSeat: winnerSeat,
            cardScore: amount,
            paoScore: 0,
            total: amount,
          });
          netDeltas[fromSeat] -= amount;
          netDeltas[winnerSeat] += amount;
        }
      }

      winners.push({
        seat: winnerSeat,
        winTile: ctx.winTile,
        hand: [...ctx.hand],
        melds: [...ctx.melds],
        baseScore: MCR_BASE_SCORE,
        multipliers: [],
        totalMultiplier: 1,
        totalFan: 0,
        transfers,
      });
    }

    const cumulativeScores: [number, number, number, number] = [
      state.players[0].score + netDeltas[0],
      state.players[1].score + netDeltas[1],
      state.players[2].score + netDeltas[2],
      state.players[3].score + netDeltas[3],
    ];

    const winnerSeats = winContexts.map((ctx) => ctx.winnerSeat);
    const { nextDealerSeat, nextPrevalentWind } = this.rotationPolicy.getNextRoundDealer(
      state,
      'win',
      winnerSeats,
      loserSeat,
    );

    return {
      outcome: 'win',
      winType,
      ...(loserSeat !== undefined ? { loserSeat } : {}),
      winners,
      xiapaoBySeat: [0, 0, 0, 0],
      kongRecords: [],
      kongKept: false,
      netDeltas,
      cumulativeScores,
      nextDealerSeat,
      nextPrevalentWind,
    };
  }

  calculateDrawSettlement(state: GameState): RoundSettlement {
    const netDeltas: [number, number, number, number] = [0, 0, 0, 0];
    const cumulativeScores: [number, number, number, number] = [
      state.players[0].score,
      state.players[1].score,
      state.players[2].score,
      state.players[3].score,
    ];
    const { nextDealerSeat, nextPrevalentWind } = this.rotationPolicy.getNextRoundDealer(
      state,
      'draw',
      [],
    );

    return {
      outcome: 'draw',
      winners: [],
      xiapaoBySeat: [0, 0, 0, 0],
      kongRecords: [],
      kongKept: false,
      netDeltas,
      cumulativeScores,
      nextDealerSeat,
      nextPrevalentWind,
    };
  }
}

/**
 * 国标麻将（MCR）规则插件预留骨架（二期接入，MVP 仅占位与契约校验）。
 */
export class McrRuleSetStub implements RuleSet {
  readonly id = 'mcr' as const;
  readonly name = '国标麻将（预留）';
  readonly huEvaluator: HuEvaluator;
  readonly scoreCalculator: ScoreCalculator;
  readonly dealerRotationPolicy: DealerRotationPolicy;

  constructor(huEvaluator: HuEvaluator) {
    this.huEvaluator = huEvaluator;
    this.dealerRotationPolicy = new McrDealerRotationPolicyStub();
    this.scoreCalculator = new McrScoreCalculatorStub(this.dealerRotationPolicy);
  }

  createTilePool(config: RuleConfig): readonly TileId[] {
    const count = config.includeFlowers ? FULL_TILE_COUNT : STANDARD_TILE_COUNT;
    const pool: TileId[] = new Array<TileId>(count);
    for (let i = 0; i < count; i++) {
      pool[i] = i;
    }
    return pool;
  }

  resolveHunKind(_indicatorTile: TileId | null, _config: RuleConfig): TileKind | null {
    return null;
  }

  canDiscardTile(_state: GameState, _seat: SeatIndex, tile: TileId): boolean {
    return isValidTileId(tile);
  }

  canMeldWithTiles(_state: GameState, _seat: SeatIndex, tiles: readonly TileId[]): boolean {
    return tiles.length > 0 && tiles.every((tile) => isValidTileId(tile));
  }
}
