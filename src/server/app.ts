import fs from 'node:fs';
import path from 'node:path';
import express, { type ErrorRequestHandler, type Express } from 'express';
import multer from 'multer';
import { PROTOCOL_ERROR_HTTP_STATUS } from '../protocol';
import { createAdminRouter } from './routes/admin-routes';
import { createPublicRouter } from './routes/public-routes';
import { isServerProtocolError } from './storage/store-error';
import type { CreateAppFn, CreateAppOptions } from './types';

export const createApp: CreateAppFn = (options: CreateAppOptions): Express => {
  const app = express();

  app.use(express.json({ limit: '1mb' }));

  // 1. Mount /api public & admin routes
  const apiRouter = express.Router();
  apiRouter.use(
    createPublicRouter({
      presetStore: options.presetStore,
      bgmStore: options.bgmStore,
    }),
  );
  apiRouter.use(
    '/admin',
    createAdminRouter({
      presetStore: options.presetStore,
      bgmStore: options.bgmStore,
      adminAuth: options.adminAuth,
      bgmUploadTempDir: options.bgmUploadTempDir,
      maxBgmFileSizeBytes: options.maxBgmFileSizeBytes,
    }),
  );

  app.use('/api', apiRouter);

  // 2. Unmatched /api/* returns JSON 404
  app.use('/api', (_req, res) => {
    res.status(PROTOCOL_ERROR_HTTP_STATUS.NOT_FOUND).json({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: 'API endpoint not found',
      },
    });
  });

  // 3. Production static assets & Express 5 SPA fallback
  if (options.distDir && fs.existsSync(options.distDir)) {
    const resolvedDistDir = path.resolve(options.distDir);
    app.use(express.static(resolvedDistDir));

    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(resolvedDistDir, 'index.html'));
    });
  }

  // 4. Unified JSON error handler
  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (isServerProtocolError(err)) {
      res.status(err.httpStatus).json({
        ok: false,
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
      });
      return;
    }

    if (err instanceof multer.MulterError) {
      const code = err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'BAD_REQUEST';
      res.status(PROTOCOL_ERROR_HTTP_STATUS[code]).json({
        ok: false,
        error: {
          code,
          message: err.message,
        },
      });
      return;
    }

    if (
      err instanceof SyntaxError &&
      'status' in err &&
      (err as { status?: unknown }).status === 400
    ) {
      res.status(PROTOCOL_ERROR_HTTP_STATUS.BAD_REQUEST).json({
        ok: false,
        error: {
          code: 'BAD_REQUEST',
          message: '无效的 JSON 请求体',
        },
      });
      return;
    }

    res.status(PROTOCOL_ERROR_HTTP_STATUS.INTERNAL_ERROR).json({
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Internal server error',
      },
    });
  };

  app.use(errorHandler);

  return app;
};
