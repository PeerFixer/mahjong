export type MahjongErrorCode =
  | 'INVALID_TILE_ID'
  | 'INVALID_TILE_KIND'
  | 'INVALID_HUN_INDICATOR'
  | 'INVALID_CONFIG'
  | 'INVALID_ACTION'
  | 'INVALID_PHASE'
  | 'ILLEGAL_DISCARD_HUN'
  | 'ILLEGAL_MELD_WITH_HUN'
  | 'EMPTY_WALL_KONG_FORBIDDEN'
  | 'PASS_RESTRICTED'
  | 'RULESET_NOT_FOUND'
  | 'REPLAY_OUT_OF_RANGE'
  | 'INTERNAL_INVARIANT_VIOLATION';

export class MahjongError extends Error {
  readonly code: MahjongErrorCode;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(
    code: MahjongErrorCode,
    message: string,
    details?: Readonly<Record<string, unknown>>,
  ) {
    super(message);
    this.name = 'MahjongError';
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
