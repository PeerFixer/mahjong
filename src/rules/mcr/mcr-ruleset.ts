import { createMcrHuEvaluator, decomposeMcrHand } from '../../algo';
import type { HuEvaluator } from '../../algo/types';
import {
  FULL_TILE_COUNT,
  STANDARD_TILE_COUNT,
  getTileInfo,
  isValidTileId,
} from '../../core';
import type { GameState, RuleConfig, SeatIndex, TileId, TileKind } from '../../core';
import type { DealerRotationPolicy, RuleSet, ScoreCalculator } from '../types';
import { McrDealerRotationPolicy } from './mcr-rotation';
import { McrScoreCalculator } from './mcr-scoring';
import type { DecomposeHandFn } from './types';

export interface McrRuleSetOptions {
  readonly huEvaluator?: HuEvaluator;
  readonly decomposeHand?: DecomposeHandFn;
}

function isHuEvaluator(value: unknown): value is HuEvaluator {
  return (
    typeof value === 'object' &&
    value !== null &&
    'evaluateWin' in value &&
    typeof (value as HuEvaluator).evaluateWin === 'function'
  );
}

/**
 * 国标麻将（MCR，国家体育总局 1998 版）正式规则集插件：
 * - 支持 144 张带花 / 136 张无花牌池
 * - 禁止打出花牌、禁止花牌参与副露
 * - 内置完整 81 番算番器、8+F 零和计分器与严格轮庄进圈策略
 * - 支持依赖注入外部 HuEvaluator 与 decomposeHand（默认绑定 src/algo 正式实现）
 */
export class McrRuleSet implements RuleSet {
  readonly id = 'mcr' as const;
  readonly name = '国标麻将（MCR 1998）';
  readonly huEvaluator: HuEvaluator;
  readonly scoreCalculator: ScoreCalculator;
  readonly dealerRotationPolicy: DealerRotationPolicy;

  constructor(optionsOrEvaluator?: McrRuleSetOptions | HuEvaluator) {
    const options: McrRuleSetOptions = isHuEvaluator(optionsOrEvaluator)
      ? { huEvaluator: optionsOrEvaluator }
      : (optionsOrEvaluator ?? {});

    this.huEvaluator = options.huEvaluator ?? createMcrHuEvaluator();
    const decomposeHand = options.decomposeHand ?? decomposeMcrHand;

    this.dealerRotationPolicy = new McrDealerRotationPolicy();
    this.scoreCalculator = new McrScoreCalculator(this.dealerRotationPolicy, {
      huEvaluator: this.huEvaluator,
      decomposeHand,
    });
  }

  createTilePool(config: RuleConfig): readonly TileId[] {
    const count = config.includeFlowers ? FULL_TILE_COUNT : STANDARD_TILE_COUNT;
    const pool: TileId[] = new Array<TileId>(count);
    for (let i = 0; i < count; i++) {
      pool[i] = i;
    }
    return pool;
  }

  resolveHunKind(_indicatorTile: TileId | null, _config: RuleConfig): TileKind | null {
    return null;
  }

  canDiscardTile(_state: GameState, _seat: SeatIndex, tile: TileId): boolean {
    if (!isValidTileId(tile)) return false;
    return !getTileInfo(tile).isFlower;
  }

  canMeldWithTiles(_state: GameState, _seat: SeatIndex, tiles: readonly TileId[]): boolean {
    if (tiles.length === 0) return false;
    return tiles.every((tile) => isValidTileId(tile) && !getTileInfo(tile).isFlower);
  }
}
