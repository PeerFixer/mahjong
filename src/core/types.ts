import type { TileId, TileKind } from './tile';

// ============================================================================
// 1. 座位、风位与规则配置
// ============================================================================

/** 逆时针顺序：0 -> 1 -> 2 -> 3 -> 0；单机默认 0 号位为真人玩家（下方视角） */
export type SeatIndex = 0 | 1 | 2 | 3;

export type Wind = 'east' | 'south' | 'west' | 'north';

export type PresetId =
  | 'henan_hun'
  | 'henan_plain'
  | 'henan_nowind'
  | 'mcr_standard'
  | 'mcr_casual'
  | 'custom'
  | 'mcr';
export type RuleSetId = 'henan' | 'mcr';

export interface RuleConfig {
  readonly presetId: PresetId;
  readonly ruleSetId: RuleSetId;

  // 牌池与基础动作
  readonly includeHonors: boolean; // true=136张, false=108张
  readonly includeFlowers: boolean; // 预留(国标)，MVP 固定 false
  readonly allowChi: boolean; // 预留(国标)，MVP 河南默认 false

  // 混儿牌（癞子）
  readonly enableHun: boolean; // 是否启用混儿牌
  readonly hunRule: 'next_tile'; // 定混方式
  readonly allowDiscardHun: boolean; // MVP 固定 false
  readonly allowMeldWithHun: boolean; // MVP 固定 false
  readonly enableFourHunWin: boolean; // 四混儿必胡（仅 enableHun=true 有效）

  // 胡牌与响应限制
  readonly winMode: 'self_draw_only' | 'allow_discard';
  readonly allowRobbingKong: boolean; // 仅针对补杠生效
  readonly allowMultiWin: boolean; // true=一炮多响, false=逆时针截胡
  readonly enablePassRestriction: boolean; // 过水不胡 / 过水不碰

  // 下跑与计分
  readonly enableXiaPao: boolean;
  readonly maxXiaPao: number; // 默认 3（可选 0..maxXiaPao）
  readonly baseScore: number; // 默认 1
  readonly dealerExtraBase: 0 | 1; // 默认 0
  readonly keepKongOnDraw: boolean; // true=荒庄不荒杠, false=流局作废

  // 整场局制
  readonly matchMode: 'free' | 'fixed';
  readonly totalRounds: 4 | 8 | 16; // 仅 matchMode='fixed' 生效
  /**
   * 起胡番数门槛（仅 ruleSetId === 'mcr' 生效；花牌番不计入门槛）。
   * 向后兼容旧 JSON/预设：省略时由 resolveMinFan(config) 解析为 henan=0, mcr=8。
   */
  readonly minFan?: number;
}

// ============================================================================
// 2. 副露与玩家动作
// ============================================================================

export type MeldType =
  | 'chi' // 吃（预留国标）
  | 'peng' // 碰
  | 'exposed_kong' // 点杠（明杠）
  | 'added_kong' // 补杠（加杠）
  | 'concealed_kong'; // 暗杠

export interface Meld {
  readonly type: MeldType;
  /** 构成该副露的物理牌 ID（吃/碰 3 张，杠 4 张） */
  readonly tiles: readonly TileId[];
  /** 吃/碰/点杠时从他家拿取的那张牌；暗杠无此字段；补杠为第 4 张补入的牌 */
  readonly claimedTile?: TileId;
  /** 被吃/碰/点杠的玩家座位号；暗杠与补杠为 undefined（补杠原碰来源保留在 originalPengFromSeat） */
  readonly fromSeat?: SeatIndex;
  readonly originalPengFromSeat?: SeatIndex;
  /** true 表示暗杠（对其他玩家盖牌不可见） */
  readonly isConcealed: boolean;
}

export type Action =
  | { readonly type: 'select_xiapao'; readonly seat: SeatIndex; readonly pao: 0 | 1 | 2 | 3 }
  | { readonly type: 'discard'; readonly seat: SeatIndex; readonly tile: TileId }
  | {
      readonly type: 'chi';
      readonly seat: SeatIndex;
      readonly targetTile: TileId;
      readonly useTiles: readonly [TileId, TileId];
    }
  | {
      readonly type: 'peng';
      readonly seat: SeatIndex;
      readonly targetTile: TileId;
      readonly useTiles: readonly [TileId, TileId];
    }
  | {
      readonly type: 'exposed_kong';
      readonly seat: SeatIndex;
      readonly targetTile: TileId;
      readonly useTiles: readonly [TileId, TileId, TileId];
    }
  | {
      readonly type: 'concealed_kong';
      readonly seat: SeatIndex;
      readonly tiles: readonly [TileId, TileId, TileId, TileId];
    }
  | { readonly type: 'added_kong'; readonly seat: SeatIndex; readonly tile: TileId }
  | { readonly type: 'replace_flower'; readonly seat: SeatIndex; readonly tile: TileId }
  | { readonly type: 'hu'; readonly seat: SeatIndex }
  | { readonly type: 'pass'; readonly seat: SeatIndex };

export type ActionType = Action['type'];

// ============================================================================
// 3. 结算结构与领域事件
// ============================================================================

export type KongType = 'exposed_kong' | 'added_kong' | 'concealed_kong';

export interface KongScoreRecord {
  readonly kongType: KongType;
  readonly actorSeat: SeatIndex;
  readonly fromSeat?: SeatIndex; // 仅 exposed_kong 有值
  readonly tileKind: TileKind;
  /** 四家本笔杠分净变化（四项之和恒为 0） */
  readonly scoreDeltas: readonly [number, number, number, number];
  /** 若补杠被抢杠胡，则不写入或标记 invalidated=true 且不计分 */
  readonly invalidated?: boolean;
}

export type WinType = 'self_draw' | 'discard_win' | 'robbing_kong';

export interface MultiplierItem {
  readonly code:
    | 'tian_hu' // 天胡 ×2
    | 'seven_pairs' // 七对 ×2
    | 'gang_kai' // 杠上开花 ×2
    | 'four_hun' // 四混儿必胡 ×2
    | 'hard_hu' // 无混硬胡 ×2
    | string; // 预留国标番种扩展
  readonly label: string;
  readonly factor: number; // 河南为 2；国标可复用或走 fan 字段
  readonly fan?: number; // 预留国标番数
  readonly count?: number; // 国标独立多组次数（省略或 1 表示单次）
}

export interface TransferDetail {
  readonly fromSeat: SeatIndex;
  readonly toSeat: SeatIndex;
  readonly cardScore: number; // 牌型分（含底分与倍数，抢杠包赔时为 3*S_card）
  readonly paoScore: number; // 下跑附加分
  readonly total: number; // cardScore + paoScore
}

export interface WinnerBreakdown {
  readonly seat: SeatIndex;
  readonly winTile: TileId;
  readonly hand: readonly TileId[];
  readonly melds: readonly Meld[];
  readonly baseScore: number;
  readonly multipliers: readonly MultiplierItem[];
  readonly totalMultiplier: number;
  readonly totalFan?: number; // 预留国标总番数
  readonly baseFan?: number; // 不含花牌的基本番合计
  readonly flowerFan?: number; // 花牌番数（亮出花牌张数）
  readonly flowers?: readonly TileId[]; // 赢家本局亮出的花牌 ID 列表
  readonly transfers: readonly TransferDetail[];
}

export interface RoundSettlement {
  readonly outcome: 'win' | 'draw';
  readonly winType?: WinType;
  readonly loserSeat?: SeatIndex; // 点炮放炮者 或 被抢杠者
  readonly winners: readonly WinnerBreakdown[];
  readonly xiapaoBySeat: readonly [number, number, number, number];
  readonly kongRecords: readonly KongScoreRecord[];
  readonly kongKept: boolean; // 流局时是否保留杠分
  /** 本局四家净盈亏（严格零和：sum === 0） */
  readonly netDeltas: readonly [number, number, number, number];
  /** 结算后四家累计总分 */
  readonly cumulativeScores: readonly [number, number, number, number];
  /** 下局庄家座位号 */
  readonly nextDealerSeat: SeatIndex;
  readonly nextPrevalentWind: Wind;
}

export interface BaseGameEvent {
  readonly seq: number;
}

export type GameEvent =
  | (BaseGameEvent & {
      readonly type: 'round_started';
      readonly roundIndex: number; // 从 1 开始
      readonly seed: number;
      readonly dealerSeat: SeatIndex;
      readonly prevalentWind: Wind;
      readonly seatWinds: readonly [Wind, Wind, Wind, Wind];
      readonly config: RuleConfig;
      readonly initialScores: readonly [number, number, number, number];
    })
  | (BaseGameEvent & {
      readonly type: 'xiapao_selected';
      readonly seat: SeatIndex;
      readonly pao: 0 | 1 | 2 | 3;
    })
  | (BaseGameEvent & {
      readonly type: 'xiapao_revealed';
      readonly xiapaoBySeat: readonly [number, number, number, number];
    })
  | (BaseGameEvent & {
      readonly type: 'tiles_dealt';
      readonly hands: readonly [
        readonly TileId[],
        readonly TileId[],
        readonly TileId[],
        readonly TileId[],
      ];
      readonly remainingWallCount: number;
    })
  | (BaseGameEvent & {
      readonly type: 'hun_revealed';
      readonly indicatorTile: TileId;
      readonly hunKind: TileKind;
      readonly remainingWallCount: number;
    })
  | (BaseGameEvent & {
      readonly type: 'tile_drawn';
      readonly seat: SeatIndex;
      readonly tile: TileId;
      readonly fromTail: boolean; // true 表示杠后补牌/补花
      readonly remainingWallCount: number;
    })
  | (BaseGameEvent & {
      readonly type: 'tile_discarded';
      readonly seat: SeatIndex;
      readonly tile: TileId;
    })
  | (BaseGameEvent & {
      readonly type: 'meld_formed';
      readonly seat: SeatIndex;
      readonly meld: Meld;
    })
  | (BaseGameEvent & {
      readonly type: 'added_kong_declared';
      readonly seat: SeatIndex;
      readonly tile: TileId;
    })
  | (BaseGameEvent & {
      readonly type: 'added_kong_resolved';
      readonly seat: SeatIndex;
      readonly tile: TileId;
      readonly robbed: boolean;
    })
  | (BaseGameEvent & {
      readonly type: 'flower_replaced';
      readonly seat: SeatIndex;
      readonly flowerTile: TileId;
      /** 牌墙剩余 0 张无牌可补时为 null（紧随其后触发 round_drawn） */
      readonly replacementTile: TileId | null;
      readonly remainingWallCount?: number;
      /** true 表示开局起手自动补花，false/undefined 表示行牌摸牌/杠后补花 */
      readonly isInitial?: boolean;
    })
  | (BaseGameEvent & {
      readonly type: 'action_passed';
      readonly seat: SeatIndex;
      readonly stage: 'claim' | 'rob_kong';
    })
  | (BaseGameEvent & {
      readonly type: 'kong_scored';
      readonly record: KongScoreRecord;
    })
  | (BaseGameEvent & {
      readonly type: 'round_won';
      readonly settlement: RoundSettlement;
    })
  | (BaseGameEvent & {
      readonly type: 'round_drawn';
      readonly reason: 'wall_empty';
      readonly settlement: RoundSettlement;
    });

// ============================================================================
// 4. 引擎权威状态 GameState 与脱敏视角 PlayerView
// ============================================================================

export type RoundPhase =
  | 'xiapao'
  | 'playing_turn'
  | 'awaiting_claim'
  | 'awaiting_rob_kong'
  | 'round_over';

export interface PassRestrictionState {
  readonly cannotHu: boolean;
  readonly passedPengKinds: readonly TileKind[];
}

export interface PlayerState {
  readonly seat: SeatIndex;
  readonly hand: readonly TileId[];
  readonly melds: readonly Meld[];
  readonly discards: readonly TileId[];
  readonly flowers: readonly TileId[]; // 预留国标
  readonly xiapao: number | null;
  readonly score: number;
  readonly passState: PassRestrictionState;
}

export interface PendingClaimWindow {
  readonly kind: 'discard_claim' | 'rob_kong';
  readonly sourceSeat: SeatIndex;
  readonly targetTile: TileId;
  /** 每个有合法响应权的座位对应的可选动作列表（必含 pass） */
  readonly eligibleActions: Readonly<Partial<Record<SeatIndex, readonly Action[]>>>;
  /** 已提交选择的座位及其动作 */
  readonly submitted: Readonly<Partial<Record<SeatIndex, Action>>>;
}

export interface TurnContext {
  /** 庄家起手 14 张且尚未出牌、尚未暗杠（用于天胡判定） */
  readonly isFirstTurnForDealer: boolean;
  /** 当前手牌是否刚由杠后补牌得来（用于杠上开花判定） */
  readonly isAfterKongDraw: boolean;
  /** 是否刚完成碰牌、尚未出牌（可暗杠/补杠/出牌，不可自摸胡） */
  readonly isAfterPeng: boolean;
  readonly lastDrawnTile: TileId | null;
  readonly lastDiscard: { readonly seat: SeatIndex; readonly tile: TileId } | null;
  readonly pendingAddedKong: { readonly seat: SeatIndex; readonly tile: TileId } | null;
}

export interface GameState {
  readonly roundIndex: number;
  readonly seed: number;
  readonly config: RuleConfig;
  readonly phase: RoundPhase;

  readonly dealerSeat: SeatIndex;
  readonly prevalentWind: Wind;
  readonly seatWinds: readonly [Wind, Wind, Wind, Wind];

  /** 牌墙：index 0 为摸牌头，length - 1 为补牌尾 */
  readonly wall: readonly TileId[];
  readonly hunIndicator: TileId | null;
  readonly hunKind: TileKind | null;

  readonly players: readonly [PlayerState, PlayerState, PlayerState, PlayerState];
  readonly turnSeat: SeatIndex;
  readonly turnContext: TurnContext;
  readonly pendingClaim: PendingClaimWindow | null;

  readonly kongRecords: readonly KongScoreRecord[];
  readonly settlement: RoundSettlement | null;
  readonly eventSeq: number;
}

export interface PublicMeldView {
  readonly type: MeldType;
  /** 自己的暗杠或 godMode=true 时可见 tiles；他家暗杠为 null */
  readonly tiles: readonly TileId[] | null;
  readonly tileCount: number;
  readonly claimedTile?: TileId;
  readonly fromSeat?: SeatIndex;
  readonly isConcealed: boolean;
}

export interface PlayerPublicView {
  readonly seat: SeatIndex;
  readonly wind: Wind;
  readonly isDealer: boolean;
  readonly handCount: number;
  /** 仅 viewerSeat 本人或 godMode=true 时返回真实手牌，否则为 null */
  readonly hand: readonly TileId[] | null;
  readonly melds: readonly PublicMeldView[];
  readonly discards: readonly TileId[];
  readonly flowers: readonly TileId[];
  readonly xiapao: number | null;
  readonly score: number;
}

export interface TenpaiWaitInfo {
  readonly tileKind: TileKind;
  /** 仅扣除合法可见牌后计算的理论剩余张数（0..4），绝不扣除他家暗杠与他家暗手牌 */
  readonly remainingCount: number;
  /** 国标专用：自摸或点炮任一情形满足 minFan 即为 true；undefined 表示无门槛限制 */
  readonly meetsMinFan?: boolean;
  /** 国标专用：自摸预估基本番（不含花牌） */
  readonly selfDrawFan?: number;
  /** 国标专用：点炮预估基本番（不含花牌） */
  readonly discardWinFan?: number;
  /** 国标专用：自摸是否满足起胡门槛 */
  readonly selfDrawMeetsMinFan?: boolean;
  /** 国标专用：点炮是否满足起胡门槛 */
  readonly discardWinMeetsMinFan?: boolean;
}

export interface DiscardTenpaiHint {
  readonly discardTile: TileId;
  readonly waits: readonly TenpaiWaitInfo[];
  readonly totalRemaining: number;
}

export interface PlayerView {
  readonly viewerSeat: SeatIndex;
  readonly godMode: boolean;
  readonly roundIndex: number;
  readonly config: RuleConfig;
  readonly phase: RoundPhase;

  readonly dealerSeat: SeatIndex;
  readonly prevalentWind: Wind;
  readonly turnSeat: SeatIndex;
  readonly remainingWallCount: number;

  readonly hunIndicator: TileId | null;
  readonly hunKind: TileKind | null;

  readonly players: readonly [
    PlayerPublicView,
    PlayerPublicView,
    PlayerPublicView,
    PlayerPublicView,
  ];

  readonly lastDiscard: { readonly seat: SeatIndex; readonly tile: TileId } | null;
  readonly pendingAddedKong: { readonly seat: SeatIndex; readonly tile: TileId } | null;

  /** viewerSeat 当前可执行的所有合法动作 */
  readonly legalActions: readonly Action[];
  /** 轮到自己出牌时：打出哪些牌可听牌及其听牌列表 */
  readonly discardTenpaiHints: readonly DiscardTenpaiHint[];
  /** 当前 13 张手牌已听牌时的可胡列表（非自己回合也能查看） */
  readonly currentTenpaiWaits: readonly TenpaiWaitInfo[];

  readonly settlement: RoundSettlement | null;
}

// ============================================================================
// 5. 牌谱格式 ReplayRecord 与确定性回放控制器 ReplayController
// ============================================================================

export interface ReplayPlayerMeta {
  readonly seat: SeatIndex;
  readonly name: string;
  readonly isAI: boolean;
  readonly initialScore: number;
}

export interface ReplayKeyFrame {
  /** 对应 events 数组的下标 */
  readonly eventIndex: number;
  readonly kind: 'chi' | 'peng' | 'kong' | 'hu' | 'draw';
  readonly seat?: SeatIndex;
  readonly label: string;
}

export interface ReplayRecord {
  readonly schemaVersion: 1;
  readonly roundId: string;
  readonly createdAt: string; // ISO-8601
  readonly roundIndex: number;
  readonly seed: number;
  readonly config: RuleConfig;

  readonly dealerSeat: SeatIndex;
  readonly prevalentWind: Wind;
  readonly seatWinds: readonly [Wind, Wind, Wind, Wind];
  readonly players: readonly [
    ReplayPlayerMeta,
    ReplayPlayerMeta,
    ReplayPlayerMeta,
    ReplayPlayerMeta,
  ];

  /** 洗牌后的完整初始牌墙（含发牌、翻混与剩余墙），保证 100% 确定性重演 */
  readonly initialWall: readonly TileId[];
  /** 完整有序事件流 */
  readonly events: readonly GameEvent[];
  /** 关键节点索引（碰 / 杠 / 胡 / 流局），供 UI 一键跳转 */
  readonly keyFrames: readonly ReplayKeyFrame[];
  readonly settlement: RoundSettlement;
}

export interface ReplayController {
  readonly totalSteps: number; // 0 .. events.length
  readonly currentStep: number;
  readonly keyFrames: readonly ReplayKeyFrame[];

  /** 获取当前步的牌桌视图（回放默认 godMode=true，支持切换明暗视角） */
  getView(viewerSeat: SeatIndex, godMode?: boolean): PlayerView;
  stepForward(): number;
  stepBackward(): number;
  jumpToStep(step: number): number;
  jumpToKeyFrame(keyFrameIndex: number): number;
}
