import type { HuEvaluationResult, HuEvaluator } from '../algo/types';
import type {
  GameState,
  KongScoreRecord,
  KongType,
  Meld,
  RoundSettlement,
  RuleConfig,
  RuleSetId,
  SeatIndex,
  TileId,
  TileKind,
  Wind,
  WinType,
} from '../core';

export interface WinContext {
  readonly winnerSeat: SeatIndex;
  readonly winType: WinType;
  readonly winTile: TileId;
  readonly loserSeat?: SeatIndex;
  readonly hand: readonly TileId[];
  readonly melds: readonly Meld[];
  readonly evaluation: HuEvaluationResult;
  // 河南与国标通用上下文标记
  readonly isDealer: boolean;
  readonly dealerSeat: SeatIndex;
  readonly prevalentWind: Wind;
  readonly seatWind: Wind;
  readonly isTianHu: boolean;
  readonly isGangKai: boolean;
  readonly isRobbingKong: boolean;
  readonly isLastWallTile: boolean; // 预留国标：海底捞月 / 妙手回春
  readonly isLastAvailableCopy: boolean; // 预留国标：和绝张
  readonly isConcealedHand: boolean; // 门清（无明副露；七对/不求人等）
  readonly flowerCount: number; // 预留国标：花牌数
}

export interface WaitFanEstimate {
  readonly baseFan: number;
  readonly meetsMinFan: boolean;
}

export interface ScoreCalculator {
  /** 校验是否满足起胡门槛（河南恒为 true；国标需不含花 >= 8 番） */
  meetsMinWinThreshold(ctx: WinContext, config: RuleConfig): boolean;

  /**
   * 可选扩展（国标专用）：给定待胡上下文，估算该听口的不含花基本番与是否满足 minFan。
   * 河南规则与旧 Mock 无需实现此方法；缺省时 view-projector 视为无门槛限制。
   */
  estimateWaitFan?(ctx: WinContext, config: RuleConfig): WaitFanEstimate;

  /** 计算单人或一炮多响的完整胡牌结算（保证净盈亏零和） */
  calculateWinSettlement(
    state: GameState,
    winContexts: readonly WinContext[],
    winType: WinType,
    loserSeat?: SeatIndex,
  ): RoundSettlement;

  /** 计算流局（荒庄）结算（含荒庄留杠/作废判断，保证零和） */
  calculateDrawSettlement(state: GameState): RoundSettlement;

  /** 计算单次杠牌的即时杠分记录 */
  createKongScoreRecord(
    kongType: KongType,
    actorSeat: SeatIndex,
    tileKind: TileKind,
    fromSeat?: SeatIndex,
  ): KongScoreRecord;
}

export interface DealerRotationPolicy {
  getNextRoundDealer(
    state: GameState,
    outcome: 'win' | 'draw',
    winnerSeats: readonly SeatIndex[],
    loserSeat?: SeatIndex,
  ): { readonly nextDealerSeat: SeatIndex; readonly nextPrevalentWind: Wind };
}

export interface RuleSet {
  readonly id: RuleSetId;
  readonly name: string;
  readonly huEvaluator: HuEvaluator;
  readonly scoreCalculator: ScoreCalculator;
  readonly dealerRotationPolicy: DealerRotationPolicy;

  /** 创建本规则下完整的初始牌池（未洗牌） */
  createTilePool(config: RuleConfig): readonly TileId[];

  /** 根据混儿指示牌计算混儿牌种；关闭混儿时返回 null */
  resolveHunKind(indicatorTile: TileId | null, config: RuleConfig): TileKind | null;

  /** 校验某张牌是否允许打出（例如河南禁止打出混儿牌） */
  canDiscardTile(state: GameState, seat: SeatIndex, tile: TileId): boolean;

  /** 校验手牌中选定牌组是否允许用于碰/杠/吃（例如河南禁止混儿参与副露） */
  canMeldWithTiles(state: GameState, seat: SeatIndex, tiles: readonly TileId[]): boolean;
}
