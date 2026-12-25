import {NativeEventEmitter, NativeModules, Platform} from 'react-native';

import type {VoiceAudioMode} from '../store/VoiceModeStore';

export type ResolvedAudioPipeline = 'callKitHFP' | 'directDocked';

export type NativeVoiceSessionState =
  | 'idle'
  | 'activating'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'ending';

export type VoiceSessionSnapshot = {
  state: NativeVoiceSessionState;
  mode: VoiceAudioMode;
  pipeline: ResolvedAudioPipeline | null;
  useA2DPForDockedTTS: boolean;
  appActive: boolean;
  inputs: string[];
  outputs: string[];
  reason?: string;
};

const nativeModule =
  Platform.OS === 'ios' ? NativeModules.VoiceSessionModule : null;
const emitter = nativeModule ? new NativeEventEmitter(nativeModule) : null;

export const voiceSession = {
  supported: Boolean(nativeModule?.beginTurn && nativeModule?.endTurn),

  getSnapshot(): Promise<VoiceSessionSnapshot | null> {
    if (!nativeModule?.getSnapshot) {
      return Promise.resolve(null);
    }
    return nativeModule.getSnapshot();
  },

  setAudioMode(mode: VoiceAudioMode): void {
    nativeModule?.setAudioMode?.(mode);
  },

  setUseA2DPForDockedTTS(enabled: boolean): void {
    nativeModule?.setUseA2DPForDockedTTS?.(enabled);
  },

  beginTurn(
    mode: VoiceAudioMode,
    useA2DPForDockedTTS: boolean,
  ): Promise<VoiceSessionSnapshot> {
    if (!nativeModule?.beginTurn) {
      return Promise.reject(new Error('VoiceSessionModule is not available'));
    }
    return nativeModule.beginTurn(mode, useA2DPForDockedTTS);
  },

  setPhase(phase: NativeVoiceSessionState): void {
    nativeModule?.setPhase?.(phase);
  },

  prepareForTTS(): Promise<VoiceSessionSnapshot | null> {
    if (!nativeModule?.prepareForTTS) {
      return Promise.resolve(null);
    }
    return nativeModule.prepareForTTS();
  },

  endTurn(reason = 'done'): void {
    nativeModule?.endTurn?.(reason);
  },

  observe(handler: (snapshot: VoiceSessionSnapshot) => void): () => void {
    const sub = emitter?.addListener('voiceSessionState', event =>
      handler(event as VoiceSessionSnapshot),
    );
    return () => sub?.remove();
  },

  onInterruption(handler: (reason: string) => void): () => void {
    const sub = emitter?.addListener('voiceSessionInterruption', event => {
      const reason = (event as {reason?: string} | null)?.reason ?? 'unknown';
      handler(reason);
    });
    return () => sub?.remove();
  },
};
