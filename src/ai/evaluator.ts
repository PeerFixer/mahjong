import {
  MAX_STANDARD_TILE_KIND,
  getTileInfo,
  tileIdToKind,
  type Action,
  type Meld,
  type PlayerView,
  type PublicMeldView,
  type TileId,
  type TileKind,
} from '../core';
import type { HuEvaluator, ShantenResult } from '../algo/types';

export interface DiscardCandidateEvaluation {
  readonly action: Extract<Action, { type: 'discard' }>;
  readonly tile: TileId;
  readonly tileKind: TileKind;
  readonly shanten: number;
  readonly ukeireKinds: readonly TileKind[];
  readonly ukeireRemainingCount: number;
  readonly tileKeepScore: number;
  readonly score: number;
}

export interface MeldDecisionEvaluation {
  readonly action: Action;
  readonly accept: boolean;
  readonly shantenBefore: number;
  readonly shantenAfter: number;
  readonly ukeireBefore: number;
  readonly ukeireAfter: number;
}

export function toOwnMelds(publicMelds: readonly PublicMeldView[]): Meld[] {
  return publicMelds.map((pm) => ({
    type: pm.type,
    tiles: pm.tiles ?? [],
    claimedTile: pm.claimedTile,
    fromSeat: pm.fromSeat,
    isConcealed: pm.isConcealed,
  }));
}

/**
 * 统计当前 PlayerView 中所有合法可见牌的牌种数量（0..33）。
 * 严格遵循信息隔离：即使传入 godMode=true 的视图，也仅读取自己的手牌与暗杠，绝不读取他家手牌或他家暗杠。
 */
export function countVisibleTileKinds(view: PlayerView): number[] {
  const counts = new Array<number>(MAX_STANDARD_TILE_KIND + 1).fill(0);

  const addTile = (tileId: TileId): void => {
    const kind = tileIdToKind(tileId);
    if (kind >= 0 && kind <= MAX_STANDARD_TILE_KIND) {
      counts[kind] += 1;
    }
  };

  for (const player of view.players) {
    const isSelf = player.seat === view.viewerSeat;
    if (isSelf && player.hand !== null) {
      for (const tile of player.hand) {
        addTile(tile);
      }
    }
    for (const meld of player.melds) {
      if ((isSelf || !meld.isConcealed) && meld.tiles !== null) {
        for (const tile of meld.tiles) {
          addTile(tile);
        }
      }
    }
    for (const tile of player.discards) {
      addTile(tile);
    }
  }

  if (view.hunIndicator !== null) {
    addTile(view.hunIndicator);
  }

  return counts;
}

export function countRemainingCopies(
  kinds: readonly TileKind[],
  visibleCounts: readonly number[],
): number {
  let total = 0;
  for (const kind of kinds) {
    if (kind >= 0 && kind <= MAX_STANDARD_TILE_KIND) {
      total += Math.max(0, 4 - visibleCounts[kind]);
    }
  }
  return total;
}

/**
 * 计算单张牌在当前手牌中的保留价值（数值越高越应保留，越低越孤立应优先打出）。
 */
export function evaluateTileKeepValue(
  hand: readonly TileId[],
  candidateTile: TileId,
  hunKind: TileKind | null,
  enableHun: boolean,
  visibleCounts?: readonly number[],
): number {
  const info = getTileInfo(candidateTile);

  if (enableHun && hunKind !== null && info.kind === hunKind) {
    return 10000;
  }

  let sameKindCount = 0;
  const suitRankCounts = new Array<number>(10).fill(0);

  for (const tile of hand) {
    if (tile === candidateTile) continue;
    const other = getTileInfo(tile);
    if (enableHun && hunKind !== null && other.kind === hunKind) {
      continue;
    }
    if (other.kind === info.kind) {
      sameKindCount += 1;
    }
    if (!info.isHonor && !info.isFlower && other.suit === info.suit) {
      suitRankCounts[other.rank] += 1;
    }
  }

  let value = 0;

  // 牌型基础分：孤立字牌 < 孤立幺九边张 < 2/8 次边张 < 3..7 中张
  if (info.isHonor) {
    value += 2;
  } else if (info.isFlower) {
    value += 0;
  } else if (info.rank === 1 || info.rank === 9) {
    value += 6;
  } else if (info.rank === 2 || info.rank === 8) {
    value += 10;
  } else {
    value += 14;
  }

  // 对子 / 刻子 / 杠子价值
  if (sameKindCount === 1) {
    value += 32;
  } else if (sameKindCount === 2) {
    value += 56;
  } else if (sameKindCount >= 3) {
    value += 72;
  }

  // 数牌邻接搭子（两面/边张/嵌张）价值
  if (!info.isHonor && !info.isFlower) {
    const r = info.rank;
    const left1 = r >= 2 ? suitRankCounts[r - 1] : 0;
    const right1 = r <= 8 ? suitRankCounts[r + 1] : 0;
    const left2 = r >= 3 ? suitRankCounts[r - 2] : 0;
    const right2 = r <= 7 ? suitRankCounts[r + 2] : 0;

    if (left1 > 0) value += 22 + Math.min(2, left1 - 1) * 4;
    if (right1 > 0) value += 22 + Math.min(2, right1 - 1) * 4;
    if (left2 > 0) value += 12 + Math.min(2, left2 - 1) * 2;
    if (right2 > 0) value += 12 + Math.min(2, right2 - 1) * 2;

    // 边张（如 12、89）相对两面（如 45）略弱
    if ((r === 1 && right1 > 0) || (r === 9 && left1 > 0)) {
      value -= 4;
    }
  }

  // 可见池剩余张数微调：同种牌若已几乎见绝，凑对/碰概率更低
  if (visibleCounts && info.kind <= MAX_STANDARD_TILE_KIND) {
    const remainingSelf = Math.max(0, 4 - visibleCounts[info.kind]);
    value += remainingSelf * 0.5;
  }

  return value;
}

function removeOneTile(hand: readonly TileId[], tileToRemove: TileId): TileId[] {
  const result: TileId[] = [];
  let removed = false;
  for (const tile of hand) {
    if (!removed && tile === tileToRemove) {
      removed = true;
      continue;
    }
    result.push(tile);
  }
  return result;
}

function removeTiles(hand: readonly TileId[], tilesToRemove: readonly TileId[]): TileId[] {
  let current = hand.slice();
  for (const tile of tilesToRemove) {
    current = removeOneTile(current, tile);
  }
  return current;
}

function isDiscardableTile(view: PlayerView, tile: TileId): boolean {
  if (!view.config.enableHun || view.hunKind === null || view.config.allowDiscardHun) {
    return true;
  }
  return tileIdToKind(tile) !== view.hunKind;
}

/**
 * 评估所有合法出牌候选，按推荐优先级降序排列（index 0 为最优出牌）。
 */
export function evaluateDiscardCandidates(
  view: PlayerView,
  huEvaluator: HuEvaluator,
  discardActions?: readonly Extract<Action, { type: 'discard' }>[],
): DiscardCandidateEvaluation[] {
  const actions =
    discardActions ??
    view.legalActions.filter(
      (a): a is Extract<Action, { type: 'discard' }> => a.type === 'discard',
    );

  if (actions.length === 0) {
    return [];
  }

  const viewer = view.players[view.viewerSeat];
  const ownHand = viewer.hand;
  if (ownHand === null) {
    return actions.map((action) => ({
      action,
      tile: action.tile,
      tileKind: tileIdToKind(action.tile),
      shanten: 99,
      ukeireKinds: [],
      ukeireRemainingCount: 0,
      tileKeepScore: 0,
      score: 0,
    }));
  }

  const ownMelds = toOwnMelds(viewer.melds);
  const visibleCounts = countVisibleTileKinds(view);
  const shantenCache = new Map<TileKind, ShantenResult>();

  const evaluations: DiscardCandidateEvaluation[] = actions.map((action) => {
    const tile = action.tile;
    const tileKind = tileIdToKind(tile);

    let shantenResult = shantenCache.get(tileKind);
    if (!shantenResult) {
      const remainingHand = removeOneTile(ownHand, tile);
      shantenResult = huEvaluator.computeShanten(
        remainingHand,
        ownMelds,
        view.hunKind,
        view.config.enableHun,
      );
      shantenCache.set(tileKind, shantenResult);
    }

    const ukeireRemainingCount = countRemainingCopies(shantenResult.ukeireKinds, visibleCounts);
    const tileKeepScore = evaluateTileKeepValue(
      ownHand,
      tile,
      view.hunKind,
      view.config.enableHun,
      visibleCounts,
    );

    const score =
      -shantenResult.shanten * 1_000_000 +
      ukeireRemainingCount * 1_000 +
      shantenResult.ukeireKinds.length * 100 -
      tileKeepScore;

    return {
      action,
      tile,
      tileKind,
      shanten: shantenResult.shanten,
      ukeireKinds: shantenResult.ukeireKinds,
      ukeireRemainingCount,
      tileKeepScore,
      score,
    };
  });

  evaluations.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.tile - b.tile;
  });

  return evaluations;
}

function getBestPostMeldShanten(
  handAfterMeld: readonly TileId[],
  meldsAfterMeld: readonly Meld[],
  view: PlayerView,
  huEvaluator: HuEvaluator,
  visibleCounts: readonly number[],
): {
  readonly shanten: number;
  readonly ukeireRemaining: number;
  readonly ukeireKindCount: number;
} | null {
  const candidates = handAfterMeld.filter((t) => isDiscardableTile(view, t));
  if (candidates.length === 0) {
    return null;
  }

  let bestShanten = Number.POSITIVE_INFINITY;
  let bestUkeireRemaining = -1;
  let bestUkeireKindCount = -1;
  const testedKinds = new Set<TileKind>();

  for (const discardTile of candidates) {
    const kind = tileIdToKind(discardTile);
    if (testedKinds.has(kind)) continue;
    testedKinds.add(kind);

    const remaining = removeOneTile(handAfterMeld, discardTile);
    const res = huEvaluator.computeShanten(
      remaining,
      meldsAfterMeld,
      view.hunKind,
      view.config.enableHun,
    );
    const ukeireRemaining = countRemainingCopies(res.ukeireKinds, visibleCounts);

    if (
      res.shanten < bestShanten ||
      (res.shanten === bestShanten &&
        (ukeireRemaining > bestUkeireRemaining ||
          (ukeireRemaining === bestUkeireRemaining && res.ukeireKinds.length > bestUkeireKindCount)))
    ) {
      bestShanten = res.shanten;
      bestUkeireRemaining = ukeireRemaining;
      bestUkeireKindCount = res.ukeireKinds.length;
    }
  }

  return {
    shanten: bestShanten,
    ukeireRemaining: bestUkeireRemaining,
    ukeireKindCount: bestUkeireKindCount,
  };
}

function getBestCurrentTurnShanten(
  view: PlayerView,
  huEvaluator: HuEvaluator,
  visibleCounts: readonly number[],
): { readonly shanten: number; readonly ukeireRemaining: number } {
  const discardEvals = evaluateDiscardCandidates(view, huEvaluator);
  if (discardEvals.length > 0) {
    return {
      shanten: discardEvals[0].shanten,
      ukeireRemaining: discardEvals[0].ukeireRemainingCount,
    };
  }
  const viewer = view.players[view.viewerSeat];
  const ownHand = viewer.hand ?? [];
  const ownMelds = toOwnMelds(viewer.melds);
  const res = huEvaluator.computeShanten(ownHand, ownMelds, view.hunKind, view.config.enableHun);
  return {
    shanten: res.shanten,
    ukeireRemaining: countRemainingCopies(res.ukeireKinds, visibleCounts),
  };
}

/**
 * 评估副露动作（碰 / 吃 / 点杠 / 暗杠 / 补杠）是否值得执行。
 */
export function evaluateMeldDecision(
  view: PlayerView,
  action: Action,
  huEvaluator: HuEvaluator,
): MeldDecisionEvaluation {
  const viewer = view.players[view.viewerSeat];
  const ownHand = viewer.hand;
  if (ownHand === null) {
    return {
      action,
      accept: false,
      shantenBefore: 99,
      shantenAfter: 99,
      ukeireBefore: 0,
      ukeireAfter: 0,
    };
  }

  const ownMelds = toOwnMelds(viewer.melds);
  const visibleCounts = countVisibleTileKinds(view);

  if (action.type === 'peng' || action.type === 'chi') {
    const before = huEvaluator.computeShanten(
      ownHand,
      ownMelds,
      view.hunKind,
      view.config.enableHun,
    );
    const ukeireBefore = countRemainingCopies(before.ukeireKinds, visibleCounts);

    const newMeld: Meld = {
      type: action.type,
      tiles: [action.targetTile, action.useTiles[0], action.useTiles[1]],
      claimedTile: action.targetTile,
      fromSeat: view.lastDiscard?.seat,
      isConcealed: false,
    };
    const handAfterMeld = removeTiles(ownHand, action.useTiles);
    const meldsAfter = [...ownMelds, newMeld];
    const after = getBestPostMeldShanten(
      handAfterMeld,
      meldsAfter,
      view,
      huEvaluator,
      visibleCounts,
    );

    if (after === null) {
      return {
        action,
        accept: false,
        shantenBefore: before.shanten,
        shantenAfter: 99,
        ukeireBefore,
        ukeireAfter: 0,
      };
    }

    const strictlyReducesShanten = after.shanten < before.shanten;
    const isDeadTenpaiWait =
      after.shanten === 0 && after.ukeireKindCount > 0 && after.ukeireRemaining === 0;

    return {
      action,
      accept: strictlyReducesShanten && !isDeadTenpaiWait,
      shantenBefore: before.shanten,
      shantenAfter: after.shanten,
      ukeireBefore,
      ukeireAfter: after.ukeireRemaining,
    };
  }

  if (action.type === 'exposed_kong') {
    const before = huEvaluator.computeShanten(
      ownHand,
      ownMelds,
      view.hunKind,
      view.config.enableHun,
    );
    const ukeireBefore = countRemainingCopies(before.ukeireKinds, visibleCounts);

    const newMeld: Meld = {
      type: 'exposed_kong',
      tiles: [action.targetTile, ...action.useTiles],
      claimedTile: action.targetTile,
      fromSeat: view.lastDiscard?.seat,
      isConcealed: false,
    };
    const handAfterKong = removeTiles(ownHand, action.useTiles);
    const meldsAfter = [...ownMelds, newMeld];
    const after = huEvaluator.computeShanten(
      handAfterKong,
      meldsAfter,
      view.hunKind,
      view.config.enableHun,
    );
    const ukeireAfter = countRemainingCopies(after.ukeireKinds, visibleCounts);

    const keepsTenpai =
      before.shanten !== 0 ||
      (after.shanten === 0 && (ukeireAfter > 0 || ukeireBefore === 0));

    return {
      action,
      accept: after.shanten <= before.shanten && keepsTenpai,
      shantenBefore: before.shanten,
      shantenAfter: after.shanten,
      ukeireBefore,
      ukeireAfter,
    };
  }

  if (action.type === 'concealed_kong') {
    const before = getBestCurrentTurnShanten(view, huEvaluator, visibleCounts);
    const newMeld: Meld = {
      type: 'concealed_kong',
      tiles: action.tiles,
      isConcealed: true,
    };
    const handAfterKong = removeTiles(ownHand, action.tiles);
    const meldsAfter = [...ownMelds, newMeld];
    const after = huEvaluator.computeShanten(
      handAfterKong,
      meldsAfter,
      view.hunKind,
      view.config.enableHun,
    );
    const ukeireAfter = countRemainingCopies(after.ukeireKinds, visibleCounts);

    const keepsTenpai =
      before.shanten !== 0 || (after.shanten === 0 && (ukeireAfter > 0 || before.ukeireRemaining === 0));

    return {
      action,
      accept: after.shanten <= before.shanten && keepsTenpai,
      shantenBefore: before.shanten,
      shantenAfter: after.shanten,
      ukeireBefore: before.ukeireRemaining,
      ukeireAfter,
    };
  }

  if (action.type === 'added_kong') {
    const before = getBestCurrentTurnShanten(view, huEvaluator, visibleCounts);
    const targetKind = tileIdToKind(action.tile);
    const meldsAfter = ownMelds.map((m) =>
      m.type === 'peng' && m.tiles.length > 0 && tileIdToKind(m.tiles[0]) === targetKind
        ? {
            ...m,
            type: 'added_kong' as const,
            tiles: [...m.tiles, action.tile],
            claimedTile: action.tile,
            originalPengFromSeat: m.fromSeat,
            fromSeat: undefined,
          }
        : m,
    );
    const handAfterKong = removeOneTile(ownHand, action.tile);
    const after = huEvaluator.computeShanten(
      handAfterKong,
      meldsAfter,
      view.hunKind,
      view.config.enableHun,
    );
    const ukeireAfter = countRemainingCopies(after.ukeireKinds, visibleCounts);

    const keepsTenpai =
      before.shanten !== 0 || (after.shanten === 0 && (ukeireAfter > 0 || before.ukeireRemaining === 0));

    return {
      action,
      accept: after.shanten <= before.shanten && keepsTenpai,
      shantenBefore: before.shanten,
      shantenAfter: after.shanten,
      ukeireBefore: before.ukeireRemaining,
      ukeireAfter,
    };
  }

  return {
    action,
    accept: false,
    shantenBefore: 99,
    shantenAfter: 99,
    ukeireBefore: 0,
    ukeireAfter: 0,
  };
}
