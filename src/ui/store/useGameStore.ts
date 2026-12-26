import { create } from 'zustand';
import type {
  Action,
  ReplayController,
  RuleConfig,
  SeatIndex,
  TileId,
} from '../../core';
import type { PresetListPayload } from '../../protocol';
import type { AudioManagerSnapshot, BgmPlayMode } from '../../audio/types';
import {
  createRemoteRoomSession,
  fetchPublicBgm,
  fetchPublicPresets,
  type RemoteRoomSession,
  type RemoteSessionSnapshot,
} from '../../session';
import { getAudioManager } from '../audio/audio-bridge';

export type AppRoute = 'home' | 'admin';

const remoteSession: RemoteRoomSession = createRemoteRoomSession();

function readRouteFromLocation(): AppRoute {
  if (typeof window === 'undefined') return 'home';
  return window.location.pathname.startsWith('/admin') ? 'admin' : 'home';
}

function readRoomCodeFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const code = params.get('room')?.trim().toUpperCase();
  return code && code.length > 0 ? code : null;
}

function syncRoomCodeInUrl(roomCode: string | null): void {
  if (typeof window === 'undefined') return;
  if (window.location.pathname.startsWith('/admin')) return;
  const url = new URL(window.location.href);
  if (roomCode) {
    if (url.searchParams.get('room') !== roomCode) {
      url.searchParams.set('room', roomCode);
      window.history.replaceState({}, '', url.pathname + url.search);
    }
  } else if (url.searchParams.has('room')) {
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.pathname + url.search);
  }
}

export interface GameUIStore {
  // Routing
  route: AppRoute;
  inviteRoomCode: string | null;

  // Remote session & public data
  remoteSnapshot: RemoteSessionSnapshot;
  publicPresets: PresetListPayload | null;
  isBusy: boolean;

  // Audio state
  audioSnapshot: AudioManagerSnapshot;

  // Table UI state
  selectedTile: TileId | null;
  hoveredTile: TileId | null;
  settlementMinimized: boolean;

  // Replay state
  replayController: ReplayController | null;
  replayStep: number;
  isPlayingReplay: boolean;
  replayGodMode: boolean;
  replayViewerSeat: SeatIndex;

  // Navigation & bootstrapping
  navigate: (path: string) => void;
  syncFromBrowserHistory: () => void;
  loadPublicPresets: () => Promise<void>;
  loadPublicBgm: () => Promise<void>;
  clearInviteRoomCode: () => void;

  // UI selections
  setSelectedTile: (tile: TileId | null) => void;
  setHoveredTile: (tile: TileId | null) => void;
  setSettlementMinimized: (minimized: boolean) => void;

  // Room & Match actions
  setNickname: (nickname: string) => void;
  createRoom: (options?: { readonly presetId?: string; readonly nickname?: string }) => Promise<void>;
  joinRoom: (roomCode: string, nickname?: string) => Promise<void>;
  reconnectRoom: (roomCode: string, nickname?: string) => Promise<void>;
  leaveRoom: () => Promise<void>;
  updateConfig: (config: RuleConfig, presetId?: string | null) => Promise<void>;
  addBot: (seat?: SeatIndex) => Promise<void>;
  fillBots: () => Promise<void>;
  removeBot: (seat: SeatIndex) => Promise<void>;
  startMatch: () => Promise<void>;
  nextRound: () => Promise<void>;
  restartMatch: (mode: 'rematch' | 'back_to_waiting') => Promise<void>;
  takeoverSeat: (seat: SeatIndex) => Promise<void>;
  submitAction: (action: Action) => Promise<void>;
  selectXiaPao: (pao: 0 | 1 | 2 | 3) => Promise<void>;
  discardTile: (tile: TileId) => Promise<void>;
  toggleGodMode: () => Promise<void>;
  clearError: () => void;

  // Audio actions
  toggleBgmPlay: () => void;
  prevBgm: () => void;
  nextBgm: () => void;
  seekBgm: (timeSeconds: number) => void;
  cycleBgmMode: () => void;
  toggleBgmMute: () => void;
  setBgmVolume: (volume: number) => void;
  toggleSfx: () => void;
  setSfxVolume: (volume: number) => void;
  notifyUserInteraction: () => void;

  // Replay actions
  enterReplay: () => void;
  exitReplay: () => void;
  replayStepForward: () => void;
  replayStepBackward: () => void;
  replayJumpToStep: (step: number) => void;
  replayJumpToKeyFrame: (keyFrameIndex: number) => void;
  toggleReplayPlay: () => void;
  toggleReplayGodMode: () => void;
  setReplayViewerSeat: (seat: SeatIndex) => void;
}

const MODE_ORDER: readonly BgmPlayMode[] = ['sequence', 'single', 'shuffle'];

export const useGameStore = create<GameUIStore>((set, get) => {
  const audioManager = getAudioManager();

  remoteSession.subscribe((snapshot) => {
    set((state) => {
      const prevPhase = state.remoteSnapshot.view?.phase;
      const nextPhase = snapshot.view?.phase;
      const enteredRoundOver = prevPhase !== 'round_over' && nextPhase === 'round_over';

      if (snapshot.roomState?.roomCode) {
        syncRoomCodeInUrl(snapshot.roomState.roomCode);
      }

      return {
        remoteSnapshot: snapshot,
        settlementMinimized: enteredRoundOver ? false : state.settlementMinimized,
        selectedTile: null,
        hoveredTile: null,
      };
    });
  });

  remoteSession.subscribeAudioCues((cues) => {
    getAudioManager().handleAudioCues(cues);
  });

  audioManager.subscribe((audioSnapshot) => {
    set({ audioSnapshot });
  });

  return {
    route: readRouteFromLocation(),
    inviteRoomCode: readRoomCodeFromLocation(),

    remoteSnapshot: remoteSession.getSnapshot(),
    publicPresets: null,
    isBusy: false,

    audioSnapshot: audioManager.getSnapshot(),

    selectedTile: null,
    hoveredTile: null,
    settlementMinimized: false,

    replayController: null,
    replayStep: 0,
    isPlayingReplay: false,
    replayGodMode: true,
    replayViewerSeat: 0,

    navigate: (path) => {
      if (typeof window !== 'undefined') {
        window.history.pushState({}, '', path);
      }
      set({
        route: readRouteFromLocation(),
        inviteRoomCode: readRoomCodeFromLocation(),
      });
    },

    syncFromBrowserHistory: () => {
      set({
        route: readRouteFromLocation(),
        inviteRoomCode: readRoomCodeFromLocation(),
      });
    },

    loadPublicPresets: async () => {
      try {
        const payload = await fetchPublicPresets();
        set({ publicPresets: payload });
      } catch {
        // Fallback handled gracefully in UI
      }
    },

    loadPublicBgm: async () => {
      try {
        const payload = await fetchPublicBgm();
        getAudioManager().loadBgmTracks(payload.tracks);
      } catch {
        // Keep empty/existing tracks on error
      }
    },

    clearInviteRoomCode: () => {
      syncRoomCodeInUrl(null);
      set({ inviteRoomCode: null });
    },

    setSelectedTile: (tile) => set({ selectedTile: tile }),
    setHoveredTile: (tile) => set({ hoveredTile: tile }),
    setSettlementMinimized: (minimized) => set({ settlementMinimized: minimized }),

    setNickname: (nickname) => {
      remoteSession.setNickname(nickname);
    },

    createRoom: async (options) => {
      set({ isBusy: true });
      try {
        await remoteSession.createRoom(options);
      } finally {
        set({ isBusy: false });
      }
    },

    joinRoom: async (roomCode, nickname) => {
      set({ isBusy: true });
      try {
        await remoteSession.joinRoom(roomCode, nickname);
        set({ inviteRoomCode: null });
      } finally {
        set({ isBusy: false });
      }
    },

    reconnectRoom: async (roomCode, nickname) => {
      set({ isBusy: true });
      try {
        await remoteSession.reconnectRoom(roomCode, nickname);
        set({ inviteRoomCode: null });
      } finally {
        set({ isBusy: false });
      }
    },

    leaveRoom: async () => {
      set({
        isBusy: true,
        selectedTile: null,
        hoveredTile: null,
        settlementMinimized: false,
        replayController: null,
        replayStep: 0,
        isPlayingReplay: false,
      });
      try {
        await remoteSession.leaveRoom();
      } finally {
        syncRoomCodeInUrl(null);
        set({ isBusy: false, inviteRoomCode: null });
      }
    },

    updateConfig: async (config, presetId) => {
      await remoteSession.updateConfig(config, presetId);
    },

    addBot: async (seat) => {
      await remoteSession.addBot(seat);
    },

    fillBots: async () => {
      await remoteSession.fillBots();
    },

    removeBot: async (seat) => {
      await remoteSession.removeBot(seat);
    },

    startMatch: async () => {
      set({
        selectedTile: null,
        hoveredTile: null,
        settlementMinimized: false,
        replayController: null,
      });
      await remoteSession.startMatch();
    },

    nextRound: async () => {
      set({
        selectedTile: null,
        hoveredTile: null,
        settlementMinimized: false,
      });
      await remoteSession.nextRound();
    },

    restartMatch: async (mode) => {
      set({
        selectedTile: null,
        hoveredTile: null,
        settlementMinimized: false,
        replayController: null,
      });
      await remoteSession.restartMatch(mode);
    },

    takeoverSeat: async (seat) => {
      await remoteSession.takeoverSeat(seat);
    },

    submitAction: async (action) => {
      set({ selectedTile: null, hoveredTile: null });
      await remoteSession.submitAction(action);
    },

    selectXiaPao: async (pao) => {
      const seat = get().remoteSnapshot.mySeat ?? get().remoteSnapshot.view?.viewerSeat ?? 0;
      await remoteSession.submitAction({
        type: 'select_xiapao',
        seat,
        pao,
      });
    },

    discardTile: async (tile) => {
      const seat = get().remoteSnapshot.mySeat ?? get().remoteSnapshot.view?.viewerSeat ?? 0;
      set({ selectedTile: null, hoveredTile: null });
      await remoteSession.submitAction({
        type: 'discard',
        seat,
        tile,
      });
    },

    toggleGodMode: async () => {
      const snap = get().remoteSnapshot;
      if (!snap.roomState?.godModeAllowed) return;
      const current = snap.view?.godMode ?? false;
      await remoteSession.setGodMode(!current);
    },

    clearError: () => {
      remoteSession.clearError();
    },

    // Audio controls
    toggleBgmPlay: () => {
      void getAudioManager().bgm.togglePlay();
    },

    prevBgm: () => {
      void getAudioManager().bgm.prev();
    },

    nextBgm: () => {
      void getAudioManager().bgm.next();
    },

    seekBgm: (timeSeconds) => {
      getAudioManager().bgm.seek(timeSeconds);
    },

    cycleBgmMode: () => {
      const mgr = getAudioManager();
      const cur = mgr.getSnapshot().bgm.mode;
      const idx = MODE_ORDER.indexOf(cur);
      const next = MODE_ORDER[(idx + 1) % MODE_ORDER.length];
      mgr.setBgmMode(next);
    },

    toggleBgmMute: () => {
      const mgr = getAudioManager();
      mgr.setBgmMuted(!mgr.getSnapshot().bgm.muted);
    },

    setBgmVolume: (volume) => {
      getAudioManager().setBgmVolume(volume);
    },

    toggleSfx: () => {
      const mgr = getAudioManager();
      mgr.setSfxEnabled(!mgr.getSnapshot().preferences.sfxEnabled);
    },

    setSfxVolume: (volume) => {
      getAudioManager().setSfxVolume(volume);
    },

    notifyUserInteraction: () => {
      getAudioManager().notifyUserInteraction();
    },

    // Replay
    enterReplay: () => {
      const snap = get().remoteSnapshot;
      const record = snap.latestReplay;
      if (!record) return;
      const controller = remoteSession.createReplayController(record);
      set({
        replayController: controller,
        replayStep: controller.currentStep,
        isPlayingReplay: false,
        replayGodMode: true,
        replayViewerSeat: snap.mySeat ?? 0,
      });
    },

    exitReplay: () => {
      set({
        replayController: null,
        replayStep: 0,
        isPlayingReplay: false,
      });
    },

    replayStepForward: () => {
      const controller = get().replayController;
      if (!controller) return;
      const nextStep = controller.stepForward();
      set((state) => ({
        replayStep: nextStep,
        isPlayingReplay: nextStep >= controller.totalSteps ? false : state.isPlayingReplay,
      }));
    },

    replayStepBackward: () => {
      const controller = get().replayController;
      if (!controller) return;
      const nextStep = controller.stepBackward();
      set({ replayStep: nextStep, isPlayingReplay: false });
    },

    replayJumpToStep: (step) => {
      const controller = get().replayController;
      if (!controller) return;
      const nextStep = controller.jumpToStep(step);
      set({ replayStep: nextStep, isPlayingReplay: false });
    },

    replayJumpToKeyFrame: (keyFrameIndex) => {
      const controller = get().replayController;
      if (!controller) return;
      const nextStep = controller.jumpToKeyFrame(keyFrameIndex);
      set({ replayStep: nextStep, isPlayingReplay: false });
    },

    toggleReplayPlay: () => {
      const { replayController, replayStep, isPlayingReplay } = get();
      if (!replayController) return;
      if (!isPlayingReplay && replayStep >= replayController.totalSteps) {
        const resetStep = replayController.jumpToStep(0);
        set({ replayStep: resetStep, isPlayingReplay: true });
        return;
      }
      set({ isPlayingReplay: !isPlayingReplay });
    },

    toggleReplayGodMode: () => {
      set((state) => ({ replayGodMode: !state.replayGodMode }));
    },

    setReplayViewerSeat: (seat) => {
      set({ replayViewerSeat: seat });
    },
  };
});
