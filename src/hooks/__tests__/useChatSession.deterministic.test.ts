import {runInAction} from 'mobx';
import {act, renderHook} from '@testing-library/react-native';

import {chatSessionStore, modelStore, ttsStore} from '../../store';
import {whisperAsrEngine} from '../../services/asr';
import {ttsRuntime} from '../../services/tts';
import {CascadeVoiceEngine} from '../../services/voice/cascadeEngine';
import {useChatSession} from '../useChatSession';
import {textMessage} from '../../../jest/fixtures';
import {queryRecentRidesFromDb} from '../../telemetry/rideDatabase';

jest.mock('../../telemetry/TelemetryStore', () => ({
  telemetryStore: {
    liveSnapshot: {connected: true, latest: {rpm: 900}},
  },
}));
jest.mock('../../telemetry/rideDatabase', () => ({
  queryRecentRidesFromDb: jest.fn().mockResolvedValue([]),
}));
jest.mock('../../telemetry/powerTelemetryLog', () => ({
  appendPowerTelemetry: jest.fn().mockResolvedValue(undefined),
}));

describe('direct answers in voice mode', () => {
  const save = chatSessionStore.addMessageToCurrentSession as jest.Mock;
  const renderChat = () =>
    renderHook(() =>
      useChatSession({current: null}, textMessage.author, {id: 'assistant'}),
    );
  beforeEach(() => {
    jest.clearAllMocks();
    chatSessionStore.activeSessionId = 'session-1';
    ttsStore.setVoiceOutputActive(true);
    save.mockImplementation(async row => {
      row.id = row.author.id === 'assistant' ? 'saved-reply' : 'saved-question';
    });
  });
  afterEach(() => {
    save.mockResolvedValue(undefined);
    ttsStore.setVoiceOutputActive(false);
  });

  it.each(['What is my RPM?', 'Summarize my last 3 rides'])(
    'speaks %s once with the persisted ID',
    async text => {
      const {result} = renderChat();
      const onTurnCreated = jest.fn();
      await act(async () => {
        await result.current.handleSendPress(
          {type: 'text', text},
          {spoken: true, onTurnCreated},
        );
      });
      expect(save).toHaveBeenCalledTimes(2);
      const reply = save.mock.calls[1][0];
      expect(reply.metadata.spoken).toBe(true);
      expect(reply.metadata.neurotorqTier).toBe('deterministic');
      if (text.includes('RPM')) expect(reply.text).toContain('900');
      else expect(queryRecentRidesFromDb).toHaveBeenCalledWith(3);
      expect(onTurnCreated).toHaveBeenCalledWith('saved-reply');
      expect(ttsStore.onAssistantMessageStart).toHaveBeenCalledWith(
        'saved-reply',
      );
      expect(onTurnCreated.mock.invocationCallOrder[0]).toBeLessThan(
        (ttsStore.onAssistantMessageStart as jest.Mock).mock
          .invocationCallOrder[0],
      );
      expect(ttsStore.onAssistantMessageChunk).toHaveBeenCalledTimes(1);
      expect(ttsStore.onAssistantMessageChunk).toHaveBeenCalledWith(
        'saved-reply',
        reply.text,
      );
      expect(ttsStore.onAssistantMessageComplete).toHaveBeenCalledWith(
        'saved-reply',
        reply.text,
      );
      expect(modelStore.acquireGeneration).not.toHaveBeenCalled();
    },
  );

  it('keeps the cascade speaking until the saved text reply finishes', async () => {
    const {result} = renderChat();
    const engine = new CascadeVoiceEngine();
    const preload = jest
      .spyOn(whisperAsrEngine, 'preload')
      .mockResolvedValue(undefined);
    const asr = jest
      .spyOn(whisperAsrEngine, 'transcribe')
      .mockResolvedValue({text: 'RPM', language: 'en'});
    const acquire = jest
      .spyOn(ttsRuntime, 'acquire')
      .mockImplementation(async (_, fn) => fn());
    const sessions = chatSessionStore.sessions;
    const speechStarted = jest.fn();
    try {
      await engine.prepare('base');
      save.mockImplementation(async row => {
        row.id =
          row.author.id === 'assistant' ? 'saved-reply' : 'saved-question';
        if (row.id === 'saved-reply') {
          chatSessionStore.sessions = [
            {id: 'session-1', messages: [row]},
          ] as any;
        }
      });
      (ttsStore.onAssistantMessageStart as jest.Mock).mockImplementationOnce(
        id => {
          runInAction(() => {
            ttsStore.playbackState = {
              mode: 'streaming',
              messageId: id,
              handle: {} as any,
            };
            ttsStore.voiceSpeechStarted = id;
          });
        },
      );
      const turn = engine.runTurn(
        new Uint8Array(16000).fill(20),
        {
          send: async (text, onTurnCreated) => {
            await result.current.handleSendPress(
              {type: 'text', text},
              {spoken: true, onTurnCreated},
            );
          },
          stop: result.current.handleStopPress,
        },
        {transcribed: jest.fn(), speechStarted},
      );
      const finished = jest.fn();
      turn.done.then(finished);
      await new Promise(resolve => setImmediate(resolve));
      expect(speechStarted).toHaveBeenCalledTimes(1);
      expect(finished).not.toHaveBeenCalled();
      runInAction(() => {
        ttsStore.playbackState = {mode: 'idle'};
      });
      await expect(turn.done).resolves.toBe('answered');
    } finally {
      runInAction(() => {
        chatSessionStore.sessions = sessions;
        ttsStore.playbackState = {mode: 'idle'};
        ttsStore.voiceSpeechStarted = null;
      });
      preload.mockRestore();
      asr.mockRestore();
      acquire.mockRestore();
    }
  });

  it('respects disabled auto-speak for typed input', async () => {
    ttsStore.setVoiceOutputActive(false);
    const {result} = renderChat();
    await act(async () => {
      await result.current.handleSendPress({type: 'text', text: 'RPM'});
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(ttsStore.onAssistantMessageStart).not.toHaveBeenCalled();
    expect(ttsStore.onAssistantMessageComplete).not.toHaveBeenCalled();
  });

  it('does not start late playback after stop during persistence', async () => {
    const {result} = renderChat();
    save.mockResolvedValueOnce(undefined).mockImplementationOnce(async row => {
      row.id = 'saved-reply';
      await result.current.handleStopPress();
    });
    await act(async () => {
      await result.current.handleSendPress(
        {type: 'text', text: 'RPM'},
        {spoken: true},
      );
    });
    expect(ttsStore.onAssistantMessageStart).not.toHaveBeenCalled();
  });
});
