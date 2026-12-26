import { PROTOCOL_ERROR_HTTP_STATUS, type ProtocolErrorCode } from '../../protocol';

export class ServerProtocolError extends Error {
  readonly code: ProtocolErrorCode;
  readonly httpStatus: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ProtocolErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ServerProtocolError';
    this.code = code;
    this.httpStatus = PROTOCOL_ERROR_HTTP_STATUS[code];
    this.details = details;
  }
}

export function isServerProtocolError(err: unknown): err is ServerProtocolError {
  return err instanceof ServerProtocolError;
}
