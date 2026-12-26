import type { RuleConfig } from '../core';

// ============================================================================
// Shared HTTP DTOs & Constants
// ============================================================================

export interface ManagedPreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly isBuiltin: boolean;
  readonly enabled: boolean;
  readonly order: number;
  readonly config: RuleConfig;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface PresetListPayload {
  readonly presets: readonly ManagedPreset[];
  readonly defaultPresetId: string;
}

export type BgmAudioFormat = 'mp3' | 'wav' | 'ogg';

export const BGM_MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;
export const BGM_ALLOWED_FORMATS: readonly BgmAudioFormat[] = ['mp3', 'wav', 'ogg'];

export interface BgmTrackMeta {
  readonly id: string;
  readonly title: string;
  readonly originalFilename: string;
  readonly format: BgmAudioFormat;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly enabled: boolean;
  readonly order: number;
  readonly uploadedAt: string;
  readonly streamUrl: string;
}

export interface BgmUploadFailure {
  readonly filename: string;
  readonly code: 'FILE_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE' | 'BAD_REQUEST' | 'INTERNAL_ERROR';
  readonly message: string;
}

export interface BgmBatchUploadResult {
  readonly uploaded: readonly BgmTrackMeta[];
  readonly failed: readonly BgmUploadFailure[];
}

// ============================================================================
// Admin Auth DTOs
// ============================================================================

export interface AdminAuthStatusResponse {
  readonly authRequired: boolean;
  readonly authenticated: boolean;
}

export interface AdminLoginRequest {
  readonly password: string;
}

export interface AdminLoginResponse {
  readonly token: string;
  readonly expiresAt: string;
}

export interface AdminLogoutResponse {
  readonly loggedOut: true;
}

// ============================================================================
// Preset Management DTOs
// ============================================================================

export interface CreatePresetRequest {
  readonly name: string;
  readonly description?: string;
  readonly config: RuleConfig;
  readonly enabled?: boolean;
}

export interface CreatePresetResponse {
  readonly preset: ManagedPreset;
}

export interface DuplicatePresetRequest {
  readonly name?: string;
}

export interface DuplicatePresetResponse {
  readonly preset: ManagedPreset;
}

export interface UpdatePresetRequest {
  readonly name?: string;
  readonly description?: string;
  readonly config?: RuleConfig;
  readonly enabled?: boolean;
}

export interface UpdatePresetResponse {
  readonly preset: ManagedPreset;
  readonly defaultPresetId: string;
  readonly fallbackToDefault: boolean;
}

export interface ReorderPresetsRequest {
  readonly orderedIds: readonly string[];
}

export interface SetDefaultPresetResponse {
  readonly defaultPresetId: string;
}

export interface DeletePresetResponse {
  readonly deletedId: string;
  readonly defaultPresetId: string;
  readonly fallbackToDefault: boolean;
}

// ============================================================================
// BGM Management DTOs
// ============================================================================

export interface BgmListPayload {
  readonly tracks: readonly BgmTrackMeta[];
}

export interface UpdateBgmTrackRequest {
  readonly title?: string;
  readonly enabled?: boolean;
}

export interface UpdateBgmTrackResponse {
  readonly track: BgmTrackMeta;
}

export interface ReorderBgmTracksRequest {
  readonly orderedIds: readonly string[];
}

export interface DeleteBgmTrackResponse {
  readonly deletedId: string;
}
