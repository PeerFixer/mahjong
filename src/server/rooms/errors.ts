import type { ApiErrorBody, ProtocolErrorCode } from '../../protocol';

export class RoomProtocolError extends Error {
  readonly code: ProtocolErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ProtocolErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RoomProtocolError';
    this.code = code;
    this.details = details;
  }

  toErrorBody(): ApiErrorBody {
    return this.details
      ? { code: this.code, message: this.message, details: this.details }
      : { code: this.code, message: this.message };
  }
}
