import { createAudioManager, type AudioManager } from '../../audio';

let activeAudioManager: AudioManager | null = null;

export function getAudioManager(): AudioManager {
  if (!activeAudioManager) {
    activeAudioManager = createAudioManager();
  }
  return activeAudioManager;
}

export function setAudioManager(manager: AudioManager): void {
  activeAudioManager = manager;
}
