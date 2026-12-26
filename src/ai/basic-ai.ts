import {
  MahjongError,
  createSeededRng,
  type Action,
  type PlayerView,
  type SeededRng,
} from '../core';
import type { HuEvaluator } from '../algo/types';
import type { AIPlayer } from './types';
import {
  evaluateDiscardCandidates,
  evaluateMeldDecision,
  type MeldDecisionEvaluation,
} from './evaluator';

export interface BasicAIPlayerOptions {
  readonly id?: string;
  readonly name?: string;
  readonly seed?: number;
}

const BALANCED_XIAPAO_WEIGHTS: readonly (0 | 1 | 2 | 3)[] = [0, 1, 1, 2, 2, 3];

export class BasicAIPlayer implements AIPlayer {
  readonly id: string;
  readonly name: string;
  private readonly huEvaluator: HuEvaluator;
  private readonly rng: SeededRng | null;

  constructor(huEvaluator: HuEvaluator, options?: BasicAIPlayerOptions) {
    this.huEvaluator = huEvaluator;
    this.id = options?.id ?? 'basic-ai';
    this.name = options?.name ?? '基础AI';
    this.rng = options?.seed !== undefined ? createSeededRng(options.seed) : null;
  }

  chooseXiaPao(view: PlayerView): 0 | 1 | 2 | 3 {
    if (!view.config.enableXiaPao || view.config.maxXiaPao <= 0) {
      return 0;
    }

    const maxPao = Math.min(3, Math.floor(view.config.maxXiaPao));
    if (maxPao <= 0) {
      return 0;
    }

    const pool = BALANCED_XIAPAO_WEIGHTS.filter((p) => p <= maxPao);
    const idx = this.rng
      ? this.rng.nextInt(pool.length)
      : Math.floor(Math.random() * pool.length);

    return pool[idx];
  }

  chooseAction(view: PlayerView): Action {
    const { legalActions } = view;
    if (legalActions.length === 0) {
      throw new MahjongError('INVALID_ACTION', 'No legal actions available for AI player', {
        seat: view.viewerSeat,
        phase: view.phase,
      });
    }

    if (legalActions.length === 1) {
      return legalActions[0];
    }

    // 1. 能胡必胡
    const huAction = legalActions.find((a) => a.type === 'hu');
    if (huAction) {
      return huAction;
    }

    // 2. 响应他人出牌 / 抢杠窗口：评估碰、点杠、吃，否则过
    if (view.phase === 'awaiting_claim' || view.phase === 'awaiting_rob_kong') {
      const claimAction = this.chooseClaimAction(view, legalActions);
      if (claimAction) {
        return claimAction;
      }

      const passAction = legalActions.find((a) => a.type === 'pass');
      if (passAction) {
        return passAction;
      }
      return legalActions[0];
    }

    // 3. 自己行牌回合（playing_turn）：优先考虑有益的暗杠 / 补杠，其次补花，再选最优弃牌
    const kongAction = this.chooseSelfTurnKongAction(view, legalActions);
    if (kongAction) {
      return kongAction;
    }

    const flowerAction = legalActions.find((a) => a.type === 'replace_flower');
    if (flowerAction) {
      return flowerAction;
    }

    const discardActions = legalActions.filter(
      (a): a is Extract<Action, { type: 'discard' }> => a.type === 'discard',
    );
    if (discardActions.length > 0) {
      const ranked = evaluateDiscardCandidates(view, this.huEvaluator, discardActions);
      if (ranked.length > 0) {
        return ranked[0].action;
      }
      return discardActions[0];
    }

    return legalActions[0];
  }

  private chooseClaimAction(view: PlayerView, legalActions: readonly Action[]): Action | null {
    const exposedKongActions = legalActions.filter((a) => a.type === 'exposed_kong');
    for (const action of exposedKongActions) {
      const decision = evaluateMeldDecision(view, action, this.huEvaluator);
      if (decision.accept) {
        return action;
      }
    }

    const pengActions = legalActions.filter((a) => a.type === 'peng');
    const bestPeng = this.pickBestAcceptedMeld(view, pengActions);
    if (bestPeng) {
      return bestPeng;
    }

    const chiActions = legalActions.filter((a) => a.type === 'chi');
    const bestChi = this.pickBestAcceptedMeld(view, chiActions);
    if (bestChi) {
      return bestChi;
    }

    return null;
  }

  private chooseSelfTurnKongAction(
    view: PlayerView,
    legalActions: readonly Action[],
  ): Action | null {
    const kongActions = legalActions.filter(
      (a) => a.type === 'concealed_kong' || a.type === 'added_kong',
    );
    return this.pickBestAcceptedMeld(view, kongActions);
  }

  private pickBestAcceptedMeld(
    view: PlayerView,
    candidates: readonly Action[],
  ): Action | null {
    if (candidates.length === 0) {
      return null;
    }

    let bestEval: MeldDecisionEvaluation | null = null;
    for (const action of candidates) {
      const evaluation = evaluateMeldDecision(view, action, this.huEvaluator);
      if (!evaluation.accept) {
        continue;
      }

      if (!bestEval || this.isBetterMeldEval(evaluation, bestEval)) {
        bestEval = evaluation;
      }
    }

    return bestEval ? bestEval.action : null;
  }

  private isBetterMeldEval(a: MeldDecisionEvaluation, b: MeldDecisionEvaluation): boolean {
    if (a.shantenAfter !== b.shantenAfter) {
      return a.shantenAfter < b.shantenAfter;
    }
    if (a.ukeireAfter !== b.ukeireAfter) {
      return a.ukeireAfter > b.ukeireAfter;
    }
    // 暗杠优于补杠（不会被抢杠且保密）
    if (a.action.type === 'concealed_kong' && b.action.type !== 'concealed_kong') {
      return true;
    }
    return false;
  }
}
