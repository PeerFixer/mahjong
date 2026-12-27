import {
  MahjongError,
  tileIdToKind,
  type GameEvent,
  type GameState,
  type PlayerState,
  type PlayerView,
  type ReplayController,
  type ReplayKeyFrame,
  type ReplayPlayerMeta,
  type ReplayRecord,
  type RoundSettlement,
  type RuleConfig,
  type SeatIndex,
  type TileId,
  type Wind,
} from '../core';
import type { RuleSet } from '../rules/types';
import { projectPlayerView } from './view-projector';

export interface BuildReplayRecordParams {
  readonly roundId: string;
  readonly createdAt?: string;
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
  readonly initialWall: readonly TileId[];
  readonly events: readonly GameEvent[];
  readonly settlement: RoundSettlement;
}

export function extractKeyFrames(events: readonly GameEvent[]): readonly ReplayKeyFrame[] {
  const keyFrames: ReplayKeyFrame[] = [];

  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    switch (event.type) {
      case 'meld_formed': {
        if (event.meld.type === 'chi') {
          keyFrames.push({
            eventIndex: i,
            kind: 'chi',
            seat: event.seat,
            label: `座位${event.seat} 吃`,
          });
        } else if (event.meld.type === 'peng') {
          keyFrames.push({
            eventIndex: i,
            kind: 'peng',
            seat: event.seat,
            label: `座位${event.seat} 碰`,
          });
        } else if (
          event.meld.type === 'exposed_kong' ||
          event.meld.type === 'added_kong' ||
          event.meld.type === 'concealed_kong'
        ) {
          const kindLabel =
            event.meld.type === 'concealed_kong'
              ? '暗杠'
              : event.meld.type === 'added_kong'
                ? '补杠'
                : '点杠';
          keyFrames.push({
            eventIndex: i,
            kind: 'kong',
            seat: event.seat,
            label: `座位${event.seat} ${kindLabel}`,
          });
        }
        break;
      }

      case 'round_won': {
        const winnerSeat = event.settlement.winners[0]?.seat;
        keyFrames.push({
          eventIndex: i,
          kind: 'hu',
          seat: winnerSeat,
          label:
            event.settlement.winners.length > 1
              ? `一炮多响 (${event.settlement.winners.map((w) => `座位${w.seat}`).join('/')})`
              : `座位${winnerSeat ?? 0} 胡牌`,
        });
        break;
      }

      case 'round_drawn': {
        keyFrames.push({
          eventIndex: i,
          kind: 'draw',
          label: '流局荒庄',
        });
        break;
      }

      default:
        break;
    }
  }

  return keyFrames;
}

export function buildReplayRecord(params: BuildReplayRecordParams): ReplayRecord {
  return {
    schemaVersion: 1,
    roundId: params.roundId,
    createdAt: params.createdAt ?? new Date().toISOString(),
    roundIndex: params.roundIndex,
    seed: params.seed,
    config: params.config,
    dealerSeat: params.dealerSeat,
    prevalentWind: params.prevalentWind,
    seatWinds: params.seatWinds,
    players: params.players,
    initialWall: params.initialWall.slice(),
    events: params.events.slice(),
    keyFrames: extractKeyFrames(params.events),
    settlement: params.settlement,
  };
}

function removeOne(tiles: readonly TileId[], target: TileId): TileId[] {
  const idx = tiles.indexOf(target);
  if (idx === -1) return tiles.slice();
  return [...tiles.slice(0, idx), ...tiles.slice(idx + 1)];
}

function removeLast(tiles: readonly TileId[], target: TileId): TileId[] {
  const idx = tiles.lastIndexOf(target);
  if (idx === -1) return tiles.slice();
  return [...tiles.slice(0, idx), ...tiles.slice(idx + 1)];
}

function removeMany(tiles: readonly TileId[], targets: readonly TileId[]): TileId[] {
  let result = tiles.slice();
  for (const t of targets) {
    result = removeOne(result, t);
  }
  return result;
}

function updatePlayerAt(
  players: readonly [PlayerState, PlayerState, PlayerState, PlayerState],
  seat: SeatIndex,
  updater: (p: PlayerState) => PlayerState,
): readonly [PlayerState, PlayerState, PlayerState, PlayerState] {
  return players.map((p, idx) => (idx === seat ? updater(p) : p)) as unknown as readonly [
    PlayerState,
    PlayerState,
    PlayerState,
    PlayerState,
  ];
}

function createReplayBaseState(record: ReplayRecord): GameState {
  const players = [0, 1, 2, 3].map((seat) => ({
    seat: seat as SeatIndex,
    hand: [],
    melds: [],
    discards: [],
    flowers: [],
    xiapao: record.config.enableXiaPao ? null : 0,
    score: record.players[seat].initialScore,
    passState: {
      cannotHu: false,
      passedPengKinds: [],
    },
  })) as unknown as readonly [PlayerState, PlayerState, PlayerState, PlayerState];

  return {
    roundIndex: record.roundIndex,
    seed: record.seed,
    config: record.config,
    phase: record.config.enableXiaPao ? 'xiapao' : 'playing_turn',
    dealerSeat: record.dealerSeat,
    prevalentWind: record.prevalentWind,
    seatWinds: record.seatWinds,
    wall: record.initialWall.slice(),
    hunIndicator: null,
    hunKind: null,
    players,
    turnSeat: record.dealerSeat,
    turnContext: {
      isFirstTurnForDealer: !record.config.enableXiaPao,
      isAfterKongDraw: false,
      isAfterPeng: false,
      lastDrawnTile: null,
      lastDiscard: null,
      pendingAddedKong: null,
    },
    pendingClaim: null,
    kongRecords: [],
    settlement: null,
    eventSeq: 0,
  };
}

function applyReplayEvent(state: GameState, event: GameEvent): GameState {
  switch (event.type) {
    case 'round_started': {
      const nextPlayers = state.players.map((p, idx) => ({
        ...p,
        score: event.initialScores[idx],
      })) as unknown as readonly [PlayerState, PlayerState, PlayerState, PlayerState];
      return {
        ...state,
        roundIndex: event.roundIndex,
        seed: event.seed,
        dealerSeat: event.dealerSeat,
        prevalentWind: event.prevalentWind,
        seatWinds: event.seatWinds,
        config: event.config,
        players: nextPlayers,
        turnSeat: event.dealerSeat,
        eventSeq: event.seq,
      };
    }

    case 'xiapao_selected': {
      return {
        ...state,
        players: updatePlayerAt(state.players, event.seat, (p) => ({
          ...p,
          xiapao: event.pao,
        })),
        eventSeq: event.seq,
      };
    }

    case 'xiapao_revealed': {
      const nextPlayers = state.players.map((p, idx) => ({
        ...p,
        xiapao: event.xiapaoBySeat[idx],
      })) as unknown as readonly [PlayerState, PlayerState, PlayerState, PlayerState];
      return {
        ...state,
        players: nextPlayers,
        eventSeq: event.seq,
      };
    }

    case 'tiles_dealt': {
      const dealtCount = event.hands.reduce((sum, h) => sum + h.length, 0);
      const nextPlayers = state.players.map((p, idx) => ({
        ...p,
        hand: event.hands[idx].slice(),
      })) as unknown as readonly [PlayerState, PlayerState, PlayerState, PlayerState];

      return {
        ...state,
        phase: state.config.enableHun ? state.phase : 'playing_turn',
        wall: state.wall.slice(dealtCount),
        players: nextPlayers,
        turnSeat: state.dealerSeat,
        turnContext: {
          ...state.turnContext,
          isFirstTurnForDealer: true,
        },
        eventSeq: event.seq,
      };
    }

    case 'hun_revealed': {
      return {
        ...state,
        phase: 'playing_turn',
        wall: state.wall.slice(0, -1),
        hunIndicator: event.indicatorTile,
        hunKind: event.hunKind,
        turnSeat: state.dealerSeat,
        turnContext: {
          ...state.turnContext,
          isFirstTurnForDealer: true,
        },
        eventSeq: event.seq,
      };
    }

    case 'tile_drawn': {
      const nextWall = event.fromTail ? state.wall.slice(0, -1) : state.wall.slice(1);
      const nextPlayers = updatePlayerAt(state.players, event.seat, (p) => ({
        ...p,
        hand: [...p.hand, event.tile],
        passState: {
          cannotHu: false,
          passedPengKinds: [],
        },
      }));
      return {
        ...state,
        phase: 'playing_turn',
        wall: nextWall,
        players: nextPlayers,
        turnSeat: event.seat,
        turnContext: {
          isFirstTurnForDealer: false,
          isAfterKongDraw: event.fromTail,
          isAfterPeng: false,
          lastDrawnTile: event.tile,
          lastDiscard: state.turnContext.lastDiscard,
          pendingAddedKong: null,
        },
        eventSeq: event.seq,
      };
    }

    case 'tile_discarded': {
      const nextPlayers = updatePlayerAt(state.players, event.seat, (p) => ({
        ...p,
        hand: removeOne(p.hand, event.tile),
        discards: [...p.discards, event.tile],
        passState: {
          cannotHu: false,
          passedPengKinds: [],
        },
      }));
      return {
        ...state,
        players: nextPlayers,
        turnSeat: event.seat,
        turnContext: {
          isFirstTurnForDealer: false,
          isAfterKongDraw: false,
          isAfterPeng: false,
          lastDrawnTile: null,
          lastDiscard: { seat: event.seat, tile: event.tile },
          pendingAddedKong: null,
        },
        eventSeq: event.seq,
      };
    }

    case 'meld_formed': {
      let nextPlayers = state.players;

      if (event.meld.type === 'added_kong') {
        const addedTile = event.meld.claimedTile!;
        const kind = tileIdToKind(addedTile);
        nextPlayers = updatePlayerAt(nextPlayers, event.seat, (p) => {
          const pengIdx = p.melds.findIndex(
            (m) => m.type === 'peng' && tileIdToKind(m.tiles[0]) === kind,
          );
          const nextMelds = p.melds.slice();
          if (pengIdx !== -1) {
            nextMelds[pengIdx] = event.meld;
          } else {
            nextMelds.push(event.meld);
          }
          return {
            ...p,
            hand: removeOne(p.hand, addedTile),
            melds: nextMelds,
          };
        });
        return {
          ...state,
          players: nextPlayers,
          turnSeat: event.seat,
          turnContext: {
            ...state.turnContext,
            isFirstTurnForDealer: false,
            isAfterPeng: false,
            pendingAddedKong: null,
          },
          eventSeq: event.seq,
        };
      }

      if (event.meld.type === 'concealed_kong') {
        nextPlayers = updatePlayerAt(nextPlayers, event.seat, (p) => ({
          ...p,
          hand: removeMany(p.hand, event.meld.tiles),
          melds: [...p.melds, event.meld],
        }));
        return {
          ...state,
          players: nextPlayers,
          turnSeat: event.seat,
          turnContext: {
            ...state.turnContext,
            isFirstTurnForDealer: false,
            isAfterPeng: false,
          },
          eventSeq: event.seq,
        };
      }

      // chi / peng / exposed_kong
      const claimed = event.meld.claimedTile;
      const usedFromHand =
        claimed !== undefined ? removeOne(event.meld.tiles, claimed) : event.meld.tiles;

      if (event.meld.fromSeat !== undefined && claimed !== undefined) {
        nextPlayers = updatePlayerAt(nextPlayers, event.meld.fromSeat, (p) => ({
          ...p,
          discards: removeLast(p.discards, claimed),
        }));
      }
      nextPlayers = updatePlayerAt(nextPlayers, event.seat, (p) => ({
        ...p,
        hand: removeMany(p.hand, usedFromHand),
        melds: [...p.melds, event.meld],
      }));

      return {
        ...state,
        phase: 'playing_turn',
        players: nextPlayers,
        turnSeat: event.seat,
        turnContext: {
          isFirstTurnForDealer: false,
          isAfterKongDraw: false,
          isAfterPeng: event.meld.type === 'peng' || event.meld.type === 'chi',
          lastDrawnTile: null,
          lastDiscard: null,
          pendingAddedKong: null,
        },
        eventSeq: event.seq,
      };
    }

    case 'added_kong_declared': {
      return {
        ...state,
        phase: 'awaiting_rob_kong',
        turnContext: {
          ...state.turnContext,
          isFirstTurnForDealer: false,
          isAfterPeng: false,
          pendingAddedKong: { seat: event.seat, tile: event.tile },
        },
        eventSeq: event.seq,
      };
    }

    case 'added_kong_resolved': {
      return {
        ...state,
        phase: event.robbed ? state.phase : 'playing_turn',
        turnContext: {
          ...state.turnContext,
          pendingAddedKong: null,
        },
        eventSeq: event.seq,
      };
    }

    case 'flower_replaced': {
      if (event.replacementTile !== null) {
        const replacementTile = event.replacementTile;
        const nextPlayers = updatePlayerAt(state.players, event.seat, (p) => ({
          ...p,
          hand: [...removeOne(p.hand, event.flowerTile), replacementTile],
          flowers: [...p.flowers, event.flowerTile],
        }));
        return {
          ...state,
          wall: state.wall.slice(0, -1),
          players: nextPlayers,
          turnContext: {
            ...state.turnContext,
            isAfterKongDraw: false,
            lastDrawnTile:
              !event.isInitial || event.seat === state.turnSeat
                ? replacementTile
                : state.turnContext.lastDrawnTile,
          },
          eventSeq: event.seq,
        };
      }
      const nextPlayers = updatePlayerAt(state.players, event.seat, (p) => ({
        ...p,
        hand: removeOne(p.hand, event.flowerTile),
        flowers: [...p.flowers, event.flowerTile],
      }));
      return {
        ...state,
        players: nextPlayers,
        turnContext: {
          ...state.turnContext,
          isAfterKongDraw: false,
        },
        eventSeq: event.seq,
      };
    }

    case 'action_passed': {
      return {
        ...state,
        eventSeq: event.seq,
      };
    }

    case 'kong_scored': {
      return {
        ...state,
        kongRecords: [...state.kongRecords, event.record],
        eventSeq: event.seq,
      };
    }

    case 'round_won':
    case 'round_drawn': {
      const nextPlayers = state.players.map((p, idx) => ({
        ...p,
        score: event.settlement.cumulativeScores[idx],
      })) as unknown as readonly [PlayerState, PlayerState, PlayerState, PlayerState];
      return {
        ...state,
        phase: 'round_over',
        players: nextPlayers,
        settlement: event.settlement,
        turnContext: {
          ...state.turnContext,
          pendingAddedKong: null,
        },
        eventSeq: event.seq,
      };
    }
  }
}

export class ReplayPlayer implements ReplayController {
  readonly totalSteps: number;
  readonly keyFrames: readonly ReplayKeyFrame[];
  private readonly snapshots: readonly GameState[];
  private readonly ruleSet?: RuleSet;
  private _currentStep = 0;

  constructor(record: ReplayRecord, ruleSet?: RuleSet) {
    this.totalSteps = record.events.length;
    this.keyFrames = record.keyFrames;
    this.ruleSet = ruleSet;

    const snapshots: GameState[] = [];
    let current = createReplayBaseState(record);
    snapshots.push(current);

    for (const event of record.events) {
      current = applyReplayEvent(current, event);
      snapshots.push(current);
    }

    this.snapshots = snapshots;
  }

  get currentStep(): number {
    return this._currentStep;
  }

  getView(viewerSeat: SeatIndex, godMode = true): PlayerView {
    const state = this.snapshots[this._currentStep];
    return projectPlayerView(state, viewerSeat, {
      ruleSet: this.ruleSet,
      godMode,
    });
  }

  stepForward(): number {
    if (this._currentStep < this.totalSteps) {
      this._currentStep += 1;
    }
    return this._currentStep;
  }

  stepBackward(): number {
    if (this._currentStep > 0) {
      this._currentStep -= 1;
    }
    return this._currentStep;
  }

  jumpToStep(step: number): number {
    if (!Number.isInteger(step) || step < 0 || step > this.totalSteps) {
      throw new MahjongError(
        'REPLAY_OUT_OF_RANGE',
        `Replay step ${step} is out of range [0, ${this.totalSteps}]`,
        { step, totalSteps: this.totalSteps },
      );
    }
    this._currentStep = step;
    return this._currentStep;
  }

  jumpToKeyFrame(keyFrameIndex: number): number {
    if (!Number.isInteger(keyFrameIndex) || keyFrameIndex < 0 || keyFrameIndex >= this.keyFrames.length) {
      throw new MahjongError(
        'REPLAY_OUT_OF_RANGE',
        `Replay keyFrameIndex ${keyFrameIndex} is out of range [0, ${this.keyFrames.length - 1}]`,
        { keyFrameIndex, keyFrameCount: this.keyFrames.length },
      );
    }
    const targetStep = this.keyFrames[keyFrameIndex].eventIndex + 1;
    this._currentStep = Math.min(this.totalSteps, Math.max(0, targetStep));
    return this._currentStep;
  }
}
