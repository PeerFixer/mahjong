import { MahjongError, type Action, type PlayerView } from '../core';
import { createMcrHuEvaluator } from '../algo';
import type { HuEvaluator } from '../algo/types';
import type { AIPlayer } from './types';
import {
  chooseMcrDiscard,
  chooseMcrResponse,
  shouldMcrMeld,
  type McrMeldEvaluation,
} from './mcr-evaluator';

export interface McrAIPlayerOptions {
  readonly id?: string;
  readonly name?: string;
}

export class McrAIPlayer implements AIPlayer {
  readonly id: string;
  readonly name: string;
  private readonly huEvaluator: HuEvaluator;

  constructor(huEvaluator?: HuEvaluator, options?: McrAIPlayerOptions) {
    this.huEvaluator = huEvaluator ?? createMcrHuEvaluator();
    this.id = options?.id ?? 'mcr-ai';
    this.name = options?.name ?? '国标AI';
  }

  /** 国标麻将无下跑玩法，恒返回 0 */
  chooseXiaPao(_view: PlayerView): 0 | 1 | 2 | 3 {
    return 0;
  }

  chooseAction(view: PlayerView): Action {
    const { legalActions } = view;
    if (legalActions.length === 0) {
      throw new MahjongError('INVALID_ACTION', 'No legal actions available for MCR AI player', {
        seat: view.viewerSeat,
        phase: view.phase,
      });
    }

    if (legalActions.length === 1) {
      return legalActions[0];
    }

    // 1. 引擎已按 minFan 过滤合法胡牌，出现 hu 直接胡
    const huAction = legalActions.find((a) => a.type === 'hu');
    if (huAction) {
      return huAction;
    }

    // 2. 响应他人弃牌或抢杠窗口
    if (view.phase === 'awaiting_claim' || view.phase === 'awaiting_rob_kong') {
      const response = chooseMcrResponse(view, this.huEvaluator);
      return this.ensureLegal(response, legalActions);
    }

    // 3. 自己行牌回合（playing_turn）：暗杠/补杠 -> 补花 -> 最优弃牌
    const selfKong = this.chooseSelfTurnKongAction(view, legalActions);
    if (selfKong) {
      return this.ensureLegal(selfKong, legalActions);
    }

    const flowerAction = legalActions.find((a) => a.type === 'replace_flower');
    if (flowerAction) {
      return flowerAction;
    }

    const discardActions = legalActions.filter(
      (a): a is Extract<Action, { type: 'discard' }> => a.type === 'discard',
    );
    if (discardActions.length > 0) {
      const bestDiscard = chooseMcrDiscard(view, this.huEvaluator, discardActions);
      if (bestDiscard) {
        return this.ensureLegal(bestDiscard, legalActions);
      }
      return discardActions[0];
    }

    return legalActions[0];
  }

  private chooseSelfTurnKongAction(
    view: PlayerView,
    legalActions: readonly Action[],
  ): Action | null {
    const kongActions = legalActions.filter(
      (a) => a.type === 'concealed_kong' || a.type === 'added_kong',
    );
    if (kongActions.length === 0) {
      return null;
    }

    let bestEval: McrMeldEvaluation | null = null;
    for (const action of kongActions) {
      const evaluation = shouldMcrMeld(view, action, this.huEvaluator);
      if (!evaluation.accept) {
        continue;
      }
      if (!bestEval || evaluation.score > bestEval.score) {
        bestEval = evaluation;
      }
    }

    return bestEval ? bestEval.action : null;
  }

  private ensureLegal(chosen: Action, legalActions: readonly Action[]): Action {
    if (legalActions.includes(chosen)) {
      return chosen;
    }
    return legalActions[0];
  }
}
