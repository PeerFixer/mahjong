import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createRuleConfig,
  MahjongError,
  tileIdToKind,
  type Action,
  type PlayerView,
} from '../../src/core';
import { createHuEvaluator } from '../../src/algo';
import { BasicAIPlayer } from '../../src/ai';
import { createLocalGameSession, type GameSessionSnapshot } from '../../src/session';

function pickHumanAction(view: PlayerView, helperAi: BasicAIPlayer): Action {
  if (view.phase === 'xiapao') {
    const pao = helperAi.chooseXiaPao(view);
    return { type: 'select_xiapao', seat: view.viewerSeat, pao };
  }
  return helperAi.chooseAction(view);
}

function playSingleRoundToEnd(
  session: ReturnType<typeof createLocalGameSession>,
  helperAi: BasicAIPlayer,
): GameSessionSnapshot {
  let guard = 0;
  let snap = session.getSnapshot();
  while (snap.view && snap.view.phase !== 'round_over') {
    guard += 1;
    if (guard > 400) {
      throw new Error('Round exceeded action safety bound');
    }
    expect(snap.view.legalActions.length).toBeGreaterThan(0);
    const action = pickHumanAction(snap.view, helperAi);
    session.submitHumanAction(action);
    snap = session.getSnapshot();
  }
  return snap;
}

describe('LocalGameSession end-to-end integration', () => {
  const sessionsToDispose: Array<ReturnType<typeof createLocalGameSession>> = [];

  afterEach(() => {
    while (sessionsToDispose.length > 0) {
      sessionsToDispose.pop()!.dispose();
    }
    vi.useRealTimers();
  });

  it('runs a full henan_hun round with xiapao privacy, godMode toggle, and replay verification', () => {
    const session = createLocalGameSession({ aiDelayMs: 0 });
    sessionsToDispose.push(session);
    const helperAi = new BasicAIPlayer(createHuEvaluator(), { seed: 101 });

    const snapshots: GameSessionSnapshot[] = [];
    const unsubscribe = session.subscribe((s) => snapshots.push(s));

    const config = createRuleConfig('henan_hun');
    session.startNewMatch(config, { seed: 2026, humanSeat: 0 });

    const initial = session.getSnapshot();
    expect(initial.view).not.toBeNull();
    expect(initial.view!.phase).toBe('xiapao');
    expect(initial.isAiThinking).toBe(false);
    // AI xiapao choices must NOT be leaked before human selects xiapao
    expect(initial.view!.players.map((p) => p.xiapao)).toEqual([null, null, null, null]);
    expect(initial.view!.players[1].hand).toBeNull();

    // Toggle godMode before/during play
    session.setGodMode(true);
    expect(session.getSnapshot().view!.godMode).toBe(true);
    session.setGodMode(false);
    expect(session.getSnapshot().view!.godMode).toBe(false);

    // Human selects xiapao -> AIs choose xiapao, reveal, deal tiles & hun indicator
    session.submitHumanAction({ type: 'select_xiapao', seat: 0, pao: 2 });
    const afterXiaPao = session.getSnapshot();
    expect(afterXiaPao.view!.phase).not.toBe('xiapao');
    expect(afterXiaPao.view!.players.map((p) => p.xiapao)).toEqual([2, expect.any(Number), expect.any(Number), expect.any(Number)]);
    expect(afterXiaPao.view!.hunIndicator).not.toBeNull();
    expect(afterXiaPao.view!.hunKind).not.toBeNull();

    // Verify godMode reveals opponent hands when turned on
    session.setGodMode(true);
    const godView = session.getSnapshot().view!;
    expect(godView.players[1].hand).not.toBeNull();
    expect(godView.players[1].hand!.length).toBeGreaterThanOrEqual(1);
    session.setGodMode(false);
    expect(session.getSnapshot().view!.players[1].hand).toBeNull();

    // Finish the round
    const endSnap = playSingleRoundToEnd(session, helperAi);
    expect(endSnap.view!.phase).toBe('round_over');
    expect(endSnap.isAiThinking).toBe(false);
    expect(endSnap.matchSummary.roundsPlayed).toBe(1);
    expect(endSnap.matchSummary.totalRounds).toBe(8);
    expect(endSnap.matchSummary.isMatchComplete).toBe(false);

    const settlement = endSnap.view!.settlement!;
    const sumDeltas = settlement.netDeltas.reduce((a, b) => a + b, 0);
    expect(sumDeltas).toBe(0);
    expect(endSnap.matchSummary.scores).toEqual(settlement.cumulativeScores);

    // Replay verification
    expect(endSnap.latestReplay).not.toBeNull();
    const replay = endSnap.latestReplay!;
    const controller = session.createReplayController(replay);
    expect(controller.totalSteps).toBe(replay.events.length);

    expect(controller.currentStep).toBe(0);
    controller.jumpToStep(controller.totalSteps);
    const replayEndView = controller.getView(0, true);
    const liveEndView = (() => {
      session.setGodMode(true);
      return session.getSnapshot().view!;
    })();

    expect(replayEndView.phase).toBe('round_over');
    expect(replayEndView.settlement).toEqual(liveEndView.settlement);
    expect(replayEndView.remainingWallCount).toBe(liveEndView.remainingWallCount);
    for (let s = 0; s < 4; s++) {
      expect(replayEndView.players[s].hand).toEqual(liveEndView.players[s].hand);
      expect(replayEndView.players[s].discards).toEqual(liveEndView.players[s].discards);
      expect(replayEndView.players[s].score).toBe(liveEndView.players[s].score);
    }

    // Step backward & jumpToKeyFrame
    const prevStep = controller.stepBackward();
    expect(prevStep).toBe(controller.totalSteps - 1);
    if (controller.keyFrames.length > 0) {
      const kfStep = controller.jumpToKeyFrame(0);
      expect(kfStep).toBe(controller.keyFrames[0].eventIndex + 1);
    }

    unsubscribe();
    expect(snapshots.length).toBeGreaterThan(2);
  });

  it('completes a fixed 4-round match and forbids startNextRound once complete', () => {
    const session = createLocalGameSession({ aiDelayMs: 0 });
    sessionsToDispose.push(session);
    const helperAi = new BasicAIPlayer(createHuEvaluator(), { seed: 303 });

    const config = createRuleConfig('henan_plain', {
      totalRounds: 4,
      matchMode: 'fixed',
      enableXiaPao: false,
    });

    session.startNewMatch(config, { seed: 9001, humanSeat: 2 });

    for (let r = 1; r <= 4; r++) {
      const snap = playSingleRoundToEnd(session, helperAi);
      expect(snap.view!.roundIndex).toBe(r);
      expect(snap.matchSummary.roundsPlayed).toBe(r);
      expect(snap.matchSummary.totalRounds).toBe(4);
      expect(snap.matchSummary.scores.reduce((a, b) => a + b, 0)).toBe(0);

      if (r < 4) {
        expect(snap.matchSummary.isMatchComplete).toBe(false);
        session.startNextRound();
      } else {
        expect(snap.matchSummary.isMatchComplete).toBe(true);
      }
    }

    expect(() => session.startNextRound()).toThrowError(MahjongError);
  });

  it('supports free mode (henan_nowind) and resetMatch cleanly', () => {
    const session = createLocalGameSession({ aiDelayMs: 0 });
    sessionsToDispose.push(session);
    const helperAi = new BasicAIPlayer(createHuEvaluator(), { seed: 404 });

    const config = createRuleConfig('henan_nowind'); // matchMode: 'free', includeHonors: false
    session.startNewMatch(config, { seed: 777, humanSeat: 0 });

    const s1 = playSingleRoundToEnd(session, helperAi);
    expect(s1.matchSummary.totalRounds).toBeNull();
    expect(s1.matchSummary.isMatchComplete).toBe(false);
    expect(s1.view!.players.every((p) => (p.hand ?? []).every((t) => tileIdToKind(t) <= 26))).toBe(true);

    session.startNextRound();
    const s2 = playSingleRoundToEnd(session, helperAi);
    expect(s2.matchSummary.roundsPlayed).toBe(2);
    expect(s2.matchSummary.isMatchComplete).toBe(false);

    session.resetMatch();
    const resetSnap = session.getSnapshot();
    expect(resetSnap.view).toBeNull();
    expect(resetSnap.latestReplay).toBeNull();
    expect(resetSnap.matchSummary.roundsPlayed).toBe(0);
    expect(resetSnap.matchSummary.scores).toEqual([0, 0, 0, 0]);
  });

  it('drives async AI turns with setTimeout, sets isAiThinking, and cancels cleanly on dispose', () => {
    vi.useFakeTimers();

    const session = createLocalGameSession({ aiDelayMs: [500, 700] });
    sessionsToDispose.push(session);

    const eventsSeen: Array<{ turnSeat: number | undefined; phase: string | undefined; isAiThinking: boolean }> = [];
    session.subscribe((snap) => {
      eventsSeen.push({
        turnSeat: snap.view?.turnSeat,
        phase: snap.view?.phase,
        isAiThinking: snap.isAiThinking,
      });
    });

    // Human is seat 1, dealer is seat 0 (AI), xiapao disabled -> seat 0 AI acts on timer!
    const config = createRuleConfig('henan_nowind', { enableXiaPao: false });
    session.startNewMatch(config, { seed: 555, humanSeat: 1 });

    const s0 = session.getSnapshot();
    expect(s0.view!.phase).toBe('playing_turn');
    expect(s0.view!.turnSeat).toBe(0);
    expect(s0.isAiThinking).toBe(true);

    // Advance timers so seat 0 AI discards; either human (seat 1) gets a turn/claim or match finishes
    vi.advanceTimersByTime(1000);
    const s1 = session.getSnapshot();
    expect(s1.view!.players[0].discards.length).toBeGreaterThanOrEqual(1);
    expect(s1.isAiThinking).toBe(false);

    // Now human is seat 1 and must act; dispose cancels any future timers safely
    session.dispose();
    const countBeforeTimer = eventsSeen.length;
    vi.advanceTimersByTime(5000);
    expect(eventsSeen.length).toBe(countBeforeTimer);
  });
});
