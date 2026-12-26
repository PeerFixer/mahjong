import type { Action, PlayerView } from '../core';

export interface AIPlayer {
  readonly id: string;
  readonly name: string;

  /** 下跑阶段选择 0..maxXiaPao */
  chooseXiaPao(view: PlayerView): 0 | 1 | 2 | 3;

  /**
   * 行牌与响应阶段决策：
   * 返回值必须严格属于 view.legalActions 中的某一项。
   */
  chooseAction(view: PlayerView): Action;
}
