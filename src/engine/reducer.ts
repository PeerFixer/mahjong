import {
  compareTileIds,
  getTileInfo,
  MahjongError,
  tileIdToKind,
  type Action,
  type GameEvent,
  type GameState,
  type Meld,
  type PendingClaimWindow,
  type PlayerState,
  type RoundSettlement,
  type SeatIndex,
  type TileId,
  type WinType,
} from '../core';
import type { RuleSet, WinContext } from '../rules/types';
import { buildWinContext, validateAction } from './action-validator';
import {
  buildDiscardClaimCandidates,
  buildRobKongCandidates,
  resolveClaimWindow,
} from './arbiter';
import { dealAndStartPlaying } from './state-init';

export interface ApplyActionResult {
  readonly state: GameState;
  readonly events: readonly GameEvent[];
}

function updatePlayer(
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

function removeOneOccurrence(tiles: readonly TileId[], target: TileId): TileId[] {
  const idx = tiles.indexOf(target);
  if (idx === -1) {
    throw new MahjongError(
      'INTERNAL_INVARIANT_VIOLATION',
      `Tile ${target} not found when removing`,
    );
  }
  return [...tiles.slice(0, idx), ...tiles.slice(idx + 1)];
}

function removeLastOccurrence(tiles: readonly TileId[], target: TileId): TileId[] {
  const idx = tiles.lastIndexOf(target);
  if (idx === -1) {
    throw new MahjongError(
      'INTERNAL_INVARIANT_VIOLATION',
      `Tile ${target} not found when removing last occurrence`,
    );
  }
  return [...tiles.slice(0, idx), ...tiles.slice(idx + 1)];
}

function removeTiles(tiles: readonly TileId[], toRemove: readonly TileId[]): TileId[] {
  let result = tiles.slice();
  for (const t of toRemove) {
    result = removeOneOccurrence(result, t);
  }
  return result;
}

function applySettlementScores(
  players: readonly [PlayerState, PlayerState, PlayerState, PlayerState],
  settlement: RoundSettlement,
): readonly [PlayerState, PlayerState, PlayerState, PlayerState] {
  return players.map((p, idx) => ({
    ...p,
    score: settlement.cumulativeScores[idx],
  })) as unknown as readonly [PlayerState, PlayerState, PlayerState, PlayerState];
}

function enterRoundDrawn(
  state: GameState,
  ruleSet: RuleSet,
  events: GameEvent[],
): GameState {
  const settlement = ruleSet.scoreCalculator.calculateDrawSettlement(state);
  const nextSeq = state.eventSeq + 1;
  events.push({
    seq: nextSeq,
    type: 'round_drawn',
    reason: 'wall_empty',
    settlement,
  });
  return {
    ...state,
    phase: 'round_over',
    players: applySettlementScores(state.players, settlement),
    pendingClaim: null,
    turnContext: {
      ...state.turnContext,
      pendingAddedKong: null,
    },
    settlement,
    eventSeq: nextSeq,
  };
}

function drawTileAndEnterTurn(
  state: GameState,
  seat: SeatIndex,
  fromTail: boolean,
  isKongDraw: boolean,
  ruleSet: RuleSet,
  events: GameEvent[],
): GameState {
  let nextSeq = state.eventSeq + 1;
  const drawnTile = fromTail ? state.wall[state.wall.length - 1] : state.wall[0];
  let currentWall = fromTail ? state.wall.slice(0, -1) : state.wall.slice(1);

  let currentPlayers = updatePlayer(state.players, seat, (p) => ({
    ...p,
    hand: [...p.hand, drawnTile],
    passState: {
      cannotHu: false,
      passedPengKinds: [],
    },
  }));

  events.push({
    seq: nextSeq++,
    type: 'tile_drawn',
    seat,
    tile: drawnTile,
    fromTail,
    remainingWallCount: currentWall.length,
  });

  let currentTile = drawnTile;
  let effectiveIsKongDraw = isKongDraw;

  while (state.config.includeFlowers && getTileInfo(currentTile).isFlower) {
    const flowerTile = currentTile;
    currentPlayers = updatePlayer(currentPlayers, seat, (p) => ({
      ...p,
      hand: removeOneOccurrence(p.hand, flowerTile),
      flowers: [...p.flowers, flowerTile],
    }));

    if (currentWall.length === 0) {
      events.push({
        seq: nextSeq++,
        type: 'flower_replaced',
        seat,
        flowerTile,
        replacementTile: null,
        remainingWallCount: 0,
        isInitial: false,
      });

      const drawBaseState: GameState = {
        ...state,
        phase: 'playing_turn',
        wall: currentWall,
        players: currentPlayers,
        turnSeat: seat,
        turnContext: {
          isFirstTurnForDealer: false,
          isAfterKongDraw: false,
          isAfterPeng: false,
          lastDrawnTile: null,
          lastDiscard: state.turnContext.lastDiscard,
          pendingAddedKong: null,
        },
        pendingClaim: null,
        eventSeq: nextSeq - 1,
      };
      return enterRoundDrawn(drawBaseState, ruleSet, events);
    }

    const replacementTile = currentWall[currentWall.length - 1];
    currentWall = currentWall.slice(0, -1);
    currentPlayers = updatePlayer(currentPlayers, seat, (p) => ({
      ...p,
      hand: [...p.hand, replacementTile],
    }));

    events.push({
      seq: nextSeq++,
      type: 'flower_replaced',
      seat,
      flowerTile,
      replacementTile,
      remainingWallCount: currentWall.length,
      isInitial: false,
    });

    currentTile = replacementTile;
    effectiveIsKongDraw = false;
  }

  return {
    ...state,
    phase: 'playing_turn',
    wall: currentWall,
    players: currentPlayers,
    turnSeat: seat,
    turnContext: {
      isFirstTurnForDealer: false,
      isAfterKongDraw: effectiveIsKongDraw,
      isAfterPeng: false,
      lastDrawnTile: currentTile,
      lastDiscard: state.turnContext.lastDiscard,
      pendingAddedKong: null,
    },
    pendingClaim: null,
    eventSeq: nextSeq - 1,
  };
}

function advanceTurnOrDraw(
  state: GameState,
  nextSeat: SeatIndex,
  ruleSet: RuleSet,
  events: GameEvent[],
): GameState {
  if (state.wall.length === 0) {
    return enterRoundDrawn(state, ruleSet, events);
  }

  return drawTileAndEnterTurn(state, nextSeat, false, false, ruleSet, events);
}

function completeAddedKongSuccess(
  state: GameState,
  seat: SeatIndex,
  tile: TileId,
  ruleSet: RuleSet,
  events: GameEvent[],
): GameState {
  let nextSeq = state.eventSeq + 1;
  const tileKind = tileIdToKind(tile);
  const player = state.players[seat];
  const pengIdx = player.melds.findIndex(
    (m) => m.type === 'peng' && tileIdToKind(m.tiles[0]) === tileKind,
  );
  if (pengIdx === -1) {
    throw new MahjongError(
      'INTERNAL_INVARIANT_VIOLATION',
      `Missing peng meld for added_kong of kind ${tileKind}`,
    );
  }
  const existingPeng = player.melds[pengIdx];
  const upgradedMeld: Meld = {
    type: 'added_kong',
    tiles: [...existingPeng.tiles, tile].sort(compareTileIds),
    claimedTile: tile,
    fromSeat: undefined,
    originalPengFromSeat: existingPeng.fromSeat,
    isConcealed: false,
  };

  events.push({
    seq: nextSeq++,
    type: 'added_kong_resolved',
    seat,
    tile,
    robbed: false,
  });

  events.push({
    seq: nextSeq++,
    type: 'meld_formed',
    seat,
    meld: upgradedMeld,
  });

  const kongRecord = ruleSet.scoreCalculator.createKongScoreRecord('added_kong', seat, tileKind);
  events.push({
    seq: nextSeq++,
    type: 'kong_scored',
    record: kongRecord,
  });

  const nextPlayers = updatePlayer(state.players, seat, (p) => {
    const nextMelds = p.melds.slice();
    nextMelds[pengIdx] = upgradedMeld;
    return {
      ...p,
      hand: removeOneOccurrence(p.hand, tile),
      melds: nextMelds,
    };
  });

  const stateBeforeDraw: GameState = {
    ...state,
    players: nextPlayers,
    kongRecords: [...state.kongRecords, kongRecord],
    turnContext: {
      ...state.turnContext,
      pendingAddedKong: null,
    },
    pendingClaim: null,
    eventSeq: nextSeq - 1,
  };

  return drawTileAndEnterTurn(stateBeforeDraw, seat, true, true, ruleSet, events);
}

function finalizeWin(
  state: GameState,
  winnerSeats: readonly SeatIndex[],
  winType: WinType,
  winTile: TileId,
  loserSeat: SeatIndex | undefined,
  ruleSet: RuleSet,
  events: GameEvent[],
): GameState {
  const isSelfDraw = winType === 'self_draw';
  const winContexts: WinContext[] = winnerSeats.map((winnerSeat) => {
    const player = state.players[winnerSeat];
    const hand = isSelfDraw ? player.hand : [...player.hand, winTile];
    const evaluation = ruleSet.huEvaluator.evaluateWin({
      hand,
      melds: player.melds,
      winTile,
      hunKind: state.hunKind,
      enableHun: state.config.enableHun,
      enableFourHunWin: state.config.enableFourHunWin,
      allowSevenPairs: player.melds.length === 0,
      isSelfDrawTurn: isSelfDraw,
    });
    return buildWinContext({
      state,
      winnerSeat,
      winType,
      winTile,
      loserSeat,
      hand,
      melds: player.melds,
      evaluation,
    });
  });

  const settlement = ruleSet.scoreCalculator.calculateWinSettlement(
    state,
    winContexts,
    winType,
    loserSeat,
  );

  const nextSeq = state.eventSeq + 1;
  events.push({
    seq: nextSeq,
    type: 'round_won',
    settlement,
  });

  return {
    ...state,
    phase: 'round_over',
    players: applySettlementScores(state.players, settlement),
    pendingClaim: null,
    turnContext: {
      ...state.turnContext,
      pendingAddedKong: null,
    },
    settlement,
    eventSeq: nextSeq,
  };
}

export function applyAction(
  state: GameState,
  action: Action,
  ruleSet: RuleSet,
): ApplyActionResult {
  validateAction(state, action, ruleSet);

  const events: GameEvent[] = [];

  switch (state.phase) {
    case 'xiapao': {
      if (action.type !== 'select_xiapao') {
        throw new MahjongError('INVALID_PHASE', `Unexpected action ${action.type} in xiapao`);
      }

      let nextSeq = state.eventSeq + 1;
      events.push({
        seq: nextSeq++,
        type: 'xiapao_selected',
        seat: action.seat,
        pao: action.pao,
      });

      const nextPlayers = updatePlayer(state.players, action.seat, (p) => ({
        ...p,
        xiapao: action.pao,
      }));

      let nextState: GameState = {
        ...state,
        players: nextPlayers,
        eventSeq: nextSeq - 1,
      };

      const allSelected = nextPlayers.every((p) => p.xiapao !== null);
      if (allSelected) {
        const xiapaoBySeat: readonly [number, number, number, number] = [
          nextPlayers[0].xiapao!,
          nextPlayers[1].xiapao!,
          nextPlayers[2].xiapao!,
          nextPlayers[3].xiapao!,
        ];
        events.push({
          seq: nextSeq++,
          type: 'xiapao_revealed',
          xiapaoBySeat,
        });
        nextState = {
          ...nextState,
          eventSeq: nextSeq - 1,
        };

        const dealt = dealAndStartPlaying(nextState, ruleSet);
        events.push(...dealt.events);
        nextState = dealt.state;
      }

      return { state: nextState, events };
    }

    case 'playing_turn': {
      switch (action.type) {
        case 'discard': {
          const nextSeq = state.eventSeq + 1;
          const nextPlayers = updatePlayer(state.players, action.seat, (p) => ({
            ...p,
            hand: removeOneOccurrence(p.hand, action.tile),
            discards: [...p.discards, action.tile],
            passState: {
              cannotHu: false,
              passedPengKinds: [],
            },
          }));

          events.push({
            seq: nextSeq,
            type: 'tile_discarded',
            seat: action.seat,
            tile: action.tile,
          });

          const stateAfterDiscard: GameState = {
            ...state,
            players: nextPlayers,
            turnContext: {
              isFirstTurnForDealer: false,
              isAfterKongDraw: false,
              isAfterPeng: false,
              lastDrawnTile: null,
              lastDiscard: { seat: action.seat, tile: action.tile },
              pendingAddedKong: null,
            },
            eventSeq: nextSeq,
          };

          const eligible = buildDiscardClaimCandidates(
            stateAfterDiscard,
            action.seat,
            action.tile,
            ruleSet,
          );

          if (Object.keys(eligible).length > 0) {
            const pendingClaim: PendingClaimWindow = {
              kind: 'discard_claim',
              sourceSeat: action.seat,
              targetTile: action.tile,
              eligibleActions: eligible,
              submitted: {},
            };
            return {
              state: {
                ...stateAfterDiscard,
                phase: 'awaiting_claim',
                pendingClaim,
              },
              events,
            };
          }

          const nextSeat = ((action.seat + 1) % 4) as SeatIndex;
          return {
            state: advanceTurnOrDraw(stateAfterDiscard, nextSeat, ruleSet, events),
            events,
          };
        }

        case 'hu': {
          const player = state.players[action.seat];
          const winTile = state.turnContext.lastDrawnTile ?? player.hand[player.hand.length - 1];
          const nextState = finalizeWin(
            state,
            [action.seat],
            'self_draw',
            winTile,
            undefined,
            ruleSet,
            events,
          );
          return { state: nextState, events };
        }

        case 'concealed_kong': {
          let nextSeq = state.eventSeq + 1;
          const sortedTiles = action.tiles.slice().sort(compareTileIds);
          const meld: Meld = {
            type: 'concealed_kong',
            tiles: sortedTiles,
            isConcealed: true,
          };

          events.push({
            seq: nextSeq++,
            type: 'meld_formed',
            seat: action.seat,
            meld,
          });

          const kongRecord = ruleSet.scoreCalculator.createKongScoreRecord(
            'concealed_kong',
            action.seat,
            tileIdToKind(sortedTiles[0]),
          );
          events.push({
            seq: nextSeq++,
            type: 'kong_scored',
            record: kongRecord,
          });

          const nextPlayers = updatePlayer(state.players, action.seat, (p) => ({
            ...p,
            hand: removeTiles(p.hand, sortedTiles),
            melds: [...p.melds, meld],
          }));

          const stateBeforeDraw: GameState = {
            ...state,
            players: nextPlayers,
            kongRecords: [...state.kongRecords, kongRecord],
            turnContext: {
              ...state.turnContext,
              isFirstTurnForDealer: false,
              isAfterPeng: false,
            },
            eventSeq: nextSeq - 1,
          };

          const nextState = drawTileAndEnterTurn(
            stateBeforeDraw,
            action.seat,
            true,
            true,
            ruleSet,
            events,
          );
          return { state: nextState, events };
        }

        case 'added_kong': {
          const nextSeq = state.eventSeq + 1;
          events.push({
            seq: nextSeq,
            type: 'added_kong_declared',
            seat: action.seat,
            tile: action.tile,
          });

          const stateAfterDeclare: GameState = {
            ...state,
            turnContext: {
              ...state.turnContext,
              isFirstTurnForDealer: false,
              isAfterPeng: false,
              pendingAddedKong: { seat: action.seat, tile: action.tile },
            },
            eventSeq: nextSeq,
          };

          const robEligible = buildRobKongCandidates(
            stateAfterDeclare,
            action.seat,
            action.tile,
            ruleSet,
          );

          if (Object.keys(robEligible).length > 0) {
            return {
              state: {
                ...stateAfterDeclare,
                phase: 'awaiting_rob_kong',
                pendingClaim: {
                  kind: 'rob_kong',
                  sourceSeat: action.seat,
                  targetTile: action.tile,
                  eligibleActions: robEligible,
                  submitted: {},
                },
              },
              events,
            };
          }

          const nextState = completeAddedKongSuccess(
            stateAfterDeclare,
            action.seat,
            action.tile,
            ruleSet,
            events,
          );
          return { state: nextState, events };
        }

        case 'replace_flower': {
          const nextSeq = state.eventSeq + 1;
          const replacementTile = state.wall[state.wall.length - 1];
          const nextWall = state.wall.slice(0, -1);

          const nextPlayers = updatePlayer(state.players, action.seat, (p) => ({
            ...p,
            hand: [...removeOneOccurrence(p.hand, action.tile), replacementTile],
            flowers: [...p.flowers, action.tile],
          }));

          events.push({
            seq: nextSeq,
            type: 'flower_replaced',
            seat: action.seat,
            flowerTile: action.tile,
            replacementTile,
            remainingWallCount: nextWall.length,
            isInitial: false,
          });

          return {
            state: {
              ...state,
              wall: nextWall,
              players: nextPlayers,
              turnContext: {
                ...state.turnContext,
                isAfterKongDraw: false,
                lastDrawnTile: replacementTile,
              },
              eventSeq: nextSeq,
            },
            events,
          };
        }

        default:
          throw new MahjongError('INVALID_PHASE', `Unexpected action ${action.type} in playing_turn`);
      }
    }

    case 'awaiting_claim':
    case 'awaiting_rob_kong': {
      const pending = state.pendingClaim!;
      let nextSeq = state.eventSeq;
      let nextPlayers = state.players;

      if (action.type === 'pass') {
        nextSeq += 1;
        events.push({
          seq: nextSeq,
          type: 'action_passed',
          seat: action.seat,
          stage: state.phase === 'awaiting_rob_kong' ? 'rob_kong' : 'claim',
        });

        if (state.config.enablePassRestriction) {
          const eligible = pending.eligibleActions[action.seat] ?? [];
          const couldHu = eligible.some((a) => a.type === 'hu');
          const couldPeng = eligible.some((a) => a.type === 'peng');
          const targetKind = tileIdToKind(pending.targetTile);

          if (couldHu || couldPeng) {
            nextPlayers = updatePlayer(nextPlayers, action.seat, (p) => ({
              ...p,
              passState: {
                cannotHu: p.passState.cannotHu || couldHu,
                passedPengKinds:
                  couldPeng && !p.passState.passedPengKinds.includes(targetKind)
                    ? [...p.passState.passedPengKinds, targetKind]
                    : p.passState.passedPengKinds,
              },
            }));
          }
        }
      }

      const updatedPending: PendingClaimWindow = {
        ...pending,
        submitted: {
          ...pending.submitted,
          [action.seat]: action,
        },
      };

      const stateAfterSubmit: GameState = {
        ...state,
        players: nextPlayers,
        pendingClaim: updatedPending,
        eventSeq: nextSeq,
      };

      const resolved = resolveClaimWindow(updatedPending, state.config.allowMultiWin);
      if (!resolved.ready) {
        return { state: stateAfterSubmit, events };
      }

      const { resolution } = resolved;

      if (resolution.kind === 'win') {
        const isRobKong = state.phase === 'awaiting_rob_kong';
        let preWinState = stateAfterSubmit;

        if (isRobKong) {
          const robSeq = preWinState.eventSeq + 1;
          events.push({
            seq: robSeq,
            type: 'added_kong_resolved',
            seat: pending.sourceSeat,
            tile: pending.targetTile,
            robbed: true,
          });
          preWinState = {
            ...preWinState,
            eventSeq: robSeq,
          };
        }

        const winnerSeats = resolution.actions.map((a) => a.seat);
        const nextState = finalizeWin(
          preWinState,
          winnerSeats,
          isRobKong ? 'robbing_kong' : 'discard_win',
          pending.targetTile,
          pending.sourceSeat,
          ruleSet,
          events,
        );
        return { state: nextState, events };
      }

      if (resolution.kind === 'meld') {
        const claimAction = resolution.action;
        const claimer = claimAction.seat;
        const sourceSeat = pending.sourceSeat;
        const targetTile = pending.targetTile;

        const meld: Meld = {
          type: claimAction.type,
          tiles: [targetTile, ...claimAction.useTiles].sort(compareTileIds),
          claimedTile: targetTile,
          fromSeat: sourceSeat,
          isConcealed: false,
        };

        let meldSeq = stateAfterSubmit.eventSeq + 1;
        events.push({
          seq: meldSeq++,
          type: 'meld_formed',
          seat: claimer,
          meld,
        });

        let updatedPlayers = updatePlayer(stateAfterSubmit.players, sourceSeat, (p) => ({
          ...p,
          discards: removeLastOccurrence(p.discards, targetTile),
        }));
        updatedPlayers = updatePlayer(updatedPlayers, claimer, (p) => ({
          ...p,
          hand: removeTiles(p.hand, claimAction.useTiles),
          melds: [...p.melds, meld],
        }));

        if (claimAction.type === 'exposed_kong') {
          const kongRecord = ruleSet.scoreCalculator.createKongScoreRecord(
            'exposed_kong',
            claimer,
            tileIdToKind(targetTile),
            sourceSeat,
          );
          events.push({
            seq: meldSeq++,
            type: 'kong_scored',
            record: kongRecord,
          });

          const beforeDraw: GameState = {
            ...stateAfterSubmit,
            players: updatedPlayers,
            kongRecords: [...stateAfterSubmit.kongRecords, kongRecord],
            turnSeat: claimer,
            turnContext: {
              isFirstTurnForDealer: false,
              isAfterKongDraw: false,
              isAfterPeng: false,
              lastDrawnTile: null,
              lastDiscard: null,
              pendingAddedKong: null,
            },
            pendingClaim: null,
            eventSeq: meldSeq - 1,
          };

          const afterDraw = drawTileAndEnterTurn(beforeDraw, claimer, true, true, ruleSet, events);
          return { state: afterDraw, events };
        }

        // Peng or Chi -> claimer enters playing_turn to discard (or kong if after peng)
        return {
          state: {
            ...stateAfterSubmit,
            phase: 'playing_turn',
            players: updatedPlayers,
            turnSeat: claimer,
            turnContext: {
              isFirstTurnForDealer: false,
              isAfterKongDraw: false,
              isAfterPeng: claimAction.type === 'peng' || claimAction.type === 'chi',
              lastDrawnTile: null,
              lastDiscard: null,
              pendingAddedKong: null,
            },
            pendingClaim: null,
            eventSeq: meldSeq - 1,
          },
          events,
        };
      }

      // All passed
      if (state.phase === 'awaiting_rob_kong') {
        const nextState = completeAddedKongSuccess(
          stateAfterSubmit,
          pending.sourceSeat,
          pending.targetTile,
          ruleSet,
          events,
        );
        return { state: nextState, events };
      }

      const nextSeat = ((pending.sourceSeat + 1) % 4) as SeatIndex;
      const nextState = advanceTurnOrDraw(stateAfterSubmit, nextSeat, ruleSet, events);
      return { state: nextState, events };
    }

    case 'round_over':
      throw new MahjongError('INVALID_PHASE', `Round is already over`);
  }
}
