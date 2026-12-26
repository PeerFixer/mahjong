export type ProtocolErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'BUILTIN_PRESET_READONLY'
  | 'GOD_MODE_FORBIDDEN'
  | 'NOT_FOUND'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_ALREADY_STARTED'
  | 'ROOM_NOT_WAITING'
  | 'ROOM_NOT_READY'
  | 'SEAT_OCCUPIED'
  | 'SEAT_NOT_BOT'
  | 'SEAT_NOT_OFFLINE'
  | 'PRESET_DISABLED'
  | 'INVALID_RULE_CONFIG'
  | 'INVALID_ACTION'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'INTERNAL_ERROR';

export const PROTOCOL_ERROR_HTTP_STATUS: Readonly<Record<ProtocolErrorCode, number>> = {
  BAD_REQUEST: 400,
  INVALID_RULE_CONFIG: 400,
  INVALID_ACTION: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  BUILTIN_PRESET_READONLY: 403,
  GOD_MODE_FORBIDDEN: 403,
  NOT_FOUND: 404,
  ROOM_NOT_FOUND: 404,
  ROOM_FULL: 409,
  ROOM_ALREADY_STARTED: 409,
  ROOM_NOT_WAITING: 409,
  ROOM_NOT_READY: 409,
  SEAT_OCCUPIED: 409,
  SEAT_NOT_BOT: 409,
  SEAT_NOT_OFFLINE: 409,
  PRESET_DISABLED: 409,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  INTERNAL_ERROR: 500,
};

export interface ApiSuccess<T> {
  readonly ok: true;
  readonly data: T;
}

export interface ApiErrorBody {
  readonly code: ProtocolErrorCode;
  readonly message: string;
  readonly details?: Record<string, unknown>;
}

export interface ApiFailure {
  readonly ok: false;
  readonly error: ApiErrorBody;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;
