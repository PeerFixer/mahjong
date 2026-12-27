import React, { useState } from 'react';
import type { RuleConfig, SeatIndex } from '../../core';
import type { PresetListPayload, RoomStateView } from '../../protocol';
import type { AudioManagerSnapshot } from '../../audio/types';
import type { RemoteSessionError } from '../../session';
import { AudioControlBar } from '../components/AudioControlBar';
import { RuleConfigEditor } from '../components/RuleConfigEditor';
import { formatRuleSummary, getRuleConfigTags } from '../utils/format';

export interface WaitingRoomProps {
  roomState: RoomStateView;
  mySeat: SeatIndex;
  publicPresets: PresetListPayload | null;
  lastError: RemoteSessionError | null;
  audioSnapshot: AudioManagerSnapshot;
  onUpdateConfig: (config: RuleConfig, presetId?: string | null) => Promise<void>;
  onAddBot: (seat?: SeatIndex) => Promise<void>;
  onFillBots: () => Promise<void>;
  onRemoveBot: (seat: SeatIndex) => Promise<void>;
  onStartMatch: () => Promise<void>;
  onLeaveRoom: () => Promise<void>;
  onClearError: () => void;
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

const SEAT_WINDS = ['东', '南', '西', '北'] as const;

export const WaitingRoom: React.FC<WaitingRoomProps> = ({
  roomState,
  mySeat,
  publicPresets,
  lastError,
  audioSnapshot,
  onUpdateConfig,
  onAddBot,
  onFillBots,
  onRemoveBot,
  onStartMatch,
  onLeaveRoom,
  onClearError,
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
  const [copiedNotice, setCopiedNotice] = useState<'code' | 'link' | null>(null);
  const isHost = mySeat === roomState.hostSeat;
  const occupiedCount = roomState.seats.filter((s) => s.kind !== 'empty').length;
  const hasEmptySeat = occupiedCount < 4;

  const copyText = async (text: string, type: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedNotice(type);
      window.setTimeout(() => setCopiedNotice(null), 1800);
    } catch {
      // Fallback
      window.prompt(type === 'code' ? '复制房间号：' : '复制邀请链接：', text);
    }
  };

  const inviteUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?room=${encodeURIComponent(roomState.roomCode)}`
      : `/?room=${roomState.roomCode}`;

  const handleSelectPreset = (presetId: string) => {
    if (!isHost || !publicPresets) return;
    const found = publicPresets.presets.find((p) => p.id === presetId);
    if (!found) return;
    void onUpdateConfig({ ...found.config }, found.id);
  };

  const selectedPresetName =
    publicPresets?.presets.find((p) => p.id === roomState.selectedPresetId)?.name ??
    (roomState.selectedPresetId ? roomState.selectedPresetId : '自定义规则');

  return (
    <div className="min-h-screen w-full mahjong-felt flex flex-col">
      {/* Top Bar */}
      <header className="w-full px-4 sm:px-6 py-3 bg-slate-950/85 border-b border-emerald-800/60 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/50">
            <span className="text-xs text-amber-200/80">房间号</span>
            <span className="text-lg font-mono font-extrabold tracking-[0.2em] text-amber-300">
              {roomState.roomCode}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void copyText(roomState.roomCode, 'code')}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer transition"
          >
            {copiedNotice === 'code' ? '✓ 已复制房号' : '复制房号'}
          </button>

          <button
            type="button"
            onClick={() => void copyText(inviteUrl, 'link')}
            className="px-3 py-1.5 rounded-lg bg-emerald-700/70 hover:bg-emerald-600/80 border border-emerald-500/50 text-emerald-100 text-xs font-semibold cursor-pointer transition"
          >
            {copiedNotice === 'link' ? '✓ 已复制邀请链接' : '复制邀请链接'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs cursor-pointer transition"
          >
            后台管理
          </button>
          <button
            type="button"
            onClick={() => void onLeaveRoom()}
            className="px-3 py-1.5 rounded-lg bg-rose-900/70 hover:bg-rose-800 border border-rose-600/50 text-rose-100 text-xs font-semibold cursor-pointer transition"
          >
            离开房间
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-6xl mx-auto p-4 sm:p-6 space-y-6">
        {lastError && (
          <div className="p-3 rounded-xl bg-rose-950/85 border border-rose-500/60 text-rose-100 text-xs sm:text-sm flex items-center justify-between">
            <span>{lastError.message}</span>
            <button
              type="button"
              onClick={onClearError}
              className="px-2 py-0.5 rounded bg-rose-900 text-rose-100 text-xs cursor-pointer"
            >
              关闭
            </button>
          </div>
        )}

        {/* 4 Seats Section */}
        <section className="p-5 rounded-2xl bg-slate-950/80 border border-emerald-700/50 shadow-xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-amber-100">
                房间等待席（{occupiedCount} / 4 人）
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {isHost
                  ? '你是房主：可邀请好友、添加/移除机器人、调整玩法规则，凑满 4 人后点击开局'
                  : '等待房主调整规则并点击开始对局'}
              </p>
            </div>

            {isHost && hasEmptySeat && (
              <button
                type="button"
                onClick={() => void onFillBots()}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold shadow cursor-pointer transition"
              >
                + 一键补满机器人
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {roomState.seats.map((seatView) => {
              const isMe = seatView.seat === mySeat;
              return (
                <div
                  key={seatView.seat}
                  className={`p-4 rounded-xl border flex flex-col justify-between gap-3 transition ${
                    seatView.kind === 'empty'
                      ? 'bg-slate-900/50 border-dashed border-slate-700'
                      : isMe
                        ? 'bg-emerald-950/70 border-amber-400/70 shadow-md shadow-amber-500/10'
                        : 'bg-slate-900/85 border-slate-700/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-slate-800 border border-slate-600 font-bold text-emerald-300 text-sm">
                      {SEAT_WINDS[seatView.seat]}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {seatView.isHost && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-extrabold">
                          房主
                        </span>
                      )}
                      {isMe && (
                        <span className="px-2 py-0.5 rounded-full bg-sky-500/25 border border-sky-400/50 text-sky-200 text-[10px] font-bold">
                          我
                        </span>
                      )}
                      {seatView.kind === 'bot' && (
                        <span className="px-2 py-0.5 rounded-full bg-purple-500/20 border border-purple-400/40 text-purple-200 text-[10px] font-bold">
                          AI 机器人
                        </span>
                      )}
                      {seatView.kind === 'human' && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            seatView.isOnline
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                          }`}
                        >
                          {seatView.isOnline ? '在线' : '断线中'}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="min-h-[36px] flex items-center">
                    {seatView.kind === 'empty' ? (
                      <span className="text-sm text-slate-500 italic">空位 · 等待入座</span>
                    ) : (
                      <span className="text-base font-bold text-white truncate">
                        {seatView.name ?? `座位 ${seatView.seat + 1}`}
                      </span>
                    )}
                  </div>

                  <div className="min-h-[30px] flex items-center justify-end">
                    {isHost && seatView.kind === 'empty' && (
                      <button
                        type="button"
                        onClick={() => void onAddBot(seatView.seat)}
                        className="w-full py-1.5 rounded-lg bg-slate-800 hover:bg-emerald-700 border border-slate-600 hover:border-emerald-500 text-slate-200 hover:text-white text-xs font-semibold cursor-pointer transition"
                      >
                        + 添加机器人
                      </button>
                    )}
                    {isHost && seatView.kind === 'bot' && (
                      <button
                        type="button"
                        onClick={() => void onRemoveBot(seatView.seat)}
                        className="w-full py-1.5 rounded-lg bg-slate-800 hover:bg-rose-700/80 border border-slate-600 hover:border-rose-500 text-slate-300 hover:text-white text-xs font-medium cursor-pointer transition"
                      >
                        移除机器人
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Rule Presets & Fine-tuning */}
        <section className="p-5 rounded-2xl bg-slate-950/80 border border-emerald-700/50 shadow-xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-amber-100">本房玩法规则配置</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {isHost
                  ? '可快速切换后台玩法预设，并在下方自由微调本局规则'
                  : `当前玩法预设：${selectedPresetName}（仅房主可在开局前修改）`}
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-emerald-900/70 border border-emerald-600/40 text-emerald-200 text-xs">
              {selectedPresetName}
            </span>
          </div>

          {isHost && publicPresets && publicPresets.presets.length > 0 && (() => {
            const henanPresets = publicPresets.presets.filter(
              (p) => p.config.ruleSetId === 'henan',
            );
            const mcrPresets = publicPresets.presets.filter(
              (p) => p.config.ruleSetId === 'mcr',
            );
            return (
              <div className="space-y-3.5">
                {henanPresets.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold">
                        河南麻将
                      </span>
                      <span className="text-[11px] text-slate-400">
                        带混儿 / 推倒胡 / 下跑与杠分
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {henanPresets.map((preset) => {
                        const isSelected = roomState.selectedPresetId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => handleSelectPreset(preset.id)}
                            className={`text-left p-3.5 rounded-xl border transition cursor-pointer ${
                              isSelected
                                ? 'bg-emerald-900/55 border-amber-400 ring-2 ring-amber-400/30'
                                : 'bg-slate-900/70 border-slate-700/80 hover:border-emerald-500/60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-sm text-white truncate">
                                {preset.name}
                              </span>
                              {isSelected && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 font-bold shrink-0">
                                  已选
                                </span>
                              )}
                            </div>
                            {preset.description && (
                              <p className="text-[11px] text-slate-300/85 mt-1 line-clamp-2">
                                {preset.description}
                              </p>
                            )}
                            <div className="mt-2 flex flex-wrap gap-1">
                              {getRuleConfigTags(preset.config)
                                .slice(0, 3)
                                .map((tag) => (
                                  <span
                                    key={tag}
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 border border-slate-700"
                                  >
                                    {tag}
                                  </span>
                                ))}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {mcrPresets.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-400/40 text-sky-300 text-[11px] font-bold">
                        国标麻将 (MCR 1998)
                      </span>
                      <span className="text-[11px] text-slate-400">
                        144 张带花 · 81 番种 · 允许吃牌 · 8 分底严格轮庄
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {mcrPresets.map((preset) => {
                        const isSelected = roomState.selectedPresetId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => handleSelectPreset(preset.id)}
                            className={`text-left p-3.5 rounded-xl border transition cursor-pointer ${
                              isSelected
                                ? 'bg-sky-950/65 border-amber-400 ring-2 ring-amber-400/30'
                                : 'bg-slate-900/70 border-slate-700/80 hover:border-sky-500/60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-sm text-white truncate">
                                {preset.name}
                              </span>
                              {isSelected && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 font-bold shrink-0">
                                  已选
                                </span>
                              )}
                            </div>
                            {preset.description && (
                              <p className="text-[11px] text-slate-300/85 mt-1 line-clamp-2">
                                {preset.description}
                              </p>
                            )}
                            <div className="mt-2 flex flex-wrap gap-1">
                              {getRuleConfigTags(preset.config)
                                .slice(0, 4)
                                .map((tag) => (
                                  <span
                                    key={tag}
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-sky-950/80 text-sky-200 border border-sky-800/70"
                                  >
                                    {tag}
                                  </span>
                                ))}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          <RuleConfigEditor
            config={roomState.config}
            readOnly={!isHost}
            onChange={(next) => void onUpdateConfig(next, null)}
          />
        </section>

        {/* Bottom Start Bar */}
        <footer className="p-4 rounded-2xl bg-slate-950/90 border border-emerald-700/50 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-slate-300">
            规则摘要：
            <span className="text-amber-200 font-medium">
              {formatRuleSummary(roomState.config)}
            </span>
          </div>

          {isHost ? (
            <button
              type="button"
              disabled={!roomState.canStart}
              onClick={() => void onStartMatch()}
              className="px-8 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 disabled:opacity-45 disabled:cursor-not-allowed text-slate-950 font-extrabold text-base shadow-lg shadow-amber-500/25 cursor-pointer transition"
            >
              {roomState.canStart
                ? '开始对局'
                : `需凑满 4 人才能开局（当前 ${occupiedCount}/4）`}
            </button>
          ) : (
            <div className="px-5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 text-sm font-medium">
              {roomState.canStart
                ? '人数已齐，等待房主点击开始对局...'
                : `等待玩家入座（${occupiedCount}/4）...`}
            </div>
          )}
        </footer>
      </main>
    </div>
  );
};
