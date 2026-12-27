import React, { useEffect } from 'react';
import { AdminPage } from './ui/admin/AdminPage';
import {
  SfxToggleButton,
  TableMusicControls,
} from './ui/components/AudioControlBar';
import { ReplayControls } from './ui/components/ReplayControls';
import { SettlementModal } from './ui/components/SettlementModal';
import { TableBoard } from './ui/components/TableBoard';
import { XiaPaoModal } from './ui/components/XiaPaoModal';
import { LobbyView } from './ui/lobby/LobbyView';
import { WaitingRoom } from './ui/lobby/WaitingRoom';
import { useGameStore } from './ui/store/useGameStore';

export const App: React.FC = () => {
  const route = useGameStore((s) => s.route);
  const inviteRoomCode = useGameStore((s) => s.inviteRoomCode);
  const remoteSnapshot = useGameStore((s) => s.remoteSnapshot);
  const publicPresets = useGameStore((s) => s.publicPresets);
  const isBusy = useGameStore((s) => s.isBusy);
  const audioSnapshot = useGameStore((s) => s.audioSnapshot);

  const selectedTile = useGameStore((s) => s.selectedTile);
  const hoveredTile = useGameStore((s) => s.hoveredTile);
  const settlementMinimized = useGameStore((s) => s.settlementMinimized);

  const replayController = useGameStore((s) => s.replayController);
  const replayStep = useGameStore((s) => s.replayStep);
  const isPlayingReplay = useGameStore((s) => s.isPlayingReplay);
  const replayGodMode = useGameStore((s) => s.replayGodMode);
  const replayViewerSeat = useGameStore((s) => s.replayViewerSeat);

  const navigate = useGameStore((s) => s.navigate);
  const syncFromBrowserHistory = useGameStore((s) => s.syncFromBrowserHistory);
  const loadPublicPresets = useGameStore((s) => s.loadPublicPresets);
  const loadPublicBgm = useGameStore((s) => s.loadPublicBgm);
  const clearInviteRoomCode = useGameStore((s) => s.clearInviteRoomCode);

  const setSelectedTile = useGameStore((s) => s.setSelectedTile);
  const setHoveredTile = useGameStore((s) => s.setHoveredTile);
  const setSettlementMinimized = useGameStore((s) => s.setSettlementMinimized);

  const setNickname = useGameStore((s) => s.setNickname);
  const createRoom = useGameStore((s) => s.createRoom);
  const joinRoom = useGameStore((s) => s.joinRoom);
  const leaveRoom = useGameStore((s) => s.leaveRoom);
  const updateConfig = useGameStore((s) => s.updateConfig);
  const addBot = useGameStore((s) => s.addBot);
  const fillBots = useGameStore((s) => s.fillBots);
  const removeBot = useGameStore((s) => s.removeBot);
  const startMatch = useGameStore((s) => s.startMatch);
  const nextRound = useGameStore((s) => s.nextRound);
  const restartMatch = useGameStore((s) => s.restartMatch);
  const takeoverSeat = useGameStore((s) => s.takeoverSeat);
  const submitAction = useGameStore((s) => s.submitAction);
  const selectXiaPao = useGameStore((s) => s.selectXiaPao);
  const discardTile = useGameStore((s) => s.discardTile);
  const toggleGodMode = useGameStore((s) => s.toggleGodMode);
  const clearError = useGameStore((s) => s.clearError);

  const toggleBgmPlay = useGameStore((s) => s.toggleBgmPlay);
  const prevBgm = useGameStore((s) => s.prevBgm);
  const nextBgm = useGameStore((s) => s.nextBgm);
  const seekBgm = useGameStore((s) => s.seekBgm);
  const cycleBgmMode = useGameStore((s) => s.cycleBgmMode);
  const toggleBgmMute = useGameStore((s) => s.toggleBgmMute);
  const setBgmVolume = useGameStore((s) => s.setBgmVolume);
  const toggleSfx = useGameStore((s) => s.toggleSfx);
  const setSfxVolume = useGameStore((s) => s.setSfxVolume);
  const notifyUserInteraction = useGameStore((s) => s.notifyUserInteraction);

  const enterReplay = useGameStore((s) => s.enterReplay);
  const exitReplay = useGameStore((s) => s.exitReplay);
  const replayStepForward = useGameStore((s) => s.replayStepForward);
  const replayStepBackward = useGameStore((s) => s.replayStepBackward);
  const replayJumpToStep = useGameStore((s) => s.replayJumpToStep);
  const replayJumpToKeyFrame = useGameStore((s) => s.replayJumpToKeyFrame);
  const toggleReplayPlay = useGameStore((s) => s.toggleReplayPlay);
  const toggleReplayGodMode = useGameStore((s) => s.toggleReplayGodMode);
  const setReplayViewerSeat = useGameStore((s) => s.setReplayViewerSeat);

  // Sync browser history navigation & bootstrap public presets + BGM
  useEffect(() => {
    void loadPublicPresets();
    void loadPublicBgm();

    const onPopState = () => syncFromBrowserHistory();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [loadPublicPresets, loadPublicBgm, syncFromBrowserHistory]);

  // First user interaction unlocks browser Autoplay Policy & Web Audio API
  useEffect(() => {
    const handleInteract = () => {
      notifyUserInteraction();
    };
    window.addEventListener('pointerdown', handleInteract, { passive: true });
    window.addEventListener('keydown', handleInteract, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleInteract);
      window.removeEventListener('keydown', handleInteract);
    };
  }, [notifyUserInteraction]);

  // Auto-play timer for Replay mode
  useEffect(() => {
    if (!replayController || !isPlayingReplay) return;
    const timer = window.setInterval(() => {
      replayStepForward();
    }, 650);
    return () => window.clearInterval(timer);
  }, [replayController, isPlayingReplay, replayStepForward]);

  const {
    connectionState,
    nickname,
    roomState,
    mySeat,
    view,
    matchSummary,
    latestReplay,
    isAiThinking,
    lastError,
  } = remoteSnapshot;

  const seatNames: readonly [string, string, string, string] | undefined = roomState
    ? [
        roomState.seats[0].name ?? '东家',
        roomState.seats[1].name ?? '南家',
        roomState.seats[2].name ?? '西家',
        roomState.seats[3].name ?? '北家',
      ]
    : undefined;

  // 1. Admin Console (/admin)
  if (route === 'admin') {
    return (
      <AdminPage
        onBackToLobby={() => navigate('/')}
        onPublicDataChanged={() => {
          void loadPublicPresets();
          void loadPublicBgm();
        }}
      />
    );
  }

  // 2. Replay View (independent per player)
  if (replayController) {
    void replayStep;
    const replayView = replayController.getView(replayViewerSeat, replayGodMode);

    return (
      <div className="h-screen w-full flex flex-col overflow-hidden">
        <div className="flex-1 min-h-0">
          <TableBoard
            view={replayView}
            roomState={roomState}
            mySeat={mySeat}
            isReplayMode
            selectedTile={null}
            hoveredTile={null}
          />
        </div>
        <ReplayControls
          currentStep={replayStep}
          totalSteps={replayController.totalSteps}
          isPlaying={isPlayingReplay}
          godMode={replayGodMode}
          viewerSeat={replayViewerSeat}
          seatNames={seatNames}
          keyFrames={replayController.keyFrames}
          onStepBackward={replayStepBackward}
          onStepForward={replayStepForward}
          onTogglePlay={toggleReplayPlay}
          onJumpToStep={replayJumpToStep}
          onJumpToKeyFrame={replayJumpToKeyFrame}
          onToggleGodMode={toggleReplayGodMode}
          onChangeViewerSeat={setReplayViewerSeat}
          onExitReplay={exitReplay}
        />
      </div>
    );
  }

  // 3. Minimalist Private Lobby (no active room)
  if (!roomState || mySeat === null) {
    return (
      <LobbyView
        nickname={nickname}
        inviteRoomCode={inviteRoomCode}
        connectionState={connectionState}
        isBusy={isBusy}
        lastError={lastError}
        publicPresets={publicPresets}
        audioSnapshot={audioSnapshot}
        musicControlSlot={
          <TableMusicControls
            bgm={audioSnapshot.bgm}
            onPrevBgm={prevBgm}
            onToggleBgmPlay={toggleBgmPlay}
            onNextBgm={nextBgm}
            onSeekBgm={seekBgm}
            onToggleBgmMute={toggleBgmMute}
            onChangeBgmVolume={setBgmVolume}
          />
        }
        onChangeNickname={setNickname}
        onCreateRoom={createRoom}
        onJoinRoom={joinRoom}
        onClearError={clearError}
        onClearInvite={clearInviteRoomCode}
        onOpenAdmin={() => navigate('/admin')}
        onAudioToggleBgmPlay={toggleBgmPlay}
        onAudioPrevBgm={prevBgm}
        onAudioNextBgm={nextBgm}
        onAudioCycleBgmMode={cycleBgmMode}
        onAudioToggleBgmMute={toggleBgmMute}
        onAudioChangeBgmVolume={setBgmVolume}
        onAudioToggleSfx={toggleSfx}
        onAudioChangeSfxVolume={setSfxVolume}
        onAudioUnlockAutoplay={notifyUserInteraction}
      />
    );
  }

  // 4. Waiting Room (before match starts or after returning to waiting)
  if (roomState.phase === 'waiting' || !view) {
    return (
      <WaitingRoom
        roomState={roomState}
        mySeat={mySeat}
        publicPresets={publicPresets}
        lastError={lastError}
        audioSnapshot={audioSnapshot}
        onUpdateConfig={updateConfig}
        onAddBot={addBot}
        onFillBots={fillBots}
        onRemoveBot={removeBot}
        onStartMatch={startMatch}
        onLeaveRoom={leaveRoom}
        onClearError={clearError}
        onOpenAdmin={() => navigate('/admin')}
        onAudioToggleBgmPlay={toggleBgmPlay}
        onAudioPrevBgm={prevBgm}
        onAudioNextBgm={nextBgm}
        onAudioCycleBgmMode={cycleBgmMode}
        onAudioToggleBgmMute={toggleBgmMute}
        onAudioChangeBgmVolume={setBgmVolume}
        onAudioToggleSfx={toggleSfx}
        onAudioChangeSfxVolume={setSfxVolume}
        onAudioUnlockAutoplay={notifyUserInteraction}
      />
    );
  }

  // 5. Active Online Table View (+ XiaPaoModal / SettlementModal)
  const isHost = mySeat === roomState.hostSeat;
  const needsXiaPao =
    view.phase === 'xiapao' && view.players[view.viewerSeat].xiapao === null;

  const showSettlement =
    view.phase === 'round_over' &&
    view.settlement !== null &&
    matchSummary !== null &&
    !settlementMinimized;

  const dealerName = roomState.seats[view.dealerSeat]?.name ?? undefined;

  return (
    <div className="relative h-screen w-full overflow-hidden">
      <TableBoard
        view={view}
        roomState={roomState}
        mySeat={mySeat}
        godModeAllowed={roomState.godModeAllowed}
        isAiThinking={isAiThinking}
        selectedTile={selectedTile}
        hoveredTile={hoveredTile}
        audioControlSlot={
          <SfxToggleButton
            enabled={audioSnapshot.preferences.sfxEnabled}
            onToggle={toggleSfx}
          />
        }
        musicControlSlot={
          <TableMusicControls
            bgm={audioSnapshot.bgm}
            onPrevBgm={prevBgm}
            onToggleBgmPlay={toggleBgmPlay}
            onNextBgm={nextBgm}
            onSeekBgm={seekBgm}
            onToggleBgmMute={toggleBgmMute}
            onChangeBgmVolume={setBgmVolume}
          />
        }
        onSelectTile={setSelectedTile}
        onHoverTile={setHoveredTile}
        onDiscardTile={(tile) => void discardTile(tile)}
        onAction={(action) => void submitAction(action)}
        onToggleGodMode={roomState.godModeAllowed ? () => void toggleGodMode() : undefined}
        onTakeoverSeat={(seat) => void takeoverSeat(seat)}
        onLeaveRoom={() => void leaveRoom()}
        onOpenSettlement={() => setSettlementMinimized(false)}
      />

      {/* Reconnecting / Error Floating Banner */}
      {(connectionState === 'reconnecting' || lastError) && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2 rounded-xl bg-slate-950/95 border border-amber-400/60 shadow-2xl text-xs">
          {connectionState === 'reconnecting' ? (
            <span className="text-amber-200 font-semibold">
              网络已断开，正在尝试自动重连回到房间 {roomState.roomCode}...
            </span>
          ) : (
            lastError && (
              <>
                <span className="text-rose-200 font-medium">{lastError.message}</span>
                <button
                  type="button"
                  onClick={clearError}
                  className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                >
                  关闭
                </button>
              </>
            )
          )}
        </div>
      )}

      {needsXiaPao && (
        <XiaPaoModal
          roundIndex={view.roundIndex}
          dealerSeat={view.dealerSeat}
          dealerName={dealerName}
          viewerSeat={view.viewerSeat}
          maxXiaPao={view.config.maxXiaPao}
          onSelect={(pao) => void selectXiaPao(pao)}
        />
      )}

      {showSettlement && view.settlement && matchSummary && (
        <SettlementModal
          roundIndex={view.roundIndex}
          settlement={view.settlement}
          hunKind={view.hunKind}
          config={view.config}
          prevalentWind={view.prevalentWind}
          seatWinds={[
            view.players[0].wind,
            view.players[1].wind,
            view.players[2].wind,
            view.players[3].wind,
          ]}
          matchSummary={matchSummary}
          latestReplay={latestReplay}
          seatNames={seatNames}
          isHost={isHost}
          onNextRound={() => void nextRound()}
          onRematch={() => void restartMatch('rematch')}
          onBackToWaiting={() => void restartMatch('back_to_waiting')}
          onEnterReplay={enterReplay}
          onResetToSetup={() => void leaveRoom()}
          onInspectBoard={() => setSettlementMinimized(true)}
        />
      )}
    </div>
  );
};

export default App;
