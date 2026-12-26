import type {
  AdminAuthStatusResponse,
  AdminLoginResponse,
  AdminLogoutResponse,
  ApiErrorBody,
  ApiResponse,
  BgmBatchUploadResult,
  BgmListPayload,
  CreatePresetRequest,
  CreatePresetResponse,
  DeleteBgmTrackResponse,
  DeletePresetResponse,
  DuplicatePresetRequest,
  DuplicatePresetResponse,
  PresetListPayload,
  ProtocolErrorCode,
  SetDefaultPresetResponse,
  UpdateBgmTrackRequest,
  UpdateBgmTrackResponse,
  UpdatePresetRequest,
  UpdatePresetResponse,
} from '../protocol';

const ADMIN_TOKEN_STORAGE_KEY = 'mahjong_admin_token';

export class ApiClientError extends Error {
  readonly code: ProtocolErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(body: ApiErrorBody, status: number) {
    super(body.message);
    this.name = 'ApiClientError';
    this.code = body.code;
    this.status = status;
    this.details = body.details;
  }
}

export interface UploadProgressEvent {
  readonly loaded: number;
  readonly total: number;
  readonly percent: number;
}

export function getStoredAdminToken(): string | null {
  try {
    if (typeof sessionStorage !== 'undefined') {
      return sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function setStoredAdminToken(token: string | null): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (token) {
        sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
      } else {
        sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // ignore storage errors
  }
}

function buildHeaders(
  token?: string | null,
  jsonBody = false,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (jsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  const effectiveToken = token !== undefined ? token : getStoredAdminToken();
  if (effectiveToken) {
    headers['Authorization'] = `Bearer ${effectiveToken}`;
  }
  return headers;
}

async function parseApiResponse<T>(res: Response): Promise<T> {
  let payload: ApiResponse<T> | null = null;
  try {
    payload = (await res.json()) as ApiResponse<T>;
  } catch {
    throw new ApiClientError(
      {
        code: res.status === 401 ? 'UNAUTHORIZED' : 'INTERNAL_ERROR',
        message: `服务端返回了非 JSON 响应 (HTTP ${res.status})`,
      },
      res.status,
    );
  }

  if (!payload || typeof payload !== 'object' || !('ok' in payload)) {
    throw new ApiClientError(
      {
        code: 'INTERNAL_ERROR',
        message: `服务端响应格式异常 (HTTP ${res.status})`,
      },
      res.status,
    );
  }

  if (!payload.ok) {
    throw new ApiClientError(payload.error, res.status);
  }

  return payload.data;
}

async function requestJson<T>(
  url: string,
  options: {
    readonly method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    readonly body?: unknown;
    readonly token?: string | null;
    readonly includeAuth?: boolean;
  } = {},
): Promise<T> {
  const { method = 'GET', body, token, includeAuth = false } = options;
  const hasBody = body !== undefined;
  const headers = includeAuth
    ? buildHeaders(token, hasBody)
    : hasBody
      ? { 'Content-Type': 'application/json' }
      : {};

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: hasBody ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new ApiClientError(
      {
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? `网络请求失败：${err.message}` : '网络请求失败',
      },
      0,
    );
  }

  return parseApiResponse<T>(res);
}

// ============================================================================
// Public Endpoints
// ============================================================================

export function fetchPublicPresets(): Promise<PresetListPayload> {
  return requestJson<PresetListPayload>('/api/presets');
}

export function fetchPublicBgm(): Promise<BgmListPayload> {
  return requestJson<BgmListPayload>('/api/bgm');
}

// ============================================================================
// Admin Auth Endpoints
// ============================================================================

export function fetchAdminAuthStatus(
  token?: string | null,
): Promise<AdminAuthStatusResponse> {
  return requestJson<AdminAuthStatusResponse>('/api/admin/auth/status', {
    includeAuth: true,
    token,
  });
}

export async function adminLogin(password: string): Promise<AdminLoginResponse> {
  const result = await requestJson<AdminLoginResponse>('/api/admin/auth/login', {
    method: 'POST',
    body: { password },
  });
  setStoredAdminToken(result.token);
  return result;
}

export async function adminLogout(
  token?: string | null,
): Promise<AdminLogoutResponse> {
  try {
    return await requestJson<AdminLogoutResponse>('/api/admin/auth/logout', {
      method: 'POST',
      includeAuth: true,
      token,
    });
  } finally {
    setStoredAdminToken(null);
  }
}

// ============================================================================
// Admin Preset Endpoints
// ============================================================================

export function fetchAdminPresets(
  token?: string | null,
): Promise<PresetListPayload> {
  return requestJson<PresetListPayload>('/api/admin/presets', {
    includeAuth: true,
    token,
  });
}

export function createAdminPreset(
  req: CreatePresetRequest,
  token?: string | null,
): Promise<CreatePresetResponse> {
  return requestJson<CreatePresetResponse>('/api/admin/presets', {
    method: 'POST',
    body: req,
    includeAuth: true,
    token,
  });
}

export function duplicateAdminPreset(
  id: string,
  req: DuplicatePresetRequest = {},
  token?: string | null,
): Promise<DuplicatePresetResponse> {
  return requestJson<DuplicatePresetResponse>(
    `/api/admin/presets/${encodeURIComponent(id)}/duplicate`,
    {
      method: 'POST',
      body: req,
      includeAuth: true,
      token,
    },
  );
}

export function updateAdminPreset(
  id: string,
  req: UpdatePresetRequest,
  token?: string | null,
): Promise<UpdatePresetResponse> {
  return requestJson<UpdatePresetResponse>(
    `/api/admin/presets/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: req,
      includeAuth: true,
      token,
    },
  );
}

export function reorderAdminPresets(
  orderedIds: readonly string[],
  token?: string | null,
): Promise<PresetListPayload> {
  return requestJson<PresetListPayload>('/api/admin/presets/reorder', {
    method: 'PUT',
    body: { orderedIds },
    includeAuth: true,
    token,
  });
}

export function setDefaultAdminPreset(
  id: string,
  token?: string | null,
): Promise<SetDefaultPresetResponse> {
  return requestJson<SetDefaultPresetResponse>(
    `/api/admin/presets/${encodeURIComponent(id)}/set-default`,
    {
      method: 'POST',
      includeAuth: true,
      token,
    },
  );
}

export function deleteAdminPreset(
  id: string,
  token?: string | null,
): Promise<DeletePresetResponse> {
  return requestJson<DeletePresetResponse>(
    `/api/admin/presets/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      includeAuth: true,
      token,
    },
  );
}

// ============================================================================
// Admin BGM Endpoints
// ============================================================================

export function fetchAdminBgm(token?: string | null): Promise<BgmListPayload> {
  return requestJson<BgmListPayload>('/api/admin/bgm', {
    includeAuth: true,
    token,
  });
}

export function uploadAdminBgmFiles(
  files: readonly File[],
  options: {
    readonly token?: string | null;
    readonly onProgress?: (progress: UploadProgressEvent) => void;
  } = {},
): Promise<BgmBatchUploadResult> {
  const formData = new FormData();
  for (const file of files) {
    formData.append('files', file);
  }

  const effectiveToken =
    options.token !== undefined ? options.token : getStoredAdminToken();

  if (typeof XMLHttpRequest !== 'undefined') {
    return new Promise<BgmBatchUploadResult>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/admin/bgm/upload');
      if (effectiveToken) {
        xhr.setRequestHeader('Authorization', `Bearer ${effectiveToken}`);
      }

      xhr.upload.onprogress = (event) => {
        if (!options.onProgress) return;
        const total = event.lengthComputable && event.total > 0 ? event.total : 1;
        const percent = Math.min(100, Math.round((event.loaded / total) * 100));
        options.onProgress({
          loaded: event.loaded,
          total: event.total,
          percent,
        });
      };

      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText) as ApiResponse<BgmBatchUploadResult>;
          if (parsed && parsed.ok) {
            options.onProgress?.({ loaded: 1, total: 1, percent: 100 });
            resolve(parsed.data);
          } else if (parsed && !parsed.ok) {
            reject(new ApiClientError(parsed.error, xhr.status));
          } else {
            reject(
              new ApiClientError(
                { code: 'INTERNAL_ERROR', message: `上传响应格式异常 (HTTP ${xhr.status})` },
                xhr.status,
              ),
            );
          }
        } catch {
          reject(
            new ApiClientError(
              {
                code: xhr.status === 401 ? 'UNAUTHORIZED' : 'INTERNAL_ERROR',
                message: `上传失败 (HTTP ${xhr.status})`,
              },
              xhr.status,
            ),
          );
        }
      };

      xhr.onerror = () => {
        reject(
          new ApiClientError(
            { code: 'INTERNAL_ERROR', message: '网络异常，上传中断' },
            0,
          ),
        );
      };

      xhr.send(formData);
    });
  }

  // Fallback for non-XHR environments
  return fetch('/api/admin/bgm/upload', {
    method: 'POST',
    headers: effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {},
    body: formData,
  }).then((res) => parseApiResponse<BgmBatchUploadResult>(res));
}

export function updateAdminBgmTrack(
  id: string,
  req: UpdateBgmTrackRequest,
  token?: string | null,
): Promise<UpdateBgmTrackResponse> {
  return requestJson<UpdateBgmTrackResponse>(
    `/api/admin/bgm/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: req,
      includeAuth: true,
      token,
    },
  );
}

export function reorderAdminBgmTracks(
  orderedIds: readonly string[],
  token?: string | null,
): Promise<BgmListPayload> {
  return requestJson<BgmListPayload>('/api/admin/bgm/reorder', {
    method: 'PUT',
    body: { orderedIds },
    includeAuth: true,
    token,
  });
}

export function deleteAdminBgmTrack(
  id: string,
  token?: string | null,
): Promise<DeleteBgmTrackResponse> {
  return requestJson<DeleteBgmTrackResponse>(
    `/api/admin/bgm/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      includeAuth: true,
      token,
    },
  );
}
