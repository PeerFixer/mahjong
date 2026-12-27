import { describe, expect, it } from 'vitest';
import {
  createRuleConfig,
  FULL_TILE_COUNT,
  STANDARD_TILE_COUNT,
  type GameEvent,
  type GameState,
  type RuleConfig,
  type SeatIndex,
  type TileId,
  type Wind,
} from '../../src/core';
import { createMcrHuEvaluator } from '../../src/algo';
import { McrRuleSet } from '../../src/rules';
import {
  applyAction,
  buildReplayRecord,
  getLegalActions,
  initRound,
  projectPlayerView,
  ReplayPlayer,
  validateAction,
} from '../../src/engine';
import { McrAIPlayer } from '../../src/ai';

const WINDS: readonly Wind[] = ['east', 'south', 'west', 'north'];

function assertMcrTileConservation(state: GameState): void {
  const expectedTotal = state.config.includeFlowers ? FULL_TILE_COUNT : STANDARD_TILE_COUNT;
  const seen = new Set<TileId>();

  for (const player of state.players) {
    for (const t of player.hand) {
      if (t >= STANDARD_TILE_COUNT) {
        throw new Error(
          `Flower tile ${t} remained in seat ${player.seat} hand (seed=${state.seed})`,
        );
      }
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
    for (const t of player.flowers) {
      if (t < STANDARD_TILE_COUNT || t >= FULL_TILE_COUNT) {
        throw new Error(`Non-flower tile ${t} in seat ${player.seat} flowers (seed=${state.seed})`);
      }
      if (seen.has(t)) {
        throw new Error(`Duplicate tile ${t} in seat ${player.seat} flowers (seed=${state.seed})`);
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

  if (seen.size !== expectedTotal) {
    throw new Error(
      `MCR tile conservation violated: expected ${expectedTotal}, got ${seen.size} (seed=${state.seed})`,
    );
  }
}

function selectNextActingSeat(state: GameState, ruleSet: McrRuleSet): SeatIndex {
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

interface BatchStats {
  readonly label: string;
  readonly count: number;
  readonly elapsedMs: number;
  readonly wins: number;
  readonly draws: number;
  readonly totalBaseFan: number;
  readonly totalFinalFan: number;
  readonly totalFlowers: number;
  readonly winnerCount: number;
  readonly chis: number;
  readonly kongs: number;
  readonly replaysVerified: number;
}

async function runMcrStressBatch(params: {
  readonly label: string;
  readonly count: number;
  readonly baseSeed: number;
  readonly configFactory: (localIdx: number) => RuleConfig;
}): Promise<BatchStats> {
  const startMs = Date.now();
  const huEvaluator = createMcrHuEvaluator();
  const ruleSet = new McrRuleSet({ huEvaluator });

  let wins = 0;
  let draws = 0;
  let totalBaseFan = 0;
  let totalFinalFan = 0;
  let totalFlowers = 0;
  let winnerCount = 0;
  let chis = 0;
  let kongs = 0;
  let replaysVerified = 0;

  for (let i = 0; i < params.count; i++) {
    if (i > 0 && i % 10 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    const seed = params.baseSeed + i;
    const config = params.configFactory(i);
    const dealerSeat = (i % 4) as SeatIndex;
    const prevalentWind = WINDS[Math.floor(i / 4) % 4];

    const bots: readonly [McrAIPlayer, McrAIPlayer, McrAIPlayer, McrAIPlayer] = [
      new McrAIPlayer(huEvaluator, { id: `mcr-bot-0-${seed}` }),
      new McrAIPlayer(huEvaluator, { id: `mcr-bot-1-${seed}` }),
      new McrAIPlayer(huEvaluator, { id: `mcr-bot-2-${seed}` }),
      new McrAIPlayer(huEvaluator, { id: `mcr-bot-3-${seed}` }),
    ];

    const init = initRound(
      {
        roundIndex: i + 1,
        seed,
        config,
        dealerSeat,
        prevalentWind,
        initialScores: [0, 0, 0, 0],
      },
      ruleSet,
    );

    let state = init.state;
    const events: GameEvent[] = [...init.events];
    assertMcrTileConservation(state);

    let actionCount = 0;
    const MAX_ACTIONS_PER_ROUND = 700;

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

      const action = bots[seat].chooseAction(view);
      validateAction(state, action, ruleSet);

      if (action.type === 'chi') chis += 1;
      if (
        action.type === 'concealed_kong' ||
        action.type === 'added_kong' ||
        action.type === 'exposed_kong'
      ) {
        kongs += 1;
      }

      const applied = applyAction(state, action, ruleSet);
      state = applied.state;
      events.push(...applied.events);

      assertMcrTileConservation(state);
    }

    const settlement = state.settlement!;
    expect(settlement).not.toBeNull();

    // Zero-sum invariant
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

    // Strict dealer rotation invariant
    expect(settlement.nextDealerSeat).toBe(((dealerSeat + 1) % 4) as SeatIndex);

    const roundFlowers = state.players.reduce((acc, p) => acc + p.flowers.length, 0);
    totalFlowers += roundFlowers;

    if (settlement.outcome === 'draw') {
      draws += 1;
      expect(settlement.netDeltas).toEqual([0, 0, 0, 0]);
    } else {
      wins += 1;
      for (const w of settlement.winners) {
        winnerCount += 1;
        totalBaseFan += w.baseFan ?? 0;
        totalFinalFan += w.totalFan ?? 0;
        if ((config.minFan ?? 8) > 0) {
          expect(w.baseFan ?? 0).toBeGreaterThanOrEqual(config.minFan ?? 8);
        }
      }
    }

    // Verify 100% ReplayRecord consistency on EVERY SINGLE round
    const record = buildReplayRecord({
      roundId: `${params.label}-${i}`,
      roundIndex: state.roundIndex,
      seed,
      config,
      dealerSeat,
      prevalentWind,
      seatWinds: state.seatWinds,
      players: [
        { seat: 0, name: 'McrBot0', isAI: true, initialScore: 0 },
        { seat: 1, name: 'McrBot1', isAI: true, initialScore: 0 },
        { seat: 2, name: 'McrBot2', isAI: true, initialScore: 0 },
        { seat: 3, name: 'McrBot3', isAI: true, initialScore: 0 },
      ],
      initialWall: init.initialWall,
      events,
      settlement,
    });

    const replay = new ReplayPlayer(record, ruleSet);
    while (replay.currentStep < replay.totalSteps) {
      replay.stepForward();
    }
    const replayView = replay.getView(0, true);
    const originalView = projectPlayerView(state, 0, { ruleSet, godMode: true });

    expect(replayView.phase).toBe('round_over');
    expect(replayView.remainingWallCount).toBe(originalView.remainingWallCount);
    expect(replayView.settlement).toEqual(originalView.settlement);

    for (let s = 0; s < 4; s++) {
      expect(replayView.players[s].hand).toEqual(originalView.players[s].hand);
      expect(replayView.players[s].melds).toEqual(originalView.players[s].melds);
      expect(replayView.players[s].discards).toEqual(originalView.players[s].discards);
      expect(replayView.players[s].flowers).toEqual(originalView.players[s].flowers);
      expect(replayView.players[s].score).toBe(originalView.players[s].score);
    }
    replaysVerified += 1;
  }

  const elapsedMs = Date.now() - startMs;
  const winRate = ((wins / params.count) * 100).toFixed(1);
  const drawRate = ((draws / params.count) * 100).toFixed(1);
  const avgBaseFan = winnerCount > 0 ? (totalBaseFan / winnerCount).toFixed(2) : '0.00';
  const avgFinalFan = winnerCount > 0 ? (totalFinalFan / winnerCount).toFixed(2) : '0.00';
  const avgFlowers = (totalFlowers / params.count).toFixed(2);

  console.info(
    `[MCR Stress][${params.label}] games=${params.count} elapsed=${elapsedMs}ms ` +
      `winRate=${winRate}% (${wins}) drawRate=${drawRate}% (${draws}) ` +
      `avgBaseFan=${avgBaseFan} avgTotalFan=${avgFinalFan} avgFlowers=${avgFlowers} ` +
      `chis=${chis} kongs=${kongs} replaysVerified=${replaysVerified}/${params.count}`,
  );

  expect(wins + draws).toBe(params.count);
  expect(replaysVerified).toBe(params.count);

  return {
    label: params.label,
    count: params.count,
    elapsedMs,
    wins,
    draws,
    totalBaseFan,
    totalFinalFan,
    totalFlowers,
    winnerCount,
    chis,
    kongs,
    replaysVerified,
  };
}

describe('MCR 1000-Game 4-Bot Automated Stress Test', () => {
  it(
    'runs 400 mcr_standard (8-fan, 144 tiles) games with zero-sum, conservation, and 100% replay consistency',
    { timeout: 180_000 },
    async () => {
      const stats = await runMcrStressBatch({
        label: 'mcr_standard_144',
        count: 400,
        baseSeed: 100_000,
        configFactory: () => createRuleConfig('mcr_standard'),
      });
      // Sanity check: 4-Bot 8-fan win rate must be healthy (non-trivial wins)
      expect(stats.wins).toBeGreaterThanOrEqual(40);
      expect(stats.totalFlowers).toBeGreaterThan(0);
    },
  );

  it(
    'runs 400 mcr_casual (0-fan, 144 tiles) games with zero-sum, conservation, and 100% replay consistency',
    { timeout: 180_000 },
    async () => {
      const stats = await runMcrStressBatch({
        label: 'mcr_casual_144',
        count: 400,
        baseSeed: 200_000,
        configFactory: () => createRuleConfig('mcr_casual'),
      });
      expect(stats.wins).toBeGreaterThanOrEqual(100);
      expect(stats.totalFlowers).toBeGreaterThan(0);
    },
  );

  it(
    'runs 200 no-flower 136-tile MCR variant games (8-fan & 0-fan + multi-win) with 100% replay consistency',
    { timeout: 120_000 },
    async () => {
      const stats = await runMcrStressBatch({
        label: 'mcr_noflower_136',
        count: 200,
        baseSeed: 300_000,
        configFactory: (idx) =>
          createRuleConfig(idx % 2 === 0 ? 'mcr_standard' : 'mcr_casual', {
            presetId: 'custom',
            includeFlowers: false,
            allowMultiWin: idx % 4 === 0,
          }),
      });
      expect(stats.wins).toBeGreaterThanOrEqual(30);
      expect(stats.totalFlowers).toBe(0);
    },
  );
});
