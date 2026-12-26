import { describe, expect, it } from 'vitest';
import { MahjongError } from '../../src/core';
import { HenanRuleSet, McrRuleSetStub, RuleSetRegistry } from '../../src/rules';
import { createMockHuEvaluator } from './helpers';

describe('RuleSetRegistry', () => {
  it('registers, checks, lists, and retrieves rulesets by id', () => {
    const registry = new RuleSetRegistry();
    const huEvaluator = createMockHuEvaluator();
    const henan = new HenanRuleSet(huEvaluator);
    const mcr = new McrRuleSetStub(huEvaluator);

    expect(registry.has('henan')).toBe(false);
    expect(registry.list()).toEqual([]);

    registry.register(henan);
    expect(registry.has('henan')).toBe(true);
    expect(registry.get('henan')).toBe(henan);
    expect(registry.has('mcr')).toBe(false);

    registry.register(mcr);
    expect(registry.has('mcr')).toBe(true);
    expect(registry.get('mcr')).toBe(mcr);
    expect(registry.list()).toHaveLength(2);
    expect(registry.list()).toEqual([henan, mcr]);
  });

  it('throws MahjongError RULESET_NOT_FOUND when getting an unregistered id', () => {
    const registry = new RuleSetRegistry();

    expect(() => registry.get('henan')).toThrowError(MahjongError);
    try {
      registry.get('henan');
    } catch (err) {
      expect(err).toBeInstanceOf(MahjongError);
      expect((err as MahjongError).code).toBe('RULESET_NOT_FOUND');
    }
  });
});
