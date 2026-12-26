import {
  compareTileIds,
  getTileInfo,
  MahjongError,
  tileIdToKind,
  type Action,
  type GameState,
  type Meld,
  type SeatIndex,
  type TileId,
  type TileKind,
  type WinType,
} from '../core';
import type { HuEvaluationResult } from '../algo/types';
import type { RuleSet, WinContext } from '../rules/types';

function isSeatIndex(value: number): value is SeatIndex {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function countVisibleTableCopies(
  state: GameState,
  kind: TileKind,
  excludeTileId?: TileId,
): number {
  const seen = new Set<TileId>();

  for (const player of state.players) {
    for (const tile of player.discards) {
      if (tile !== excludeTileId && tileIdToKind(tile) === kind) {
        seen.add(tile);
      }
    }
    for (const meld of player.melds) {
      if (meld.isConcealed) continue;
      for (const tile of meld.tiles) {
        if (tile !== excludeTileId && tileIdToKind(tile) === kind) {
          seen.add(tile);
        }
      }
    }
  }

  if (
    state.hunIndicator !== null &&
    state.hunIndicator !== excludeTileId &&
    tileIdToKind(state.hunIndicator) === kind
  ) {
    seen.add(state.hunIndicator);
  }

  return seen.size;
}

export function buildWinContext(params: {
  readonly state: GameState;
  readonly winnerSeat: SeatIndex;
  readonly winType: WinType;
  readonly winTile: TileId;
  readonly loserSeat?: SeatIndex;
  readonly hand: readonly TileId[];
  readonly melds: readonly Meld[];
  readonly evaluation: HuEvaluationResult;
}): WinContext {
  const { state, winnerSeat, winType, winTile, loserSeat, hand, melds, evaluation } = params;
  const player = state.players[winnerSeat];
  const visibleOthers = countVisibleTableCopies(state, tileIdToKind(winTile), winTile);

  return {
    winnerSeat,
    winType,
    winTile,
    loserSeat,
    hand,
    melds,
    evaluation,
    isDealer: winnerSeat === state.dealerSeat,
    dealerSeat: state.dealerSeat,
    prevalentWind: state.prevalentWind,
    seatWind: state.seatWinds[winnerSeat],
    isTianHu:
      winType === 'self_draw' &&
      state.turnContext.isFirstTurnForDealer &&
      winnerSeat === state.dealerSeat,
    isGangKai: winType === 'self_draw' && state.turnContext.isAfterKongDraw,
    isRobbingKong: winType === 'robbing_kong',
    isLastWallTile: state.wall.length === 0,
    isLastAvailableCopy: visibleOthers === 3,
    isConcealedHand: melds.every((m) => m.isConcealed),
    flowerCount: player.flowers.length,
  };
}

export function getLegalActions(
  state: GameState,
  seat: SeatIndex,
  ruleSet: RuleSet,
): readonly Action[] {
  const player = state.players[seat];

  switch (state.phase) {
    case 'xiapao': {
      if (player.xiapao !== null) return [];
      const actions: Action[] = [];
      for (let p = 0; p <= state.config.maxXiaPao; p++) {
        actions.push({
          type: 'select_xiapao',
          seat,
          pao: p as 0 | 1 | 2 | 3,
        });
      }
      return actions;
    }

    case 'awaiting_claim':
    case 'awaiting_rob_kong': {
      if (!state.pendingClaim) return [];
      if (state.pendingClaim.submitted[seat] !== undefined) return [];
      return state.pendingClaim.eligibleActions[seat] ?? [];
    }

    case 'playing_turn': {
      if (state.turnSeat !== seat) return [];
      const actions: Action[] = [];

      // 1. Self-draw Hu (not allowed right after peng)
      if (!state.turnContext.isAfterPeng && player.hand.length > 0) {
        const winTile = state.turnContext.lastDrawnTile ?? player.hand[player.hand.length - 1];
        const evaluation = ruleSet.huEvaluator.evaluateWin({
          hand: player.hand,
          melds: player.melds,
          winTile,
          hunKind: state.hunKind,
          enableHun: state.config.enableHun,
          enableFourHunWin: state.config.enableFourHunWin,
          allowSevenPairs: player.melds.length === 0,
          isSelfDrawTurn: true,
        });
        if (evaluation.canHu) {
          const ctx = buildWinContext({
            state,
            winnerSeat: seat,
            winType: 'self_draw',
            winTile,
            hand: player.hand,
            melds: player.melds,
            evaluation,
          });
          if (ruleSet.scoreCalculator.meetsMinWinThreshold(ctx, state.config)) {
            actions.push({ type: 'hu', seat });
          }
        }
      }

      // 2. Concealed Kong & Added Kong (forbidden when wall is empty)
      if (state.wall.length > 0) {
        const byKind = new Map<TileKind, TileId[]>();
        for (const tile of player.hand) {
          const kind = tileIdToKind(tile);
          const list = byKind.get(kind);
          if (list) {
            list.push(tile);
          } else {
            byKind.set(kind, [tile]);
          }
        }

        const sortedKinds = Array.from(byKind.keys()).sort((a, b) => a - b);
        for (const kind of sortedKinds) {
          const tiles = byKind.get(kind)!.slice().sort(compareTileIds);
          if (tiles.length === 4) {
            const quad: readonly [TileId, TileId, TileId, TileId] = [
              tiles[0],
              tiles[1],
              tiles[2],
              tiles[3],
            ];
            if (ruleSet.canMeldWithTiles(state, seat, quad)) {
              actions.push({
                type: 'concealed_kong',
                seat,
                tiles: quad,
              });
            }
          }
        }

        for (const meld of player.melds) {
          if (meld.type !== 'peng') continue;
          const pengKind = tileIdToKind(meld.tiles[0]);
          const matching = byKind.get(pengKind);
          if (!matching || matching.length === 0) continue;
          const tile = matching.slice().sort(compareTileIds)[0];
          if (ruleSet.canMeldWithTiles(state, seat, [tile])) {
            actions.push({
              type: 'added_kong',
              seat,
              tile,
            });
          }
        }
      }

      // 3. Discard
      for (const tile of player.hand) {
        if (ruleSet.canDiscardTile(state, seat, tile)) {
          actions.push({
            type: 'discard',
            seat,
            tile,
          });
        }
      }

      return actions;
    }

    case 'round_over':
      return [];
  }
}

function hasDistinctTilesInHand(hand: readonly TileId[], tiles: readonly TileId[]): boolean {
  const counts = new Map<TileId, number>();
  for (const t of hand) {
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  for (const t of tiles) {
    const c = counts.get(t) ?? 0;
    if (c <= 0) return false;
    counts.set(t, c - 1);
  }
  return true;
}

export function hasPostMeldDiscardOption(
  state: GameState,
  seat: SeatIndex,
  useTiles: readonly TileId[],
  ruleSet: RuleSet,
): boolean {
  const player = state.players[seat];
  const remaining = player.hand.slice();
  for (const tile of useTiles) {
    const idx = remaining.indexOf(tile);
    if (idx === -1) return false;
    remaining.splice(idx, 1);
  }

  const nextPlayers = state.players.map((p, idx) =>
    idx === seat ? { ...p, hand: remaining } : p,
  ) as unknown as GameState['players'];

  const stateAfterMeld: GameState = {
    ...state,
    players: nextPlayers,
  };

  return remaining.some((t) => ruleSet.canDiscardTile(stateAfterMeld, seat, t));
}

function isValidChiCombination(kindA: TileKind, kindB: TileKind, kindC: TileKind): boolean {
  if (kindA > 26 || kindB > 26 || kindC > 26) return false;
  const suitA = Math.floor(kindA / 9);
  const suitB = Math.floor(kindB / 9);
  const suitC = Math.floor(kindC / 9);
  if (suitA !== suitB || suitB !== suitC) return false;
  const sorted = [kindA, kindB, kindC].sort((x, y) => x - y);
  return sorted[0] + 1 === sorted[1] && sorted[1] + 1 === sorted[2];
}

export function validateAction(state: GameState, action: Action, ruleSet: RuleSet): void {
  if (!isSeatIndex(action.seat)) {
    throw new MahjongError('INVALID_ACTION', `Invalid seat index: ${String(action.seat)}`, {
      action,
    });
  }

  const player = state.players[action.seat];

  switch (state.phase) {
    case 'round_over': {
      throw new MahjongError('INVALID_PHASE', `Cannot perform ${action.type} when round is over`, {
        phase: state.phase,
        action,
      });
    }

    case 'xiapao': {
      if (action.type !== 'select_xiapao') {
        throw new MahjongError('INVALID_PHASE', `Expected select_xiapao in phase 'xiapao'`, {
          phase: state.phase,
          action,
        });
      }
      if (player.xiapao !== null) {
        throw new MahjongError('INVALID_ACTION', `Seat ${action.seat} has already selected xiapao`, {
          action,
        });
      }
      if (
        !Number.isInteger(action.pao) ||
        action.pao < 0 ||
        action.pao > state.config.maxXiaPao
      ) {
        throw new MahjongError(
          'INVALID_ACTION',
          `Xiapao must be an integer in 0..${state.config.maxXiaPao}, got ${action.pao}`,
          { action },
        );
      }
      return;
    }

    case 'awaiting_claim':
    case 'awaiting_rob_kong': {
      const pending = state.pendingClaim;
      if (!pending) {
        throw new MahjongError(
          'INTERNAL_INVARIANT_VIOLATION',
          `Missing pendingClaim in phase ${state.phase}`,
        );
      }

      if (
        action.type !== 'hu' &&
        action.type !== 'peng' &&
        action.type !== 'exposed_kong' &&
        action.type !== 'chi' &&
        action.type !== 'pass'
      ) {
        throw new MahjongError(
          'INVALID_PHASE',
          `Action '${action.type}' is not allowed in phase '${state.phase}'`,
          { phase: state.phase, action },
        );
      }

      if (pending.submitted[action.seat] !== undefined) {
        throw new MahjongError(
          'INVALID_ACTION',
          `Seat ${action.seat} has already submitted a claim response`,
          { action },
        );
      }

      const eligible = pending.eligibleActions[action.seat];
      if (!eligible || eligible.length === 0) {
        if (action.type === 'hu' && state.config.enablePassRestriction && player.passState.cannotHu) {
          throw new MahjongError('PASS_RESTRICTED', `Seat ${action.seat} cannot hu due to pass restriction`, {
            action,
          });
        }
        if (
          action.type === 'peng' &&
          state.config.enablePassRestriction &&
          player.passState.passedPengKinds.includes(tileIdToKind(pending.targetTile))
        ) {
          throw new MahjongError(
            'PASS_RESTRICTED',
            `Seat ${action.seat} cannot peng kind ${tileIdToKind(pending.targetTile)} due to pass restriction`,
            { action },
          );
        }
        if (action.type === 'exposed_kong' && state.wall.length === 0) {
          throw new MahjongError(
            'EMPTY_WALL_KONG_FORBIDDEN',
            `Cannot exposed_kong when wall is empty`,
            { action },
          );
        }
        if (
          (action.type === 'peng' || action.type === 'exposed_kong' || action.type === 'chi') &&
          action.targetTile === pending.targetTile &&
          hasDistinctTilesInHand(player.hand, action.useTiles) &&
          !ruleSet.canMeldWithTiles(state, action.seat, [action.targetTile, ...action.useTiles])
        ) {
          throw new MahjongError(
            'ILLEGAL_MELD_WITH_HUN',
            `Meld with hun tile is forbidden`,
            { action },
          );
        }
        throw new MahjongError('INVALID_ACTION', `Seat ${action.seat} is not eligible to claim`, {
          action,
        });
      }

      if (action.type === 'pass') {
        return;
      }

      if (action.type === 'hu') {
        if (state.config.enablePassRestriction && player.passState.cannotHu) {
          throw new MahjongError('PASS_RESTRICTED', `Seat ${action.seat} cannot hu due to pass restriction`, {
            action,
          });
        }
        if (!eligible.some((a) => a.type === 'hu')) {
          throw new MahjongError('INVALID_ACTION', `Seat ${action.seat} cannot hu this tile`, {
            action,
          });
        }
        return;
      }

      if (state.phase === 'awaiting_rob_kong') {
        throw new MahjongError(
          'INVALID_PHASE',
          `Only 'hu' or 'pass' allowed in phase 'awaiting_rob_kong'`,
          { phase: state.phase, action },
        );
      }

      if (action.type === 'exposed_kong') {
        if (state.wall.length === 0) {
          throw new MahjongError(
            'EMPTY_WALL_KONG_FORBIDDEN',
            `Cannot exposed_kong when wall is empty`,
            { action },
          );
        }
        if (
          action.targetTile !== pending.targetTile ||
          !hasDistinctTilesInHand(player.hand, action.useTiles)
        ) {
          throw new MahjongError('INVALID_ACTION', `Invalid tiles for exposed_kong`, { action });
        }
        const targetKind = tileIdToKind(pending.targetTile);
        if (!action.useTiles.every((t) => tileIdToKind(t) === targetKind)) {
          throw new MahjongError('INVALID_ACTION', `exposed_kong tiles do not match target kind`, {
            action,
          });
        }
        if (!ruleSet.canMeldWithTiles(state, action.seat, [action.targetTile, ...action.useTiles])) {
          throw new MahjongError(
            'ILLEGAL_MELD_WITH_HUN',
            `Cannot form exposed_kong with hun tiles`,
            { action },
          );
        }
        if (!eligible.some((a) => a.type === 'exposed_kong')) {
          throw new MahjongError('INVALID_ACTION', `Seat ${action.seat} cannot exposed_kong`, {
            action,
          });
        }
        return;
      }

      if (action.type === 'peng') {
        const targetKind = tileIdToKind(pending.targetTile);
        if (
          state.config.enablePassRestriction &&
          player.passState.passedPengKinds.includes(targetKind)
        ) {
          throw new MahjongError(
            'PASS_RESTRICTED',
            `Seat ${action.seat} cannot peng kind ${targetKind} due to pass restriction`,
            { action },
          );
        }
        if (
          action.targetTile !== pending.targetTile ||
          !hasDistinctTilesInHand(player.hand, action.useTiles)
        ) {
          throw new MahjongError('INVALID_ACTION', `Invalid tiles for peng`, { action });
        }
        if (!action.useTiles.every((t) => tileIdToKind(t) === targetKind)) {
          throw new MahjongError('INVALID_ACTION', `peng tiles do not match target kind`, {
            action,
          });
        }
        if (!ruleSet.canMeldWithTiles(state, action.seat, [action.targetTile, ...action.useTiles])) {
          throw new MahjongError('ILLEGAL_MELD_WITH_HUN', `Cannot form peng with hun tiles`, {
            action,
          });
        }
        if (!hasPostMeldDiscardOption(state, action.seat, action.useTiles, ruleSet)) {
          throw new MahjongError(
            'INVALID_ACTION',
            `Cannot peng when no discardable tiles remain afterwards`,
            { action },
          );
        }
        if (!eligible.some((a) => a.type === 'peng')) {
          throw new MahjongError('INVALID_ACTION', `Seat ${action.seat} cannot peng`, { action });
        }
        return;
      }

      if (action.type === 'chi') {
        if (!state.config.allowChi || action.seat !== ((pending.sourceSeat + 1) % 4)) {
          throw new MahjongError('INVALID_ACTION', `Chi is not allowed for seat ${action.seat}`, {
            action,
          });
        }
        if (
          action.targetTile !== pending.targetTile ||
          !hasDistinctTilesInHand(player.hand, action.useTiles)
        ) {
          throw new MahjongError('INVALID_ACTION', `Invalid tiles for chi`, { action });
        }
        if (
          !isValidChiCombination(
            tileIdToKind(action.targetTile),
            tileIdToKind(action.useTiles[0]),
            tileIdToKind(action.useTiles[1]),
          )
        ) {
          throw new MahjongError('INVALID_ACTION', `Selected tiles do not form a valid chi`, {
            action,
          });
        }
        if (!ruleSet.canMeldWithTiles(state, action.seat, [action.targetTile, ...action.useTiles])) {
          throw new MahjongError('ILLEGAL_MELD_WITH_HUN', `Cannot form chi with hun tiles`, {
            action,
          });
        }
        if (!hasPostMeldDiscardOption(state, action.seat, action.useTiles, ruleSet)) {
          throw new MahjongError(
            'INVALID_ACTION',
            `Cannot chi when no discardable tiles remain afterwards`,
            { action },
          );
        }
        if (!eligible.some((a) => a.type === 'chi')) {
          throw new MahjongError('INVALID_ACTION', `Seat ${action.seat} cannot chi`, { action });
        }
        return;
      }

      return;
    }

    case 'playing_turn': {
      if (action.seat !== state.turnSeat) {
        throw new MahjongError(
          'INVALID_ACTION',
          `Not seat ${action.seat}'s turn (current turn: ${state.turnSeat})`,
          { action, turnSeat: state.turnSeat },
        );
      }

      switch (action.type) {
        case 'select_xiapao':
        case 'chi':
        case 'peng':
        case 'exposed_kong':
        case 'pass': {
          throw new MahjongError(
            'INVALID_PHASE',
            `Action '${action.type}' is not valid during 'playing_turn'`,
            { phase: state.phase, action },
          );
        }

        case 'discard': {
          if (!player.hand.includes(action.tile)) {
            throw new MahjongError(
              'INVALID_ACTION',
              `Tile ${action.tile} is not in seat ${action.seat}'s hand`,
              { action },
            );
          }
          if (!ruleSet.canDiscardTile(state, action.seat, action.tile)) {
            throw new MahjongError(
              'ILLEGAL_DISCARD_HUN',
              `Cannot discard hun tile ${action.tile}`,
              { action },
            );
          }
          return;
        }

        case 'concealed_kong': {
          if (state.wall.length === 0) {
            throw new MahjongError(
              'EMPTY_WALL_KONG_FORBIDDEN',
              `Cannot declare concealed_kong when wall is empty`,
              { action },
            );
          }
          if (!hasDistinctTilesInHand(player.hand, action.tiles)) {
            throw new MahjongError(
              'INVALID_ACTION',
              `Seat ${action.seat} does not hold all 4 tiles for concealed_kong`,
              { action },
            );
          }
          const k0 = tileIdToKind(action.tiles[0]);
          if (!action.tiles.every((t) => tileIdToKind(t) === k0)) {
            throw new MahjongError(
              'INVALID_ACTION',
              `All 4 tiles in concealed_kong must be of the same kind`,
              { action },
            );
          }
          if (!ruleSet.canMeldWithTiles(state, action.seat, action.tiles)) {
            throw new MahjongError(
              'ILLEGAL_MELD_WITH_HUN',
              `Cannot form concealed_kong with hun tiles`,
              { action },
            );
          }
          return;
        }

        case 'added_kong': {
          if (state.wall.length === 0) {
            throw new MahjongError(
              'EMPTY_WALL_KONG_FORBIDDEN',
              `Cannot declare added_kong when wall is empty`,
              { action },
            );
          }
          if (!player.hand.includes(action.tile)) {
            throw new MahjongError(
              'INVALID_ACTION',
              `Tile ${action.tile} is not in seat ${action.seat}'s hand`,
              { action },
            );
          }
          const tileKind = tileIdToKind(action.tile);
          const hasPeng = player.melds.some(
            (m) => m.type === 'peng' && tileIdToKind(m.tiles[0]) === tileKind,
          );
          if (!hasPeng) {
            throw new MahjongError(
              'INVALID_ACTION',
              `No matching peng meld for added_kong of kind ${tileKind}`,
              { action },
            );
          }
          if (!ruleSet.canMeldWithTiles(state, action.seat, [action.tile])) {
            throw new MahjongError(
              'ILLEGAL_MELD_WITH_HUN',
              `Cannot form added_kong with hun tile`,
              { action },
            );
          }
          return;
        }

        case 'hu': {
          if (state.turnContext.isAfterPeng) {
            throw new MahjongError(
              'INVALID_ACTION',
              `Cannot declare self-draw hu immediately after peng`,
              { action },
            );
          }
          const legal = getLegalActions(state, action.seat, ruleSet);
          if (!legal.some((a) => a.type === 'hu')) {
            throw new MahjongError('INVALID_ACTION', `Seat ${action.seat} cannot hu now`, {
              action,
            });
          }
          return;
        }

        case 'replace_flower': {
          if (!player.hand.includes(action.tile) || !getTileInfo(action.tile).isFlower) {
            throw new MahjongError(
              'INVALID_ACTION',
              `Tile ${action.tile} is not a flower tile in seat ${action.seat}'s hand`,
              { action },
            );
          }
          if (state.wall.length === 0) {
            throw new MahjongError(
              'EMPTY_WALL_KONG_FORBIDDEN',
              `Cannot replace flower when wall is empty`,
              { action },
            );
          }
          return;
        }
      }
    }
  }
}
