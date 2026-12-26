import type { Express, RequestHandler } from 'express';
import type { Server as HttpServer } from 'node:http';
import type { WebSocketServer } from 'ws';
import type {
  AdminAuthStatusResponse,
  AdminLoginResponse,
  BgmAudioFormat,
  BgmTrackMeta,
  CreatePresetRequest,
  DeleteBgmTrackResponse,
  DeletePresetResponse,
  DuplicatePresetRequest,
  ManagedPreset,
  PresetListPayload,
  SetDefaultPresetResponse,
  UpdateBgmTrackRequest,
  UpdatePresetRequest,
  UpdatePresetResponse,
} from '../protocol';

// ============================================================================
// Storage Paths & Preset / BGM Store Contracts (Wave 4B-1)
// ============================================================================

export interface StoragePaths {
  readonly dataDir: string;
  readonly presetsFile: string;
  readonly bgmFile: string;
  readonly bgmAudioDir: string;
}

/**
 * Frozen Wave 4B-1 Module Export Convention (`src/server/storage/atomic-json.ts`):
 * - Must export `resolveStoragePaths: ResolveStoragePathsFn`.
 * - Resolves `{ dataDir, presetsFile, bgmFile, bgmAudioDir }` from an optional base directory.
 */
export type ResolveStoragePathsFn = (dataDir?: string) => StoragePaths;

export type PresetStoreOptions = Pick<StoragePaths, 'presetsFile'>;

/**
 * Frozen Wave 4B-1 Module Export Convention (`src/server/storage/preset-store.ts`):
 * - Must export `createPresetStore: CreatePresetStoreFn`.
 */
export type CreatePresetStoreFn = (options: PresetStoreOptions) => PresetStore;

export interface PresetStore {
  init(): Promise<void>;
  listPublic(): Promise<PresetListPayload>;
  listAll(): Promise<PresetListPayload>;
  getById(id: string): Promise<ManagedPreset | null>;
  getDefaultPreset(): Promise<ManagedPreset>;
  create(input: CreatePresetRequest): Promise<ManagedPreset>;
  duplicate(id: string, input?: DuplicatePresetRequest): Promise<ManagedPreset>;
  update(id: string, input: UpdatePresetRequest): Promise<UpdatePresetResponse>;
  reorder(orderedIds: readonly string[]): Promise<PresetListPayload>;
  setDefault(id: string): Promise<SetDefaultPresetResponse>;
  remove(id: string): Promise<DeletePresetResponse>;
}

export interface RegisterBgmUploadInput {
  readonly originalFilename: string;
  readonly format: BgmAudioFormat;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly tempFilePath: string;
}

export type BgmStoreOptions = Pick<StoragePaths, 'bgmFile' | 'bgmAudioDir'>;

/**
 * Frozen Wave 4B-1 Module Export Convention (`src/server/storage/bgm-store.ts`):
 * - Must export `createBgmStore: CreateBgmStoreFn`.
 */
export type CreateBgmStoreFn = (options: BgmStoreOptions) => BgmStore;

export interface BgmStore {
  init(): Promise<void>;
  listPublic(): Promise<readonly BgmTrackMeta[]>;
  listAll(): Promise<readonly BgmTrackMeta[]>;
  getById(id: string): Promise<BgmTrackMeta | null>;
  getAudioFilePath(id: string): Promise<string | null>;
  createFromUpload(input: RegisterBgmUploadInput): Promise<BgmTrackMeta>;
  update(id: string, input: UpdateBgmTrackRequest): Promise<BgmTrackMeta>;
  reorder(orderedIds: readonly string[]): Promise<readonly BgmTrackMeta[]>;
  remove(id: string): Promise<DeleteBgmTrackResponse>;
}

// ============================================================================
// Admin Auth Contracts (Wave 4B-1)
// ============================================================================

export interface AdminAuthOptions {
  readonly password?: string;
  readonly tokenTtlMs?: number;
}

/**
 * Frozen Wave 4B-1 Module Export Convention (`src/server/auth/admin-auth.ts`):
 * - Must export `createAdminAuth: CreateAdminAuthFn`.
 */
export type CreateAdminAuthFn = (options?: AdminAuthOptions) => AdminAuth;

export interface AdminAuth {
  isAuthRequired(): boolean;
  isValidToken(token: string | undefined | null): boolean;
  getStatus(token?: string | null): AdminAuthStatusResponse;
  login(password: string): AdminLoginResponse | null;
  logout(token: string | undefined | null): void;
  requireAuthMiddleware(): RequestHandler;
}

// ============================================================================
// Express App & WebSocket Server Assembly Contracts (Wave 4B-1 & Wave 4B-2)
// ============================================================================

export interface ServerDeps {
  readonly presetStore: PresetStore;
  readonly bgmStore: BgmStore;
  readonly adminAuth: AdminAuth;
  readonly bgmUploadTempDir?: string;
  readonly distDir?: string;
}

export type CreateAppOptions = ServerDeps & {
  readonly maxBgmFileSizeBytes?: number;
};

/**
 * Frozen Wave 4B-1 Module Export Convention (`src/server/app.ts`):
 * - Must export `createApp: CreateAppFn`.
 * - Assembles Express 5 app with `/api` routes, JSON 404 fallback, and `/{*splat}` SPA fallback.
 */
export type CreateAppFn = (options: CreateAppOptions) => Express;

export interface AttachWsServerOptions {
  readonly server: HttpServer;
  readonly presetStore: PresetStore;
  readonly path?: string;
  readonly aiDelayMs?: number | readonly [number, number];
}

export interface AttachedWsServer {
  readonly wss: WebSocketServer;
  close(): Promise<void>;
}

/**
 * Frozen Wave 4B-2 Module Export Convention (`src/server/ws/ws-server.ts`):
 * - Must export `attachWsServer: AttachWsServerFn`.
 * - Attaches WebSocket server (`/ws` by default) to the shared `http.Server` and connects `RoomManager`.
 */
export type AttachWsServerFn = (options: AttachWsServerOptions) => AttachedWsServer;
