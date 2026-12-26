import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BGM_MAX_FILE_SIZE_BYTES,
  type BgmBatchUploadResult,
  type BgmTrackMeta,
} from '../../protocol';
import {
  ApiClientError,
  deleteAdminBgmTrack,
  fetchAdminBgm,
  reorderAdminBgmTracks,
  updateAdminBgmTrack,
  uploadAdminBgmFiles,
} from '../../session';

export interface BgmManagerProps {
  onUnauthorized: () => void;
  onChanged?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('zh-CN', {
      hour12: false,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const BgmManager: React.FC<BgmManagerProps> = ({
  onUnauthorized,
  onChanged,
}) => {
  const [tracks, setTracks] = useState<readonly BgmTrackMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadResult, setUploadResult] = useState<BgmBatchUploadResult | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleApiError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiClientError && err.code === 'UNAUTHORIZED') {
        onUnauthorized();
        return;
      }
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : '操作失败，请重试',
      });
    },
    [onUnauthorized],
  );

  const loadTracks = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAdminBgm();
      setTracks(data.tracks);
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    void loadTracks();
  }, [loadTracks]);

  const handleFileSelection = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setUploading(true);
    setUploadPercent(0);
    setUploadResult(null);
    setMessage(null);

    try {
      const result = await uploadAdminBgmFiles(files, {
        onProgress: (p) => setUploadPercent(p.percent),
      });
      setUploadResult(result);
      await loadTracks();
      onChanged?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSaveTitle = async (track: BgmTrackMeta) => {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setMessage({ type: 'err', text: '曲目名称不能为空' });
      return;
    }
    setBusyId(track.id);
    setMessage(null);
    try {
      await updateAdminBgmTrack(track.id, { title: trimmed });
      setEditingId(null);
      await loadTracks();
      onChanged?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (track: BgmTrackMeta) => {
    setBusyId(track.id);
    setMessage(null);
    try {
      await updateAdminBgmTrack(track.id, { enabled: !track.enabled });
      await loadTracks();
      onChanged?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleMove = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= tracks.length) return;
    const reordered = [...tracks];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);

    setBusyId(moved.id);
    setMessage(null);
    try {
      const res = await reorderAdminBgmTracks(reordered.map((t) => t.id));
      setTracks(res.tracks);
      onChanged?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (track: BgmTrackMeta) => {
    const confirmed = window.confirm(
      `确定删除曲目「${track.title}」吗？磁盘音频文件将被同步清除。`,
    );
    if (!confirmed) return;

    setBusyId(track.id);
    setMessage(null);
    try {
      await deleteAdminBgmTrack(track.id);
      setMessage({ type: 'ok', text: `已删除曲目「${track.title}」` });
      await loadTracks();
      onChanged?.();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-bold text-amber-100">背景音乐 (BGM) 曲库管理</h2>
        <p className="text-xs text-slate-400 mt-0.5">
          支持批量上传 <code>mp3 / wav / ogg</code>，单文件上限{' '}
          {Math.round(BGM_MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB；启用中的曲目将按顺序同步到前台播放器。
        </p>
      </div>

      {/* Batch Upload Box */}
      <div className="p-5 rounded-2xl bg-slate-900/75 border border-dashed border-emerald-600/60 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-emerald-200">批量上传背景音乐</div>
            <div className="text-xs text-slate-400 mt-0.5">
              可一次选择多个音频文件，非法格式或超限文件将被自动拦截并给出明细
            </div>
          </div>
          <label className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold cursor-pointer transition shadow">
            {uploading ? `上传中 (${uploadPercent}%)` : '选择音频文件上传'}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              disabled={uploading}
              accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
              onChange={(e) => void handleFileSelection(e.target.files)}
              className="hidden"
            />
          </label>
        </div>

        {uploading && (
          <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 to-amber-400 transition-all duration-150"
              style={{ width: `${uploadPercent}%` }}
            />
          </div>
        )}

        {uploadResult && (
          <div className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-700 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-100">
                批量上传结果：成功 {uploadResult.uploaded.length} 首，失败{' '}
                {uploadResult.failed.length} 首
              </span>
              <button
                type="button"
                onClick={() => setUploadResult(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                收起
              </button>
            </div>

            {uploadResult.uploaded.length > 0 && (
              <div className="text-emerald-300">
                成功：{uploadResult.uploaded.map((t) => t.title).join('、')}
              </div>
            )}

            {uploadResult.failed.length > 0 && (
              <ul className="space-y-1 text-rose-300">
                {uploadResult.failed.map((f, idx) => (
                  <li key={`${f.filename}-${idx}`}>
                    ✗ <strong>{f.filename}</strong>：{f.message}（{f.code}）
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Feedback */}
      {message && (
        <div
          className={`p-3 rounded-xl border text-xs sm:text-sm flex items-center justify-between ${
            message.type === 'ok'
              ? 'bg-emerald-950/70 border-emerald-500/50 text-emerald-200'
              : 'bg-rose-950/80 border-rose-500/60 text-rose-200'
          }`}
        >
          <span>{message.text}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            className="text-xs opacity-75 hover:opacity-100 cursor-pointer"
          >
            关闭
          </button>
        </div>
      )}

      {/* Track List */}
      {loading ? (
        <div className="p-8 text-center text-slate-400 text-sm">正在加载曲库...</div>
      ) : tracks.length === 0 ? (
        <div className="p-8 rounded-2xl bg-slate-900/60 border border-slate-800 text-center text-slate-400 text-sm">
          曲库暂无音乐，请点击上方按钮上传 mp3 / wav / ogg 文件。
        </div>
      ) : (
        <div className="space-y-2.5">
          {tracks.map((track, index) => {
            const isRowBusy = busyId === track.id;
            const isEditing = editingId === track.id;
            return (
              <div
                key={track.id}
                className={`p-4 rounded-xl border flex flex-col xl:flex-row xl:items-center justify-between gap-3 ${
                  track.enabled
                    ? 'bg-slate-900/80 border-slate-700/80'
                    : 'bg-slate-900/45 border-slate-800 opacity-75'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-slate-500">#{index + 1}</span>
                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          className="px-2.5 py-1 rounded bg-slate-950 border border-amber-400 text-sm text-white focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={isRowBusy}
                          onClick={() => void handleSaveTitle(track)}
                          className="px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-2 py-1 rounded bg-slate-800 text-slate-300 text-xs cursor-pointer"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <span className="font-bold text-sm text-white truncate">
                        {track.title}
                      </span>
                    )}

                    <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] uppercase text-amber-300 font-mono">
                      {track.format}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {formatBytes(track.sizeBytes)}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {formatTime(track.uploadedAt)}
                    </span>
                    {!track.enabled && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-700 text-slate-300 text-[10px]">
                        已停用
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    原文件：{track.originalFilename}
                  </div>
                </div>

                {/* Audio Preview & Controls */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <audio
                    src={track.streamUrl}
                    controls
                    preload="none"
                    className="h-8 max-w-[230px]"
                  />

                  <button
                    type="button"
                    disabled={isRowBusy || index === 0}
                    onClick={() => void handleMove(index, -1)}
                    className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200 text-xs cursor-pointer"
                    title="上移"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={isRowBusy || index === tracks.length - 1}
                    onClick={() => void handleMove(index, 1)}
                    className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-35 text-slate-200 text-xs cursor-pointer"
                    title="下移"
                  >
                    ↓
                  </button>

                  {!isEditing && (
                    <button
                      type="button"
                      disabled={isRowBusy}
                      onClick={() => {
                        setEditingId(track.id);
                        setEditingTitle(track.title);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs cursor-pointer"
                    >
                      改名
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isRowBusy}
                    onClick={() => void handleToggleEnabled(track)}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                      track.enabled
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-300'
                        : 'bg-emerald-600/25 hover:bg-emerald-600/40 border-emerald-500/50 text-emerald-200'
                    }`}
                  >
                    {track.enabled ? '停用' : '启用'}
                  </button>

                  <button
                    type="button"
                    disabled={isRowBusy}
                    onClick={() => void handleDelete(track)}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-900/60 hover:bg-rose-800 border border-rose-500/40 text-rose-200 text-xs font-semibold cursor-pointer"
                  >
                    删除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
