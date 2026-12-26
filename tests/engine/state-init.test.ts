import { describe, expect, it } from 'vitest';
import {
  createRuleConfig,
  getNextTileKind,
  MahjongError,
  tileIdToKind,
  type RuleConfig,
} from '../../src/core';
import { applyAction, getLegalActions, initRound } from '../../src/engine';
import { createMockRuleSet } from './mock-ruleset';

describe('state-init: initRound', () => {
  it('initializes with enableXiaPao=true in xiapao phase and reveals hun after all 4 select', () => {
    const { ruleSet } = createMockRuleSet();
    const config = createRuleConfig('henan_hun'); // enableXiaPao: true, enableHun: true, 136 tiles

    const res = initRound(
      {
        roundIndex: 1,
        seed: 42,
        config,
        dealerSeat: 2,
        prevalentWind: 'south',
        initialScores: [10, -5, 20, -25],
      },
      ruleSet,
    );

    expect(res.initialWall).toHaveLength(136);
    expect(res.state.phase).toBe('xiapao');
    expect(res.state.dealerSeat).toBe(2);
    expect(res.state.prevalentWind).toBe('south');
    expect(res.state.seatWinds).toEqual(['west', 'north', 'east', 'south']);
    expect(res.state.players.map((p) => p.score)).toEqual([10, -5, 20, -25]);
    expect(res.state.players.map((p) => p.xiapao)).toEqual([null, null, null, null]);
    expect(res.state.wall).toHaveLength(136);
    expect(res.events).toHaveLength(1);
    expect(res.events[0].type).toBe('round_started');

    // Legal actions during xiapao
    const seat0Actions = getLegalActions(res.state, 0, ruleSet);
    expect(seat0Actions).toHaveLength(4);
    expect(seat0Actions.map((a) => (a.type === 'select_xiapao' ? a.pao : -1))).toEqual([0, 1, 2, 3]);

    // First 3 players select xiapao
    let state = res.state;
    state = applyAction(state, { type: 'select_xiapao', seat: 0, pao: 1 }, ruleSet).state;
    expect(getLegalActions(state, 0, ruleSet)).toEqual([]);
    state = applyAction(state, { type: 'select_xiapao', seat: 1, pao: 2 }, ruleSet).state;
    state = applyAction(state, { type: 'select_xiapao', seat: 2, pao: 3 }, ruleSet).state;
    expect(state.phase).toBe('xiapao');

    // 4th player selects -> xiapao_revealed + tiles_dealt + hun_revealed
    const finalStep = applyAction(state, { type: 'select_xiapao', seat: 3, pao: 0 }, ruleSet);
    expect(finalStep.events.map((e) => e.type)).toEqual([
      'xiapao_selected',
      'xiapao_revealed',
      'tiles_dealt',
      'hun_revealed',
    ]);
    state = finalStep.state;
    expect(state.phase).toBe('playing_turn');
    expect(state.turnSeat).toBe(2);
    expect(state.turnContext.isFirstTurnForDealer).toBe(true);
    expect(state.players.map((p) => p.xiapao)).toEqual([1, 2, 3, 0]);
    expect(state.players[2].hand).toHaveLength(14);
    expect(state.players[0].hand).toHaveLength(13);
    expect(state.players[1].hand).toHaveLength(13);
    expect(state.players[3].hand).toHaveLength(13);
    // 136 - 53 dealt - 1 hun indicator = 82
    expect(state.wall).toHaveLength(82);
    expect(state.hunIndicator).toBe(res.initialWall[135]);
    expect(state.hunKind).toBe(getNextTileKind(tileIdToKind(res.initialWall[135])));
  });

  it('deals immediately when enableXiaPao=false and supports 108-tile pool without hun', () => {
    const { ruleSet } = createMockRuleSet();
    const config = createRuleConfig('henan_nowind'); // 108 tiles, enableXiaPao: false, enableHun: false

    const res = initRound({ roundIndex: 1, seed: 99, config }, ruleSet);

    expect(res.initialWall).toHaveLength(108);
    expect(res.state.phase).toBe('playing_turn');
    expect(res.state.turnSeat).toBe(0);
    expect(res.state.players.map((p) => p.xiapao)).toEqual([0, 0, 0, 0]);
    expect(res.state.players[0].hand).toHaveLength(14);
    expect(res.state.players[1].hand).toHaveLength(13);
    // 108 - 53 = 55
    expect(res.state.wall).toHaveLength(55);
    expect(res.state.hunIndicator).toBeNull();
    expect(res.state.hunKind).toBeNull();
    expect(res.events.map((e) => e.type)).toEqual(['round_started', 'tiles_dealt']);
    expect(res.state.turnContext.isFirstTurnForDealer).toBe(true);
  });

  it('produces identical walls for identical seeds and different walls for different seeds', () => {
    const { ruleSet } = createMockRuleSet();
    const config = createRuleConfig('henan_hun');

    const r1 = initRound({ roundIndex: 1, seed: 123456, config }, ruleSet);
    const r2 = initRound({ roundIndex: 1, seed: 123456, config }, ruleSet);
    const r3 = initRound({ roundIndex: 1, seed: 654321, config }, ruleSet);

    expect(r1.initialWall).toEqual(r2.initialWall);
    expect(r1.initialWall).not.toEqual(r3.initialWall);
  });

  it('validates RuleConfig and rejects invalid config', () => {
    const { ruleSet } = createMockRuleSet();
    const badConfig = {
      ...createRuleConfig('henan_hun'),
      baseScore: 0,
    } as unknown as RuleConfig;

    expect(() => initRound({ roundIndex: 1, seed: 1, config: badConfig }, ruleSet)).toThrowError(
      MahjongError,
    );
  });
});
