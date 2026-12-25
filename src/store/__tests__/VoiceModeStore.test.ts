import {Platform} from 'react-native';
import {runInAction} from 'mobx';
import {makePersistable} from 'mobx-persist-store';

import {mockASRStore} from '../../../__mocks__/stores/asrStore';
import {mockModelStore} from '../../../__mocks__/stores/modelStore';

jest.mock('../ModelStore', () => ({
  modelStore: require('../../../__mocks__/stores/modelStore').mockModelStore,
}));

import {
  VoiceModeStore,
  voiceEntitlement,
  voiceModeStore,
} from '../VoiceModeStore';

describe('VoiceModeStore', () => {
  const defaultSource = voiceEntitlement.source;

  afterEach(() => {
    voiceEntitlement.register(defaultSource);
    voiceModeStore.setUnlockOverride(null);
    runInAction(() => {
      voiceModeStore.userVoiceModeOverride = null;
    });
    (global as any).__DEV__ = true;
    (global as any).__E2E__ = true;
  });

  it.each([
    ['android', 'flagship', true],
    ['android', 'high', true],
    ['android', 'mid', false],
    ['android', 'low', false],
    ['ios', 'flagship', true],
    ['ios', 'high', true],
    ['ios', 'mid', true],
    ['ios', 'low', false],
    ['ios', null, false],
  ] as const)('%s, device tier %s → supported %s', (os, tier, supported) => {
    const platform = Platform.OS;
    Platform.OS = os;
    runInAction(() => {
      mockModelStore.deviceTier = tier;
    });
    expect(voiceModeStore.supported).toBe(supported);
    Platform.OS = platform;
  });

  it.each([
    ['low', true, true],
    ['high', false, false],
    ['low', null, false],
    ['high', null, true],
  ] as const)(
    'Android tier %s with the Settings override %s → supported %s',
    (tier, override, supported) => {
      const platform = Platform.OS;
      Platform.OS = 'android';
      runInAction(() => {
        mockModelStore.deviceTier = tier;
      });
      if (override !== null) {
        voiceModeStore.setUserVoiceModeOverride(override);
      }
      expect(voiceModeStore.supported).toBe(supported);
      expect(voiceModeStore.deviceSupported).toBe(tier === 'high');
      Platform.OS = platform;
    },
  );

  it("keeps dictation's own, narrower gate", () => {
    const platform = Platform.OS;
    Platform.OS = 'ios';
    runInAction(() => {
      mockModelStore.deviceTier = 'mid';
    });
    expect(voiceModeStore.supported).toBe(true);
    expect(mockASRStore.deviceSupported).toBe(false);
    Platform.OS = platform;
  });

  it('the dev override unlocks the default source', () => {
    voiceModeStore.setUnlockOverride(true);
    expect(voiceModeStore.isUnlocked).toBe(true);
  });

  it('a registered source decides, and its paywall opens', () => {
    const source = {isUnlocked: () => true, openPaywall: jest.fn()};
    voiceEntitlement.register(source);

    expect(voiceModeStore.isUnlocked).toBe(true);
    const onUnlocked = jest.fn();
    voiceEntitlement.source.openPaywall({onUnlocked});
    expect(source.openPaywall).toHaveBeenCalledWith({onUnlocked});
  });

  it('is unlocked by default (Plus removed)', () => {
    expect(voiceModeStore.isUnlocked).toBe(true);
  });

  describe('in an ungated build', () => {
    beforeEach(() => {
      (global as any).__PLUS_STORE_GATE__ = false;
    });

    afterEach(() => {
      (global as any).__PLUS_STORE_GATE__ = true;
    });

    it('is unlocked without a purchase', () => {
      expect(voiceModeStore.isUnlocked).toBe(true);
    });

    it('the unlock override still locks', () => {
      voiceModeStore.setUnlockOverride(false);
      expect(voiceModeStore.isUnlocked).toBe(false);
    });

    it.each([
      ['low', null, false],
      ['low', true, true],
      ['high', null, true],
      ['high', false, false],
    ] as const)(
      'keeps the device gate: Android tier %s with the Settings override %s → supported %s',
      (tier, override, supported) => {
        const platform = Platform.OS;
        Platform.OS = 'android';
        runInAction(() => {
          mockModelStore.deviceTier = tier;
        });
        if (override !== null) {
          voiceModeStore.setUserVoiceModeOverride(override);
        }
        expect(voiceModeStore.supported).toBe(supported);
        Platform.OS = platform;
      },
    );
  });

  it('persists the Settings override, voice offload, audio mode, and EarPods flags, and unlock only in E2E builds', () => {
    (global as any).__DEV__ = true;
    (global as any).__E2E__ = false;
    const dev = new VoiceModeStore();
    expect(makePersistable).toHaveBeenCalledWith(
      dev,
      expect.objectContaining({
        properties: [
          'userVoiceModeOverride',
          'useAutoReleaseVoice',
          'earpodsTriggerEnabled',
          'bikeDisplayName',
          'autoRequestPhoneMode',
          'voiceAudioMode',
          'useA2DPForDockedTTS',
        ],
      }),
    );

    (global as any).__E2E__ = true;
    const e2e = new VoiceModeStore();
    expect(makePersistable).toHaveBeenCalledWith(
      e2e,
      expect.objectContaining({
        properties: [
          'userVoiceModeOverride',
          'useAutoReleaseVoice',
          'earpodsTriggerEnabled',
          'bikeDisplayName',
          'autoRequestPhoneMode',
          'voiceAudioMode',
          'useA2DPForDockedTTS',
          'unlockOverride',
        ],
      }),
    );
  });

  it('defaults audio mode to automatic with A2DP TTS enabled and tracks coordinator state', () => {
    const store = new VoiceModeStore();
    expect(store.voiceAudioMode).toBe('automatic');
    expect(store.useA2DPForDockedTTS).toBe(true);
    expect(store.coordinatorState).toBe('idle');
    expect(store.activeAudioPipeline).toBeNull();

    store.setVoiceAudioMode('callKitHFP');
    expect(store.voiceAudioMode).toBe('callKitHFP');

    store.setUseA2DPForDockedTTS(false);
    expect(store.useA2DPForDockedTTS).toBe(false);

    store.setCoordinatorState('listening', 'callKitHFP');
    expect(store.coordinatorState).toBe('listening');
    expect(store.activeAudioPipeline).toBe('callKitHFP');

    store.setCoordinatorState('idle', null);
    expect(store.coordinatorState).toBe('idle');
    expect(store.activeAudioPipeline).toBeNull();
  });

  it('defaults voice auto-release to enabled and respects both the toggle and holds', () => {
    const store = new VoiceModeStore();
    expect(store.useAutoReleaseVoice).toBe(true);
    expect(store.isVoiceAutoReleaseEnabled).toBe(true);

    store.updateUseAutoReleaseVoice(false);
    expect(store.isVoiceAutoReleaseEnabled).toBe(false);

    store.updateUseAutoReleaseVoice(true);
    expect(store.isVoiceAutoReleaseEnabled).toBe(true);

    store.disableAutoRelease('ble-polling');
    expect(store.isVoiceAutoReleaseEnabled).toBe(false);

    store.enableAutoRelease('ble-polling');
    expect(store.isVoiceAutoReleaseEnabled).toBe(true);
  });

  it('reports open and full-view states that change only when a session opens, closes or collapses', () => {
    const store = new VoiceModeStore();
    expect([store.isOpen, store.isFullViewOpen]).toEqual([false, false]);
    store.setPhase('listening');
    expect([store.isOpen, store.isFullViewOpen]).toEqual([true, true]);
    store.setPresentation('bar');
    expect([store.isOpen, store.isFullViewOpen]).toEqual([true, false]);
  });

  it('closing resets mute, presentation and the error', () => {
    const store = new VoiceModeStore();
    store.setPhase('listening');
    store.setMicMuted(true);
    store.setPresentation('bar');
    store.setLastError('reply_failed');

    store.setPhase('closed');

    expect(store.micMuted).toBe(false);
    expect(store.presentation).toBe('full');
    expect(store.lastError).toBeNull();
  });

  it('a phase change clears the error; the same phase keeps it', () => {
    const store = new VoiceModeStore();
    store.setPhase('listening');
    store.setLastError('transcribe_failed');
    store.setPhase('listening');
    expect(store.lastError).toBe('transcribe_failed');
    store.setPhase('transcribing');
    expect(store.lastError).toBeNull();
  });
});
