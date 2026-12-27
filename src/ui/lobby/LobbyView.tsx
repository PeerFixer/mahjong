import React, { useEffect, useRef, useState } from 'react';
import type { AudioManagerSnapshot } from '../../audio/types';
import type { PresetListPayload } from '../../protocol';
import type { RemoteConnectionState, RemoteSessionError } from '../../session';
import { AudioControlBar } from '../components/AudioControlBar';

export interface LobbyViewProps {
  nickname: string;
  inviteRoomCode: string | null;
  connectionState: RemoteConnectionState;
  isBusy: boolean;
  lastError: RemoteSessionError | null;
  publicPresets: PresetListPayload | null;
  audioSnapshot: AudioManagerSnapshot;
  musicControlSlot?: React.ReactNode;
  onChangeNickname: (nickname: string) => void;
  onCreateRoom: (options: { presetId?: string; nickname: string }) => Promise<void>;
  onJoinRoom: (roomCode: string, nickname: string) => Promise<void>;
  onClearError: () => void;
  onClearInvite: () => void;
  onOpenAdmin: () => void;
  onAudioToggleBgmPlay: () => void;
  onAudioPrevBgm: () => void;
  onAudioNextBgm: () => void;
  onAudioCycleBgmMode: () => void;
  onAudioToggleBgmMute: () => void;
  onAudioChangeBgmVolume: (v: number) => void;
  onAudioToggleSfx: () => void;
  onAudioChangeSfxVolume: (v: number) => void;
  onAudioUnlockAutoplay: () => void;
}

export const LobbyView: React.FC<LobbyViewProps> = ({
  nickname,
  inviteRoomCode,
  connectionState,
  isBusy,
  lastError,
  publicPresets,
  audioSnapshot,
  musicControlSlot,
  onChangeNickname,
  onCreateRoom,
  onJoinRoom,
  onClearError,
  onClearInvite,
  onOpenAdmin,
  onAudioToggleBgmPlay,
  onAudioPrevBgm,
  onAudioNextBgm,
  onAudioCycleBgmMode,
  onAudioToggleBgmMute,
  onAudioChangeBgmVolume,
  onAudioToggleSfx,
  onAudioChangeSfxVolume,
  onAudioUnlockAutoplay,
}) => {
  const [nickInput, setNickInput] = useState(nickname);
  const [roomCodeInput, setRoomCodeInput] = useState(inviteRoomCode ?? '');
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);
  const autoJoinAttemptedRef = useRef<string | null>(null);

  useEffect(() => {
    setNickInput(nickname);
  }, [nickname]);

  useEffect(() => {
    if (inviteRoomCode) {
      setRoomCodeInput(inviteRoomCode);
    }
  }, [inviteRoomCode]);

  useEffect(() => {
    if (publicPresets && !selectedPresetId) {
      setSelectedPresetId(publicPresets.defaultPresetId);
    }
  }, [publicPresets, selectedPresetId]);

  // If user arrived via invite link /?room=XXXXXX and already has a saved nickname, auto-join once
  useEffect(() => {
    if (!inviteRoomCode) return;
    if (autoJoinAttemptedRef.current === inviteRoomCode) return;
    const savedNick = nickname.trim();
    if (!savedNick) return;

    autoJoinAttemptedRef.current = inviteRoomCode;
    onJoinRoom(inviteRoomCode, savedNick).catch(() => {
      // Error surfaced via lastError
    });
  }, [inviteRoomCode, nickname, onJoinRoom]);

  const validateNickname = (): string | null => {
    const trimmed = nickInput.trim();
    if (!trimmed) {
      setLocalError('请先输入您的昵称（1~16个字符）');
      return null;
    }
    if (trimmed.length > 16) {
      setLocalError('昵称不能超过 16 个字符');
      return null;
    }
    setLocalError(null);
    onChangeNickname(trimmed);
    return trimmed;
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    onClearError();
    const validNick = validateNickname();
    if (!validNick) return;
    try {
      await onCreateRoom({
        nickname: validNick,
        presetId: selectedPresetId || undefined,
      });
    } catch {
      // Error shown via lastError
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    onClearError();
    const validNick = validateNickname();
    if (!validNick) return;
    const code = roomCodeInput.trim().toUpperCase();
    if (!code) {
      setLocalError('请输入 6 位房间号');
      return;
    }
    try {
      await onJoinRoom(code, validNick);
    } catch {
      // Error shown via lastError
    }
  };

  const errorText = localError ?? lastError?.message ?? null;

  return (
    <div className="min-h-screen w-full mahjong-felt flex flex-col">
      {/* Top Bar */}
      <header className="w-full px-4 sm:px-6 py-3 bg-slate-950/75 border-b border-emerald-800/50 backdrop-blur-md flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-300 font-bold text-base shadow">
            中
          </span>
          <div>
            <div className="text-sm sm:text-base font-bold text-amber-100 tracking-wide">
              麻将私密联机房 · 河南 / 国标双玩法
            </div>
            <div className="text-[11px] text-emerald-300/75">
              河南麻将 & 国标 81 番 · 1~4 人好友私密开房 · AI 机器人随时补位 · 全程牌谱回放
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <AudioControlBar
            snapshot={audioSnapshot}
            compact
            onToggleBgmPlay={onAudioToggleBgmPlay}
            onPrevBgm={onAudioPrevBgm}
            onNextBgm={onAudioNextBgm}
            onCycleBgmMode={onAudioCycleBgmMode}
            onToggleBgmMute={onAudioToggleBgmMute}
            onChangeBgmVolume={onAudioChangeBgmVolume}
            onToggleSfx={onAudioToggleSfx}
            onChangeSfxVolume={onAudioChangeSfxVolume}
            onUnlockAutoplay={onAudioUnlockAutoplay}
          />

          <button
            type="button"
            onClick={onOpenAdmin}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-medium cursor-pointer transition"
          >
            后台管理
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative flex-1 flex flex-col items-center justify-center p-4 sm:p-8">
        {musicControlSlot && (
          <div className="self-end mb-3 xl:mb-0 xl:absolute xl:top-3 xl:right-5 z-20">
            {musicControlSlot}
          </div>
        )}
        <div className="w-full max-w-4xl space-y-5">
          {/* Invite Link Notice */}
          {inviteRoomCode && (
            <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-400/50 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-amber-100">
                <span className="font-bold text-amber-300">受邀加入房间 {inviteRoomCode}</span>
                <span className="ml-2 text-xs text-amber-200/80">
                  {nickname.trim()
                    ? '正在尝试自动进入房间...'
                    : '请输入下方昵称后点击“加入私密房间”入座'}
                </span>
              </div>
              <button
                type="button"
                onClick={onClearInvite}
                className="text-xs px-2.5 py-1 rounded-lg bg-slate-900/80 text-slate-300 hover:text-white cursor-pointer"
              >
                取消邀请
              </button>
            </div>
          )}

          {/* Error Banner */}
          {errorText && (
            <div className="p-3.5 rounded-xl bg-rose-950/85 border border-rose-500/60 text-rose-100 text-sm flex items-center justify-between gap-3 shadow-lg">
              <span>{errorText}</span>
              <button
                type="button"
                onClick={() => {
                  setLocalError(null);
                  onClearError();
                }}
                className="text-xs px-2 py-1 rounded bg-rose-900/70 hover:bg-rose-800 text-rose-100 cursor-pointer"
              >
                关闭
              </button>
            </div>
          )}

          {/* Nickname Card */}
          <section className="p-5 sm:p-6 rounded-2xl bg-slate-950/80 backdrop-blur-md border border-emerald-700/50 shadow-2xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-emerald-300 uppercase tracking-wider">
                  玩家昵称
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  昵称会自动保存在本地浏览器，断线刷新后可凭身份令牌无缝回到原座位
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${
                    connectionState === 'connected'
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : connectionState === 'connecting' || connectionState === 'reconnecting'
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                        : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      connectionState === 'connected'
                        ? 'bg-emerald-400'
                        : connectionState === 'connecting' || connectionState === 'reconnecting'
                          ? 'bg-amber-400 animate-pulse'
                          : 'bg-slate-500'
                    }`}
                  />
                  {connectionState === 'connected'
                    ? '服务器已连接'
                    : connectionState === 'reconnecting'
                      ? '重连中...'
                      : connectionState === 'connecting'
                        ? '连接中...'
                        : '待连接'}
                </span>
              </div>
            </div>

            <div className="mt-4">
              <input
                type="text"
                maxLength={16}
                value={nickInput}
                onChange={(e) => {
                  setNickInput(e.target.value);
                  setLocalError(null);
                }}
                onBlur={() => {
                  if (nickInput.trim()) {
                    onChangeNickname(nickInput.trim());
                  }
                }}
                placeholder="请输入您的牌桌昵称（1~16 字）"
                className="w-full px-4 py-3 rounded-xl bg-slate-900/90 border border-emerald-700/60 focus:border-amber-400 focus:outline-none text-base text-white placeholder:text-slate-500 transition"
              />
            </div>
          </section>

          {/* Create & Join Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Create Room */}
            <form
              onSubmit={handleCreate}
              className="p-6 rounded-2xl bg-slate-950/85 backdrop-blur-md border border-emerald-700/50 shadow-2xl flex flex-col justify-between gap-5"
            >
              <div className="space-y-4">
                <div>
                  <span className="inline-block px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[11px] font-semibold">
                    房主开桌
                  </span>
                  <h2 className="text-xl font-bold text-white mt-2">创建私密房间</h2>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    生成 6 位专属私密房号，可邀请好友入座或一键补满 3 个机器人随时单人开玩。
                  </p>
                </div>

                {publicPresets && publicPresets.presets.length > 0 && (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-emerald-300">
                      初始玩法预设（进房后仍可微调）
                    </label>
                    <select
                      value={selectedPresetId}
                      onChange={(e) => setSelectedPresetId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 focus:border-amber-400 focus:outline-none text-sm text-slate-100"
                    >
                      {publicPresets.presets.some((p) => p.config.ruleSetId === 'henan') && (
                        <optgroup label="河南麻将">
                          {publicPresets.presets
                            .filter((p) => p.config.ruleSetId === 'henan')
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                                {p.id === publicPresets.defaultPresetId ? '（默认）' : ''}
                              </option>
                            ))}
                        </optgroup>
                      )}
                      {publicPresets.presets.some((p) => p.config.ruleSetId === 'mcr') && (
                        <optgroup label="国标麻将 (MCR 1998)">
                          {publicPresets.presets
                            .filter((p) => p.config.ruleSetId === 'mcr')
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                                {p.id === publicPresets.defaultPresetId ? '（默认）' : ''}
                              </option>
                            ))}
                        </optgroup>
                      )}
                    </select>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="w-full py-3.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 disabled:opacity-50 text-slate-950 font-extrabold text-base shadow-lg shadow-amber-500/25 cursor-pointer transition"
              >
                {isBusy ? '处理中...' : '创建房间'}
              </button>
            </form>

            {/* Join Room */}
            <form
              onSubmit={handleJoin}
              className="p-6 rounded-2xl bg-slate-950/85 backdrop-blur-md border border-emerald-700/50 shadow-2xl flex flex-col justify-between gap-5"
            >
              <div className="space-y-4">
                <div>
                  <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-semibold">
                    好友同桌
                  </span>
                  <h2 className="text-xl font-bold text-white mt-2">加入私密房间</h2>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    输入好友分享的 6 位房间号，或直接打开好友发来的邀请链接即可入座。
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-emerald-300">
                    6 位房间号
                  </label>
                  <input
                    type="text"
                    maxLength={10}
                    value={roomCodeInput}
                    onChange={(e) => {
                      setRoomCodeInput(e.target.value.toUpperCase());
                      setLocalError(null);
                    }}
                    placeholder="例如：482910"
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-700 focus:border-emerald-400 focus:outline-none text-lg font-mono tracking-[0.25em] text-center text-amber-200 placeholder:tracking-normal placeholder:text-sm placeholder:text-slate-500 uppercase"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isBusy}
                className="w-full py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-extrabold text-base shadow-lg shadow-emerald-600/25 cursor-pointer transition"
              >
                {isBusy ? '加入中...' : '加入房间'}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
};
