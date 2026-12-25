import {makeAutoObservable, runInAction} from 'mobx';

import {Platform} from 'react-native';

import {voiceModeDeviceSupported} from '../../src/services/voice/deviceGate';

import {mockModelStore} from './modelStore';

type VoicePhase =
  | 'closed'
  | 'starting'
  | 'listening'
  | 'transcribing'
  | 'thinking'
  | 'speaking';
type VoiceEntitlementSource = {
  isUnlocked(): boolean;
  openPaywall(opts: {onUnlocked: () => void}): void;
};
type VoiceError = 'transcribe_failed' | 'reply_failed' | 'speech_failed';

class MockVoiceModeStore {
  phase: VoicePhase = 'closed';
  micMuted = false;
  ride: 'off' | 'warming' | 'waiting' | 'command' = 'off';

  setRide(state: MockVoiceModeStore['ride']) {
    this.ride = state;
  }
  presentation: 'full' | 'bar' = 'full';
  lastError: VoiceError | null = null;
  unlockOverride: boolean | null = null;
  userVoiceModeOverride: boolean | null = null;
  useAutoReleaseVoice: boolean = true;
  earpodsTriggerEnabled: boolean = true;
  bikeDisplayName: string = 'CB350RS';
  autoRequestPhoneMode: boolean = false;
  voiceAudioMode: 'callKitHFP' | 'directDocked' | 'automatic' = 'automatic';
  useA2DPForDockedTTS: boolean = true;
  coordinatorState:
    | 'idle'
    | 'activating'
    | 'listening'
    | 'thinking'
    | 'speaking'
    | 'ending' = 'idle';
  activeAudioPipeline: 'callKitHFP' | 'directDocked' | null = null;
  private autoReleaseDisabledReasons = new Set<string>();

  setPhase: jest.Mock;
  setMicMuted: jest.Mock;
  setLastError: jest.Mock;
  setPresentation: jest.Mock;
  setUnlockOverride: jest.Mock;
  setUserVoiceModeOverride: jest.Mock;
  updateUseAutoReleaseVoice: jest.Mock;
  updateEarpodsTriggerEnabled: jest.Mock;
  setBikeDisplayName: jest.Mock;
  setAutoRequestPhoneMode: jest.Mock;
  setVoiceAudioMode: jest.Mock;
  setUseA2DPForDockedTTS: jest.Mock;
  setCoordinatorState: jest.Mock;
  disableAutoRelease: jest.Mock;
  enableAutoRelease: jest.Mock;

  constructor() {
    makeAutoObservable<this, 'autoReleaseDisabledReasons'>(this, {
      autoReleaseDisabledReasons: false,
      setPhase: false,
      setMicMuted: false,
      setLastError: false,
      setPresentation: false,
      setUnlockOverride: false,
      setUserVoiceModeOverride: false,
      updateUseAutoReleaseVoice: false,
      updateEarpodsTriggerEnabled: false,
      setVoiceAudioMode: false,
      setUseA2DPForDockedTTS: false,
      setCoordinatorState: false,
      disableAutoRelease: false,
      enableAutoRelease: false,
    });
    this.setUserVoiceModeOverride = jest.fn((enabled: boolean) => {
      runInAction(() => {
        this.userVoiceModeOverride = enabled;
      });
    });
    this.updateUseAutoReleaseVoice = jest.fn((enabled: boolean) => {
      runInAction(() => {
        this.useAutoReleaseVoice = enabled;
      });
    });
    this.updateEarpodsTriggerEnabled = jest.fn((enabled: boolean) => {
      runInAction(() => {
        this.earpodsTriggerEnabled = enabled;
      });
    });
    this.setVoiceAudioMode = jest.fn(
      (mode: 'callKitHFP' | 'directDocked' | 'automatic') => {
        runInAction(() => {
          this.voiceAudioMode = mode;
        });
      },
    );
    this.setUseA2DPForDockedTTS = jest.fn((enabled: boolean) => {
      runInAction(() => {
        this.useA2DPForDockedTTS = enabled;
      });
    });
    this.setBikeDisplayName = jest.fn((name: string) => {
      runInAction(() => {
        this.bikeDisplayName = name.trim() || 'CB350RS';
      });
    });
    this.setAutoRequestPhoneMode = jest.fn((enabled: boolean) => {
      runInAction(() => {
        this.autoRequestPhoneMode = enabled;
      });
    });
    this.setCoordinatorState = jest.fn(
      (
        state: MockVoiceModeStore['coordinatorState'],
        pipeline: 'callKitHFP' | 'directDocked' | null = this
          .activeAudioPipeline,
      ) => {
        runInAction(() => {
          this.coordinatorState = state;
          this.activeAudioPipeline = state === 'idle' ? null : pipeline;
        });
      },
    );
    this.disableAutoRelease = jest.fn((reason: string) => {
      this.autoReleaseDisabledReasons.add(reason);
    });
    this.enableAutoRelease = jest.fn((reason: string) => {
      this.autoReleaseDisabledReasons.delete(reason);
    });
    this.setPhase = jest.fn((phase: VoicePhase) => {
      runInAction(() => {
        if (phase !== this.phase) {
          this.lastError = null;
        }
        this.phase = phase;
        if (phase === 'closed') {
          this.micMuted = false;
          this.presentation = 'full';
        }
      });
    });
    this.setMicMuted = jest.fn((muted: boolean) => {
      runInAction(() => {
        this.micMuted = muted;
      });
    });
    this.setLastError = jest.fn((error: VoiceError | null) => {
      runInAction(() => {
        this.lastError = error;
      });
    });
    this.setPresentation = jest.fn((presentation: 'full' | 'bar') => {
      runInAction(() => {
        this.presentation = presentation;
      });
    });
    this.setUnlockOverride = jest.fn((unlocked: boolean | null) => {
      runInAction(() => {
        this.unlockOverride = unlocked;
      });
    });
  }

  get deviceSupported(): boolean {
    return voiceModeDeviceSupported(mockModelStore.deviceTier, Platform.OS);
  }

  get supported(): boolean {
    return this.userVoiceModeOverride ?? this.deviceSupported;
  }

  get isOpen(): boolean {
    return this.phase !== 'closed';
  }

  get isFullViewOpen(): boolean {
    return this.phase !== 'closed' && this.presentation === 'full';
  }

  get isUnlocked(): boolean {
    return mockVoiceEntitlement.source.isUnlocked();
  }

  get isVoiceAutoReleaseEnabled(): boolean {
    return (
      this.useAutoReleaseVoice && this.autoReleaseDisabledReasons.size === 0
    );
  }

  reset() {
    runInAction(() => {
      this.phase = 'closed';
      this.ride = 'off';
      this.micMuted = false;
      this.presentation = 'full';
      this.lastError = null;
      this.unlockOverride = null;
      this.userVoiceModeOverride = null;
      this.useAutoReleaseVoice = true;
      this.earpodsTriggerEnabled = true;
      this.voiceAudioMode = 'automatic';
      this.useA2DPForDockedTTS = true;
      this.coordinatorState = 'idle';
      this.activeAudioPipeline = null;
      this.autoReleaseDisabledReasons.clear();
    });
  }
}

export const mockVoiceModeStore = new MockVoiceModeStore();

const defaultSource = {
  isUnlocked: () => mockVoiceModeStore.unlockOverride ?? true,
  openPaywall: jest.fn(),
};

export const mockVoiceEntitlement = {
  source: defaultSource as VoiceEntitlementSource,
  register: jest.fn((source: VoiceEntitlementSource) => {
    mockVoiceEntitlement.source = source;
  }),
  defaultSource,
};
