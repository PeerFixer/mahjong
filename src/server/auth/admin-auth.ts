import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import type { AdminAuthStatusResponse, AdminLoginResponse } from '../../protocol';
import type { AdminAuth, AdminAuthOptions, CreateAdminAuthFn } from '../types';

const DEFAULT_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function safePasswordEquals(input: string, expected: string): boolean {
  const inputDigest = createHash('sha256').update(input, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(inputDigest, expectedDigest);
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) {
    return null;
  }
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export const createAdminAuth: CreateAdminAuthFn = (options?: AdminAuthOptions): AdminAuth => {
  const rawPassword =
    options !== undefined && 'password' in options ? options.password : process.env.ADMIN_PASSWORD;
  const configuredPassword =
    typeof rawPassword === 'string' && rawPassword.length > 0 ? rawPassword : null;
  const tokenTtlMs =
    typeof options?.tokenTtlMs === 'number' && options.tokenTtlMs > 0
      ? options.tokenTtlMs
      : DEFAULT_TOKEN_TTL_MS;

  const sessions = new Map<string, number>();

  function isAuthRequired(): boolean {
    return configuredPassword !== null;
  }

  function isValidToken(token: string | undefined | null): boolean {
    if (!token) {
      return false;
    }
    const expiresAt = sessions.get(token);
    if (expiresAt === undefined) {
      return false;
    }
    if (Date.now() >= expiresAt) {
      sessions.delete(token);
      return false;
    }
    return true;
  }

  function getStatus(token?: string | null): AdminAuthStatusResponse {
    if (!isAuthRequired()) {
      return {
        authRequired: false,
        authenticated: true,
      };
    }
    return {
      authRequired: true,
      authenticated: isValidToken(token),
    };
  }

  function login(password: string): AdminLoginResponse | null {
    if (configuredPassword !== null && !safePasswordEquals(password, configuredPassword)) {
      return null;
    }
    const token = randomBytes(32).toString('hex');
    const expiresAtMs = Date.now() + tokenTtlMs;
    sessions.set(token, expiresAtMs);
    return {
      token,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  function logout(token: string | undefined | null): void {
    if (token) {
      sessions.delete(token);
    }
  }

  function requireAuthMiddleware(): RequestHandler {
    return (req, res, next) => {
      if (!isAuthRequired()) {
        next();
        return;
      }
      const token = extractBearerToken(req);
      if (isValidToken(token)) {
        next();
        return;
      }
      res.status(401).json({
        ok: false,
        error: {
          code: 'UNAUTHORIZED',
          message: '未授权或管理员登录凭证已过期',
        },
      });
    };
  }

  return {
    isAuthRequired,
    isValidToken,
    getStatus,
    login,
    logout,
    requireAuthMiddleware,
  };
};
