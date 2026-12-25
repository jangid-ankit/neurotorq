import {act, renderHook, waitFor} from '@testing-library/react-native';
import {AppState} from 'react-native';
import AudioRecord from '@fugood/react-native-audio-pcm-stream';
import {fromByteArray} from 'base64-js';

import {mockASRStore} from '../../../__mocks__/stores/asrStore';
import {mockModelStore} from '../../../__mocks__/stores/modelStore';
import {mockTTSStore} from '../../../__mocks__/stores/ttsStore';
import {mockVoiceModeStore} from '../../../__mocks__/stores/voiceModeStore';
import {chatSessionStore} from '../../store';
import {hondaBTU} from '../../native/hondaBTU';
import {voiceSession} from '../../native/voiceSession';
import type {VoiceEngine, VoiceTurnEvents} from '../../services/voice';
import {useVoiceMode} from '../useVoiceMode';

jest.mock('@fugood/react-native-audio-pcm-stream', () => ({
  __esModule: true,
  default: {
    init: jest.fn(() => Promise.resolve()),
    start: jest.fn(),
    stop: jest.fn(),
    on: jest.fn(),
  },
}));

jest.mock('@pocketpalai/react-native-speech', () => ({
  __esModule: true,
  default: {registerEngine: jest.fn(), getEngineSupport: jest.fn()},
  onAudioInterruption: jest.fn(() => ({remove: jest.fn()})),
}));

jest.mock('../../services/voice/cascadeEngine', () => ({
  CascadeVoiceEngine: jest.fn(),
}));

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (cb: () => (() => void) | void) => {
    const React = require('react');
    React.useEffect(() => cb(), [cb]);
  },
}));

jest.mock('../../services/memory', () => ({
  checkNow: jest.fn(async () => ({
    kind: 'unavailable',
    error: new Error('mock'),
  })),
  residentNow: jest.fn(() => ({})),
  withAdded: jest.fn(x => x),
  withTtsSwap: jest.fn(x => x),
}));

jest.mock('../../services/tts/voiceFiles', () => ({
  hasVoiceFile: jest.fn(async () => true),
}));

jest.mock('../../services/voice/readiness', () => ({
  isMicGranted: jest.fn(async () => true),
  isVoiceModeVoice: jest.fn(() => true),
  isVoiceModeVoiceReady: jest.fn(async () => true),
}));

jest.mock('../../utils/contextInitParamsVersions', () => ({
  isCpuOnlyContext: jest.fn(() => true),
}));

jest.mock('../../utils/keepAwake', () => ({
  acquireKeepAwake: jest.fn(() => jest.fn()),
}));

jest.mock('../../native/voiceSession', () => ({
  voiceSession: {
    supported: true,
    getSnapshot: jest.fn(async () => null),
    setAudioMode: jest.fn(),
    setUseA2DPForDockedTTS: jest.fn(),
    beginTurn: jest.fn(),
    setPhase: jest.fn(),
    prepareForTTS: jest.fn(async () => null),
    endTurn: jest.fn(),
    observe: jest.fn(() => jest.fn()),
    onInterruption: jest.fn(() => jest.fn()),
  },
}));

const loudChunk = () => {
  const buf = new Int16Array(800);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = i % 2 === 0 ? 12000 : -12000;
  }
  return fromByteArray(new Uint8Array(buf.buffer));
};

const silentChunk = () => fromByteArray(new Uint8Array(1600));

describe('useVoiceMode on-demand VoiceSessionCoordinator path', () => {
  let onEnt: ((ride?: boolean) => void) | null = null;
  let onPcm: ((chunk: string) => void) | null = null;
  let lastTurnEvents: VoiceTurnEvents | null = null;
  let finishTurn: ((outcome: 'answered' | 'interrupted') => void) | null = null;
  let engine: VoiceEngine;

  beforeEach(() => {
    jest.clearAllMocks();
    onEnt = null;
    onPcm = null;
    lastTurnEvents = null;
    finishTurn = null;
    mockVoiceModeStore.reset();
    mockASRStore.selectedTier = 'base';
    mockASRStore.downloadStates.base = 'ready';
    mockModelStore.models = [{id: 'm1', origin: 'local'} as any];
    mockModelStore.activeModelId = 'm1';
    mockModelStore.context = {id: 1, gpu: false} as any;
    mockModelStore.isContextLoading = false;
    mockModelStore.isStreaming = false;
    mockModelStore.appState = 'active';
    mockTTSStore.currentVoice = {id: 'v1', engine: 'kokoro'} as any;

    jest.spyOn(hondaBTU, 'onVoiceRequest').mockImplementation(cb => {
      onEnt = cb;
      return jest.fn();
    });
    jest.spyOn(hondaBTU, 'observe').mockReturnValue(jest.fn());
    jest.spyOn(hondaBTU, 'setRideActive').mockImplementation(() => {});

    (AudioRecord.on as jest.Mock).mockImplementation((_ev, cb) => {
      onPcm = cb;
      return {remove: jest.fn()};
    });

    (voiceSession.beginTurn as jest.Mock).mockResolvedValue({
      state: 'listening',
      mode: 'automatic',
      pipeline: 'callKitHFP',
      useA2DPForDockedTTS: true,
      appActive: false,
      inputs: ['BluetoothHFP'],
      outputs: ['BluetoothHFP'],
    });

    engine = {
      id: 'cascade',
      prepare: jest.fn(async () => {}),
      release: jest.fn(async () => {}),
      runTurn: jest.fn((_utt, _port, events) => {
        lastTurnEvents = events;
        return {
          done: new Promise(resolve => {
            finishTurn = resolve;
          }),
          interrupt: jest.fn(async () => {
            finishTurn?.('interrupted');
          }),
        };
      }),
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const enterRide = async () => {
    const port = {send: jest.fn(async () => {}), stop: jest.fn()};
    const hook = renderHook(() => useVoiceMode({port, engine}));
    await act(async () => {
      await hook.result.current.requestEntry({
        ride: true,
        openModelPicker: jest.fn(),
        focusInput: jest.fn(),
      });
    });
    return hook;
  };

  it('keeps the mic off while waiting for ENT (zero idle drain)', async () => {
    await enterRide();

    expect(mockVoiceModeStore.phase).toBe('listening');
    expect(mockVoiceModeStore.ride).toBe('waiting');
    expect(mockVoiceModeStore.coordinatorState).toBe('idle');
    expect(AudioRecord.init).not.toHaveBeenCalled();
    expect(AudioRecord.start).not.toHaveBeenCalled();
    expect(hondaBTU.setRideActive).not.toHaveBeenCalled();
  });

  it('activates VoiceSessionCoordinator on ENT, loops continuously across turns, closes on next ENT, and starts fresh after', async () => {
    await enterRide();

    mockVoiceModeStore.setVoiceAudioMode('callKitHFP');
    mockVoiceModeStore.setUseA2DPForDockedTTS(false);

    // 1st ENT press (single tap): starts a new conversation after double-tap window.
    await act(async () => {
      onEnt?.();
    });
    await waitFor(
      () => expect(voiceSession.beginTurn).toHaveBeenCalledTimes(1),
      {timeout: 2500},
    );

    expect(chatSessionStore.resetActiveSession).toHaveBeenCalledTimes(1);
    expect(voiceSession.beginTurn).toHaveBeenCalledWith('callKitHFP', false);
    expect(mockVoiceModeStore.ride).toBe('command');
    expect(mockVoiceModeStore.coordinatorState).toBe('listening');
    expect(mockVoiceModeStore.activeAudioPipeline).toBe('callKitHFP');
    expect(AudioRecord.start).toHaveBeenCalledTimes(1);

    // Emit voiced audio + trailing silence to trigger automatic endpoint.
    act(() => {
      for (let i = 0; i < 8; i++) {
        onPcm?.(loudChunk());
      }
      for (let i = 0; i < 14; i++) {
        onPcm?.(silentChunk());
      }
    });

    expect(AudioRecord.stop).toHaveBeenCalledTimes(1);
    expect(voiceSession.setPhase).toHaveBeenCalledWith('thinking');
    expect(lastTurnEvents?.beforeSpeak).toBeDefined();

    await act(async () => {
      await lastTurnEvents?.beforeSpeak?.();
    });
    expect(voiceSession.prepareForTTS).toHaveBeenCalledTimes(1);

    // Turn finishes: stays in the SAME conversation and reopens the mic.
    await act(async () => {
      finishTurn?.('answered');
    });

    expect(voiceSession.endTurn).not.toHaveBeenCalled();
    expect(chatSessionStore.resetActiveSession).toHaveBeenCalledTimes(1);
    expect(mockVoiceModeStore.ride).toBe('command');
    expect(mockVoiceModeStore.coordinatorState).toBe('listening');
    expect(voiceSession.setPhase).toHaveBeenCalledWith('listening');
    await waitFor(() => expect(AudioRecord.start).toHaveBeenCalledTimes(2));

    // 2nd ENT press while listening closes the conversation and releases audio.
    act(() => {
      onEnt?.();
    });

    expect(voiceSession.endTurn).toHaveBeenCalledWith('entClose');
    expect(mockVoiceModeStore.ride).toBe('waiting');
    expect(mockVoiceModeStore.coordinatorState).toBe('idle');

    // Simulate an active chat session so resetActiveSession triggers the
    // real MobX activeSessionId reaction (session-1 -> null).
    chatSessionStore.activeSessionId = 'session-1';
    const origReset = chatSessionStore.resetActiveSession;
    (chatSessionStore.resetActiveSession as jest.Mock).mockImplementation(
      () => {
        chatSessionStore.activeSessionId = null;
      },
    );

    // Single ENT press after closing starts a BRAND-NEW conversation WITHOUT
    // triggering disposeChatWatch to exit Ride Voice!
    await act(async () => {
      onEnt?.();
    });
    await waitFor(
      () =>
        expect(chatSessionStore.resetActiveSession).toHaveBeenCalledTimes(2),
      {timeout: 2500},
    );
    await waitFor(
      () => expect(chatSessionStore.resetActiveSession).toHaveBeenCalledTimes(2),
      {timeout: 2500},
    );

    expect(mockVoiceModeStore.phase).toBe('listening');
    expect(mockVoiceModeStore.ride).toBe('command');
    expect(mockVoiceModeStore.coordinatorState).toBe('listening');
    await waitFor(() => expect(AudioRecord.start).toHaveBeenCalledTimes(3));

    // Close again and double-tap ENT to RESUME the last session (no reset).
    act(() => {
      onEnt?.();
    });
    expect(mockVoiceModeStore.ride).toBe('waiting');
    chatSessionStore.activeSessionId = 'session-2';
    await act(async () => {
      onEnt?.();
      onEnt?.();
    });
    expect(chatSessionStore.resetActiveSession).toHaveBeenCalledTimes(2);
    expect(chatSessionStore.activeSessionId).toBe('session-2');
    expect(mockVoiceModeStore.ride).toBe('command');
    await waitFor(() => expect(AudioRecord.start).toHaveBeenCalledTimes(4));
    chatSessionStore.resetActiveSession = origReset;
  });

  it('stays armed in background and cancels cleanly when ENT fires during activation', async () => {
    let rejectBegin: ((err: Error) => void) | null = null;
    (voiceSession.beginTurn as jest.Mock).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectBegin = reject;
        }),
    );

    const listeners: ((state: string) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, cb) => {
      listeners.push(cb as (state: string) => void);
      return {remove: jest.fn()};
    });

    await enterRide();

    act(() => {
      listeners.forEach(cb => cb('background'));
    });
    expect(mockVoiceModeStore.phase).toBe('listening');

    // Double-tap starts immediately without waiting for the 1200ms single-tap timer.
    act(() => {
      onEnt?.();
      onEnt?.();
    });
    expect(mockVoiceModeStore.coordinatorState).toBe('activating');

    // ENT tap while activating cancels cleanly.
    act(() => {
      onEnt?.();
    });
    expect(voiceSession.endTurn).toHaveBeenCalledWith('ent_cancel_activating');
    expect(mockVoiceModeStore.ride).toBe('waiting');
    expect(mockVoiceModeStore.coordinatorState).toBe('idle');

    await act(async () => {
      rejectBegin?.(new Error('cancelled'));
    });
    expect(AudioRecord.start).not.toHaveBeenCalled();
  });

  it('returns to waiting cleanly if beginTurn fails (e.g. directDocked in background)', async () => {
    (voiceSession.beginTurn as jest.Mock).mockRejectedValueOnce(
      new Error('DIRECT_BACKGROUND_BLOCKED'),
    );

    await enterRide();

    await act(async () => {
      onEnt?.();
      onEnt?.();
    });

    expect(AudioRecord.start).not.toHaveBeenCalled();
    expect(mockVoiceModeStore.ride).toBe('waiting');
    expect(mockVoiceModeStore.coordinatorState).toBe('idle');
  });
});
