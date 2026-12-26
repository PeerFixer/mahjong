import {
  NO_WIND_TILE_COUNT,
  STANDARD_TILE_COUNT,
  getNextTileKind,
  isValidTileId,
  tileIdToKind,
} from '../../core';
import type { GameState, RuleConfig, SeatIndex, TileId, TileKind } from '../../core';
import type { HuEvaluator } from '../../algo/types';
import type { DealerRotationPolicy, RuleSet, ScoreCalculator } from '../types';
import { HenanDealerRotationPolicy } from './henan-rotation';
import { HenanScoreCalculator } from './henan-scoring';

export class HenanRuleSet implements RuleSet {
  readonly id = 'henan' as const;
  readonly name = '河南麻将';
  readonly huEvaluator: HuEvaluator;
  readonly scoreCalculator: ScoreCalculator;
  readonly dealerRotationPolicy: DealerRotationPolicy;

  constructor(huEvaluator: HuEvaluator) {
    this.huEvaluator = huEvaluator;
    this.dealerRotationPolicy = new HenanDealerRotationPolicy();
    this.scoreCalculator = new HenanScoreCalculator(this.dealerRotationPolicy);
  }

  createTilePool(config: RuleConfig): readonly TileId[] {
    const count = config.includeHonors ? STANDARD_TILE_COUNT : NO_WIND_TILE_COUNT;
    const pool: TileId[] = new Array<TileId>(count);
    for (let i = 0; i < count; i++) {
      pool[i] = i;
    }
    return pool;
  }

  resolveHunKind(indicatorTile: TileId | null, config: RuleConfig): TileKind | null {
    if (!config.enableHun || indicatorTile === null) {
      return null;
    }
    return getNextTileKind(tileIdToKind(indicatorTile));
  }

  canDiscardTile(state: GameState, seat: SeatIndex, tile: TileId): boolean {
    if (!isValidTileId(tile)) {
      return false;
    }
    if (!state.players[seat].hand.includes(tile)) {
      return false;
    }
    if (
      state.config.enableHun &&
      !state.config.allowDiscardHun &&
      state.hunKind !== null &&
      tileIdToKind(tile) === state.hunKind
    ) {
      return false;
    }
    return true;
  }

  canMeldWithTiles(state: GameState, _seat: SeatIndex, tiles: readonly TileId[]): boolean {
    if (tiles.length === 0) {
      return false;
    }
    for (const tile of tiles) {
      if (!isValidTileId(tile)) {
        return false;
      }
    }
    if (state.config.enableHun && !state.config.allowMeldWithHun && state.hunKind !== null) {
      for (const tile of tiles) {
        if (tileIdToKind(tile) === state.hunKind) {
          return false;
        }
      }
    }
    return true;
  }
}
