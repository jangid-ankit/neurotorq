import {Platform} from 'react-native';

import {makeAutoObservable} from 'mobx';
import {makePersistable} from 'mobx-persist-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {VoiceEntitlement, voiceModeDeviceSupported} from '../services/voice';

import {modelStore} from './ModelStore';

export type VoicePhase =
  | 'closed'
  | 'starting'
  | 'listening'
  | 'transcribing'
  | 'thinking'
  | 'speaking';

export type VoiceError = 'transcribe_failed' | 'reply_failed' | 'speech_failed';

export type VoicePresentation = 'full' | 'bar';

/**
 * Explicit audio session pipeline selection for on-demand Ride Voice.
 * - `callKitHFP`: Always use CallKit + HFP (works locked in pocket or unlocked).
 * - `directDocked`: Always use Direct AVAudioSession (foreground/mounted; A2DP TTS).
 * - `automatic`: Resolve at ENT tap time (active → directDocked, else callKitHFP).
 */
export type VoiceAudioMode = 'callKitHFP' | 'directDocked' | 'automatic';

export type ResolvedAudioPipeline = 'callKitHFP' | 'directDocked';

export type VoiceCoordinatorState =
  | 'idle'
  | 'activating'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'ending';

/**
 * State of the hands-free voice session in chat. `phase`, `micMuted` and
 * `lastError` are written only by `useVoiceMode`; the view and the bar
 * write `presentation`.
 */
export class VoiceModeStore {
  phase: VoicePhase = 'closed';
  micMuted = false;
  ride: 'off' | 'warming' | 'waiting' | 'command' = 'off';

  setRide(state: VoiceModeStore['ride']) {
    this.ride = state;
  }
  presentation: VoicePresentation = 'full';
  lastError: VoiceError | null = null;
  /** E2E builds only: forces the default entitlement either way. */
  unlockOverride: boolean | null = null;
  /** The Settings switch; null follows the device gate. */
  userVoiceModeOverride: boolean | null = null;
  /** Offload Whisper (ASR) and TTS engines on background/lock (default on). */
  useAutoReleaseVoice: boolean = true;
  /** Claim wired EarPods / headset play-pause button to trigger voice mode. */
  earpodsTriggerEnabled: boolean = true;
  /** User-configurable bike display name shown on daily riding controls. */
  bikeDisplayName: string = 'CB350RS';
  /** Automatically request Honda Phone mode once after tapping Connect. */
  autoRequestPhoneMode: boolean = false;
  /** Audio session mode for on-demand Ride Voice (resolved once per ENT tap). */
  voiceAudioMode: VoiceAudioMode = 'automatic';
  /** Switch Direct Docked sessions to .playback for A2DP TTS output. */
  useA2DPForDockedTTS: boolean = true;
  /** Live coordinator state reported by the native session layer. */
  coordinatorState: VoiceCoordinatorState = 'idle';
  /** Pipeline locked for the currently active turn (never changes mid-turn). */
  activeAudioPipeline: ResolvedAudioPipeline | null = null;
  private autoReleaseDisabledReasons = new Set<string>();

  constructor() {
    makeAutoObservable<this, 'autoReleaseDisabledReasons'>(
      this,
      {autoReleaseDisabledReasons: false},
      {autoBind: true},
    );
    makePersistable(this, {
      name: 'VoiceModeStore',
      properties: __E2E__
        ? [
            'userVoiceModeOverride',
            'useAutoReleaseVoice',
            'earpodsTriggerEnabled',
            'bikeDisplayName',
            'autoRequestPhoneMode',
            'voiceAudioMode',
            'useA2DPForDockedTTS',
            'unlockOverride',
          ]
        : [
            'userVoiceModeOverride',
            'useAutoReleaseVoice',
            'earpodsTriggerEnabled',
            'bikeDisplayName',
            'autoRequestPhoneMode',
            'voiceAudioMode',
            'useA2DPForDockedTTS',
          ],
      storage: AsyncStorage,
    });
  }

  /** The device meets voice mode's own gate (wider than dictation's). */
  get deviceSupported(): boolean {
    return voiceModeDeviceSupported(modelStore.deviceTier, Platform.OS);
  }

  /** Voice mode is offered: the user's choice, else the device gate. */
  get supported(): boolean {
    return this.userVoiceModeOverride ?? this.deviceSupported;
  }

  /** A session is open; changes only when one starts or ends. */
  get isOpen(): boolean {
    return this.phase !== 'closed';
  }

  /** The full voice view covers the chat. */
  get isFullViewOpen(): boolean {
    return this.phase !== 'closed' && this.presentation === 'full';
  }

  get isUnlocked(): boolean {
    return voiceEntitlement.source.isUnlocked();
  }

  /** `useVoiceMode` only. */
  setPhase(phase: VoicePhase): void {
    if (phase !== this.phase) {
      this.lastError = null;
    }
    this.phase = phase;
    if (phase === 'closed') {
      this.micMuted = false;
      this.presentation = 'full';
    }
  }

  /** `useVoiceMode` only. */
  setMicMuted(muted: boolean): void {
    this.micMuted = muted;
  }

  /** `useVoiceMode` only. */
  setLastError(error: VoiceError | null): void {
    this.lastError = error;
  }

  setPresentation(presentation: VoicePresentation): void {
    this.presentation = presentation;
  }

  setUserVoiceModeOverride(enabled: boolean): void {
    this.userVoiceModeOverride = enabled;
  }

  updateUseAutoReleaseVoice(useAutoReleaseVoice: boolean): void {
    this.useAutoReleaseVoice = useAutoReleaseVoice;
  }

  updateEarpodsTriggerEnabled(enabled: boolean): void {
    this.earpodsTriggerEnabled = enabled;
  }

  setVoiceAudioMode(mode: VoiceAudioMode): void {
    this.voiceAudioMode = mode;
  }

  setBikeDisplayName(name: string): void {
    this.bikeDisplayName = name.trim() || 'CB350RS';
  }

  setAutoRequestPhoneMode(enabled: boolean): void {
    this.autoRequestPhoneMode = enabled;
  }

  setUseA2DPForDockedTTS(enabled: boolean): void {
    this.useA2DPForDockedTTS = enabled;
  }

  setCoordinatorState(
    state: VoiceCoordinatorState,
    pipeline: ResolvedAudioPipeline | null = this.activeAudioPipeline,
  ): void {
    this.coordinatorState = state;
    this.activeAudioPipeline = state === 'idle' ? null : pipeline;
  }

  disableAutoRelease(reason: string): void {
    this.autoReleaseDisabledReasons.add(reason);
  }

  enableAutoRelease(reason: string): void {
    this.autoReleaseDisabledReasons.delete(reason);
  }

  /** True when voice models (ASR/TTS) should offload on background. */
  get isVoiceAutoReleaseEnabled(): boolean {
    return (
      this.useAutoReleaseVoice && this.autoReleaseDisabledReasons.size === 0
    );
  }

  /** E2E drivers only. */
  setUnlockOverride(unlocked: boolean | null): void {
    this.unlockOverride = unlocked;
  }
}

export const voiceModeStore = new VoiceModeStore();

export const voiceEntitlement = new VoiceEntitlement({
  isUnlocked: () => voiceModeStore.unlockOverride ?? true,
  openPaywall: () => {},
});
