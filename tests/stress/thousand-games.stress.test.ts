import { describe, expect, it } from 'vitest';
import {
  createRuleConfig,
  createSeededRng,
  NO_WIND_TILE_COUNT,
  STANDARD_TILE_COUNT,
  tileIdToKind,
  type GameEvent,
  type GameState,
  type RuleConfig,
  type SeatIndex,
  type TileId,
} from '../../src/core';
import { createHuEvaluator } from '../../src/algo';
import { HenanRuleSet } from '../../src/rules';
import {
  applyAction,
  buildReplayRecord,
  getLegalActions,
  initRound,
  projectPlayerView,
  ReplayPlayer,
  validateAction,
} from '../../src/engine';
import { BasicAIPlayer } from '../../src/ai';

function buildRandomConfig(rng: ReturnType<typeof createSeededRng>): RuleConfig {
  const includeHonors = rng.next() < 0.7;
  const enableHun = rng.next() < 0.6;
  const winMode = rng.next() < 0.5 ? 'self_draw_only' : 'allow_discard';
  const allowMultiWin = rng.next() < 0.65;
  const enableFourHunWin = enableHun && rng.next() < 0.8;
  const enablePassRestriction = rng.next() < 0.75;
  const enableXiaPao = rng.next() < 0.7;
  const keepKongOnDraw = rng.next() < 0.6;
  const dealerExtraBase = rng.next() < 0.5 ? 1 : 0;
  const allowRobbingKong = rng.next() < 0.8;
  const baseScore = rng.next() < 0.7 ? 1 : 2;

  return createRuleConfig('henan_hun', {
    presetId: 'custom',
    includeHonors,
    enableHun,
    winMode,
    allowMultiWin,
    allowRobbingKong,
    enableFourHunWin,
    enablePassRestriction,
    enableXiaPao,
    keepKongOnDraw,
    dealerExtraBase,
    baseScore,
  });
}

function assertTileConservation(state: GameState): void {
  const expectedTotal = state.config.includeHonors ? STANDARD_TILE_COUNT : NO_WIND_TILE_COUNT;
  const seen = new Set<TileId>();

  for (const player of state.players) {
    for (const t of player.hand) {
      if (seen.has(t)) {
        throw new Error(`Duplicate tile ${t} in seat ${player.seat} hand (seed=${state.seed})`);
      }
      seen.add(t);
    }
    for (const m of player.melds) {
      for (const t of m.tiles) {
        if (seen.has(t)) {
          throw new Error(`Duplicate tile ${t} in seat ${player.seat} meld (seed=${state.seed})`);
        }
        seen.add(t);
      }
    }
    for (const t of player.discards) {
      if (seen.has(t)) {
        throw new Error(`Duplicate tile ${t} in seat ${player.seat} discard (seed=${state.seed})`);
      }
      seen.add(t);
    }
  }

  for (const t of state.wall) {
    if (seen.has(t)) {
      throw new Error(`Duplicate tile ${t} in wall (seed=${state.seed})`);
    }
    seen.add(t);
  }

  if (state.hunIndicator !== null) {
    if (seen.has(state.hunIndicator)) {
      throw new Error(`Duplicate tile ${state.hunIndicator} as hunIndicator (seed=${state.seed})`);
    }
    seen.add(state.hunIndicator);
  }

  if (seen.size !== expectedTotal) {
    throw new Error(
      `Tile conservation violated: expected ${expectedTotal}, got ${seen.size} (seed=${state.seed})`,
    );
  }
}

function selectNextActingSeat(state: GameState, ruleSet: HenanRuleSet): SeatIndex {
  if (state.phase === 'xiapao') {
    for (let i = 0; i < 4; i++) {
      const seat = i as SeatIndex;
      if (state.players[seat].xiapao === null) return seat;
    }
    throw new Error(`No seat pending xiapao (seed=${state.seed})`);
  }

  if (state.phase === 'playing_turn') {
    return state.turnSeat;
  }

  if (state.phase === 'awaiting_claim' || state.phase === 'awaiting_rob_kong') {
    const source = state.pendingClaim!.sourceSeat;
    for (let offset = 1; offset <= 3; offset++) {
      const seat = ((source + offset) % 4) as SeatIndex;
      if (getLegalActions(state, seat, ruleSet).length > 0) {
        return seat;
      }
    }
    throw new Error(`No eligible seat in ${state.phase} (seed=${state.seed})`);
  }

  throw new Error(`Unexpected phase ${state.phase} (seed=${state.seed})`);
}

async function runStressBatch(params: {
  readonly label: string;
  readonly count: number;
  readonly baseSeed: number;
  readonly minReplaySamples: number;
  readonly configFactory: (localIdx: number) => RuleConfig;
}): Promise<void> {
  const huEvaluator = createHuEvaluator();
  const ruleSet = new HenanRuleSet(huEvaluator);

  const stats = {
    wins: 0,
    draws: 0,
    kongs: 0,
    robbingKongs: 0,
    multiWins: 0,
    replaysVerified: 0,
  };

  const sampledReplays: Array<{
    readonly state: GameState;
    readonly record: ReturnType<typeof buildReplayRecord>;
  }> = [];

  for (let i = 0; i < params.count; i++) {
    // Yield periodically to keep Vitest worker RPC heartbeats responsive
    if (i > 0 && i % 15 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    const seed = params.baseSeed + i;
    const config = params.configFactory(i);
    const dealerSeat = (i % 4) as SeatIndex;

    const bots: readonly [BasicAIPlayer, BasicAIPlayer, BasicAIPlayer, BasicAIPlayer] = [
      new BasicAIPlayer(huEvaluator, { id: `bot-0-${seed}`, seed: seed * 17 + 1 }),
      new BasicAIPlayer(huEvaluator, { id: `bot-1-${seed}`, seed: seed * 17 + 2 }),
      new BasicAIPlayer(huEvaluator, { id: `bot-2-${seed}`, seed: seed * 17 + 3 }),
      new BasicAIPlayer(huEvaluator, { id: `bot-3-${seed}`, seed: seed * 17 + 4 }),
    ];

    const init = initRound(
      {
        roundIndex: i + 1,
        seed,
        config,
        dealerSeat,
        prevalentWind: 'east',
        initialScores: [0, 0, 0, 0],
      },
      ruleSet,
    );

    let state = init.state;
    const events: GameEvent[] = [...init.events];
    assertTileConservation(state);

    let actionCount = 0;
    const MAX_ACTIONS_PER_ROUND = 600;

    while (state.phase !== 'round_over') {
      actionCount += 1;
      if (actionCount > MAX_ACTIONS_PER_ROUND) {
        throw new Error(
          `Deadlock detected in ${params.label} at i=${i}, seed=${seed}, phase=${state.phase}, wall=${state.wall.length}`,
        );
      }

      const seat = selectNextActingSeat(state, ruleSet);
      const view = projectPlayerView(state, seat, { ruleSet, godMode: false });

      if (state.wall.length === 0) {
        const hasKong = view.legalActions.some(
          (a) =>
            a.type === 'concealed_kong' ||
            a.type === 'added_kong' ||
            a.type === 'exposed_kong',
        );
        if (hasKong) {
          throw new Error(`Kong offered with empty wall in ${params.label} seed=${seed}`);
        }
      }

      const action =
        state.phase === 'xiapao'
          ? ({ type: 'select_xiapao', seat, pao: bots[seat].chooseXiaPao(view) } as const)
          : bots[seat].chooseAction(view);

      if (state.config.enableHun && state.hunKind !== null) {
        if (action.type === 'discard' && tileIdToKind(action.tile) === state.hunKind) {
          throw new Error(`Bot discarded hun tile in ${params.label} seed=${seed}`);
        }
        if (action.type === 'peng' || action.type === 'exposed_kong') {
          if (
            tileIdToKind(action.targetTile) === state.hunKind ||
            action.useTiles.some((t) => tileIdToKind(t) === state.hunKind)
          ) {
            throw new Error(`Bot melded hun tile in ${params.label} seed=${seed}`);
          }
        }
        if (
          action.type === 'concealed_kong' &&
          action.tiles.some((t) => tileIdToKind(t) === state.hunKind)
        ) {
          throw new Error(`Bot concealed_kong hun tile in ${params.label} seed=${seed}`);
        }
        if (action.type === 'added_kong' && tileIdToKind(action.tile) === state.hunKind) {
          throw new Error(`Bot added_kong hun tile in ${params.label} seed=${seed}`);
        }
      }

      validateAction(state, action, ruleSet);
      const applied = applyAction(state, action, ruleSet);
      state = applied.state;
      events.push(...applied.events);

      assertTileConservation(state);
    }

    const settlement = state.settlement!;
    expect(settlement).not.toBeNull();
    const deltaSum =
      settlement.netDeltas[0] +
      settlement.netDeltas[1] +
      settlement.netDeltas[2] +
      settlement.netDeltas[3];
    expect(deltaSum).toBe(0);

    const cumSum =
      settlement.cumulativeScores[0] +
      settlement.cumulativeScores[1] +
      settlement.cumulativeScores[2] +
      settlement.cumulativeScores[3];
    expect(cumSum).toBe(0);

    stats.kongs += settlement.kongRecords.length;
    if (settlement.outcome === 'draw') {
      stats.draws += 1;
    } else {
      stats.wins += 1;
      if (settlement.winType === 'robbing_kong') stats.robbingKongs += 1;
      if (settlement.winners.length > 1) stats.multiWins += 1;
    }

    const stride = Math.max(1, Math.floor(params.count / params.minReplaySamples));
    const shouldSample =
      i % stride === 0 ||
      (settlement.outcome === 'draw' && stats.draws <= 10) ||
      (settlement.winType === 'robbing_kong' && stats.robbingKongs <= 10) ||
      (settlement.winners.length > 1 && stats.multiWins <= 10);

    if (shouldSample) {
      const record = buildReplayRecord({
        roundId: `${params.label}-${i}`,
        roundIndex: state.roundIndex,
        seed,
        config,
        dealerSeat,
        prevalentWind: 'east',
        seatWinds: state.seatWinds,
        players: [
          { seat: 0, name: 'Bot0', isAI: true, initialScore: 0 },
          { seat: 1, name: 'Bot1', isAI: true, initialScore: 0 },
          { seat: 2, name: 'Bot2', isAI: true, initialScore: 0 },
          { seat: 3, name: 'Bot3', isAI: true, initialScore: 0 },
        ],
        initialWall: init.initialWall,
        events,
        settlement,
      });
      sampledReplays.push({ state, record });
    }
  }

  expect(sampledReplays.length).toBeGreaterThanOrEqual(params.minReplaySamples);

  for (let rIdx = 0; rIdx < sampledReplays.length; rIdx++) {
    if (rIdx > 0 && rIdx % 25 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    const { state, record } = sampledReplays[rIdx];
    const replay = new ReplayPlayer(record, ruleSet);
    for (let step = 0; step < replay.totalSteps; step++) {
      replay.stepForward();
    }
    expect(replay.currentStep).toBe(replay.totalSteps);

    const replayView = replay.getView(0, true);
    const originalView = projectPlayerView(state, 0, { ruleSet, godMode: true });

    expect(replayView.phase).toBe('round_over');
    expect(replayView.remainingWallCount).toBe(originalView.remainingWallCount);
    expect(replayView.hunIndicator).toBe(originalView.hunIndicator);
    expect(replayView.hunKind).toBe(originalView.hunKind);
    expect(replayView.settlement).toEqual(originalView.settlement);

    for (let s = 0; s < 4; s++) {
      expect(replayView.players[s].hand).toEqual(originalView.players[s].hand);
      expect(replayView.players[s].melds).toEqual(originalView.players[s].melds);
      expect(replayView.players[s].discards).toEqual(originalView.players[s].discards);
      expect(replayView.players[s].score).toBe(originalView.players[s].score);
      expect(replayView.players[s].xiapao).toBe(originalView.players[s].xiapao);
    }

    if (replay.keyFrames.length > 0) {
      replay.jumpToKeyFrame(replay.keyFrames.length - 1);
      expect(replay.currentStep).toBe(
        replay.keyFrames[replay.keyFrames.length - 1].eventIndex + 1,
      );
    }
    stats.replaysVerified += 1;
  }

  expect(stats.wins + stats.draws).toBe(params.count);
  expect(stats.wins).toBeGreaterThan(0);
  expect(stats.replaysVerified).toBeGreaterThanOrEqual(params.minReplaySamples);
}

describe('1000-Game 4-Bot Stress Test', () => {
  it('simulates 200 henan_hun games with zero-sum, invariants, and replay consistency', { timeout: 60_000 }, async () => {
    await runStressBatch({
      label: 'henan_hun',
      count: 200,
      baseSeed: 10_000,
      minReplaySamples: 25,
      configFactory: () => createRuleConfig('henan_hun'),
    });
  });

  it('simulates 200 henan_plain games with zero-sum, invariants, and replay consistency', { timeout: 60_000 }, async () => {
    await runStressBatch({
      label: 'henan_plain',
      count: 200,
      baseSeed: 20_000,
      minReplaySamples: 25,
      configFactory: () => createRuleConfig('henan_plain'),
    });
  });

  it('simulates 200 henan_nowind games with zero-sum, invariants, and replay consistency', { timeout: 60_000 }, async () => {
    await runStressBatch({
      label: 'henan_nowind',
      count: 200,
      baseSeed: 30_000,
      minReplaySamples: 25,
      configFactory: () => createRuleConfig('henan_nowind'),
    });
  });

  it('simulates 400 randomized rule toggle combinations with zero-sum, invariants, and replay consistency', { timeout: 120_000 }, async () => {
    const rng = createSeededRng(20261226);
    await runStressBatch({
      label: 'randomized',
      count: 400,
      baseSeed: 40_000,
      minReplaySamples: 50,
      configFactory: () => buildRandomConfig(rng),
    });
  });
});
