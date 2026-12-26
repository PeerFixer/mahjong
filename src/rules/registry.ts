import { MahjongError } from '../core';
import type { RuleSetId } from '../core';
import type { RuleSet } from './types';

export class RuleSetRegistry {
  private readonly ruleSets = new Map<RuleSetId, RuleSet>();

  register(ruleSet: RuleSet): void {
    this.ruleSets.set(ruleSet.id, ruleSet);
  }

  get(id: RuleSetId): RuleSet {
    const ruleSet = this.ruleSets.get(id);
    if (!ruleSet) {
      throw new MahjongError('RULESET_NOT_FOUND', `RuleSet '${id}' is not registered`, {
        ruleSetId: id,
      });
    }
    return ruleSet;
  }

  has(id: RuleSetId): boolean {
    return this.ruleSets.has(id);
  }

  list(): readonly RuleSet[] {
    return Array.from(this.ruleSets.values());
  }
}
