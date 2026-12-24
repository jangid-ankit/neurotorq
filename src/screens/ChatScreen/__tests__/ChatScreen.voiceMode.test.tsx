import React from 'react';
import {TextInput} from 'react-native';
import {runInAction} from 'mobx';

import {act, fireEvent, render, waitFor} from '../../../../jest/test-utils';
import {modelsList} from '../../../../jest/fixtures/models';
import {
  asrStore,
  modelStore,
  voiceEntitlement,
  voiceModeStore,
} from '../../../store';

import {ChatScreen} from '../ChatScreen';

const mockPickerVisible: boolean[] = [];
jest.mock('../../../components/ChatPalModelPickerSheet', () => ({
  ChatPalModelPickerSheet: ({isVisible}: {isVisible: boolean}) => {
    mockPickerVisible.push(isVisible);
    return null;
  },
}));

const mockSheetsShown: string[] = [];
const mockSheet = {
  setupVisible: false,
  closeSetup: () => {},
  closeMemory: () => {},
};
jest.mock('../../../components/VoiceSetupSheet', () => ({
  VoiceSetupSheet: ({
    isVisible,
    onClose,
  }: {
    isVisible: boolean;
    onClose: () => void;
  }) => {
    mockSheet.setupVisible = isVisible;
    mockSheet.closeSetup = onClose;
    if (isVisible) {
      mockSheetsShown.push('setup');
    }
    return null;
  },
}));
jest.mock('../../../components/VoiceMemorySheet', () => ({
  VoiceMemorySheet: ({fit, onClose}: {fit: unknown; onClose: () => void}) => {
    mockSheet.closeMemory = onClose;
    if (fit) {
      mockSheetsShown.push('memory');
    }
    return null;
  },
}));

const pickerOpen = () =>
  mockPickerVisible[mockPickerVisible.length - 1] ?? false;

const renderScreen = () =>
  render(<ChatScreen />, {
    withNavigation: true,
    withBottomSheetProvider: true,
  });

describe('ChatScreen voice mode entry', () => {
  beforeEach(() => {
    mockPickerVisible.length = 0;
    mockSheetsShown.length = 0;
    (voiceModeStore as any).reset();
    runInAction(() => {
      modelStore.deviceTier = 'high';
      modelStore.isContextLoading = false;
      asrStore.captureState = 'idle';
      asrStore.downloadStates.base = 'ready';
    });
  });

  it('with no model loaded, opens only the model picker', async () => {
    voiceModeStore.setUnlockOverride(true);
    runInAction(() => {
      modelStore.activeModelId = undefined;
    });
    const {getByTestId} = renderScreen();
    expect(pickerOpen()).toBe(false);

    await act(async () => {
      fireEvent.press(getByTestId('voice-mode-button'));
    });

    expect(pickerOpen()).toBe(true);
    expect(voiceModeStore.phase).toBe('closed');
    expect(mockSheetsShown).toEqual([]);
  });

  it('with Plus unlocked, shows no lock and goes past the paywall', async () => {
    runInAction(() => {
      modelStore.models = modelsList as any;
      modelStore.activeModelId = modelsList[0].id;
    });
    const {getByTestId, queryByTestId} = renderScreen();
    expect(queryByTestId('voice-mode-lock')).toBeNull();

    await act(async () => {
      fireEvent.press(getByTestId('voice-mode-button'));
    });

    expect(
      (voiceEntitlement as any).defaultSource.openPaywall,
    ).not.toHaveBeenCalled();
    expect(
      mockSheetsShown.length > 0 || voiceModeStore.phase !== 'closed',
    ).toBe(true);
  });

  describe('in an ungated build', () => {
    const defaultSource = (voiceEntitlement as any).defaultSource;

    beforeEach(() => {
      (global as any).__PLUS_STORE_GATE__ = false;
      defaultSource.openPaywall.mockClear();
      voiceEntitlement.register({
        isUnlocked: () => voiceModeStore.unlockOverride ?? true,
        openPaywall: defaultSource.openPaywall,
      });
    });

    afterEach(() => {
      (global as any).__PLUS_STORE_GATE__ = true;
      voiceEntitlement.register(defaultSource);
    });

    it('shows no lock and a tap opens setup, not the teaser', async () => {
      runInAction(() => {
        modelStore.models = modelsList as any;
        modelStore.activeModelId = modelsList[0].id;
      });
      const {getByTestId, queryByTestId} = renderScreen();
      expect(queryByTestId('voice-mode-lock')).toBeNull();

      await act(async () => {
        fireEvent.press(getByTestId('voice-mode-button'));
      });

      expect(queryByTestId('voice-teaser')).toBeNull();
      expect(defaultSource.openPaywall).not.toHaveBeenCalled();
      expect(mockSheetsShown).toEqual(['setup']);
    });
  });

  it("each sheet's close clears only its own sheet", async () => {
    voiceModeStore.setUnlockOverride(true);
    runInAction(() => {
      modelStore.models = modelsList as any;
      modelStore.activeModelId = modelsList[0].id;
      asrStore.downloadStates.base = 'not_installed';
    });
    const {getByTestId} = renderScreen();
    await act(async () => {
      fireEvent.press(getByTestId('voice-mode-button'));
    });
    expect(mockSheet.setupVisible).toBe(true);

    act(() => mockSheet.closeMemory());
    expect(mockSheet.setupVisible).toBe(true);

    act(() => mockSheet.closeSetup());
    expect(mockSheet.setupVisible).toBe(false);
  });

  it('shows the voice view over the chat while open in full view', () => {
    runInAction(() => {
      voiceModeStore.phase = 'listening';
    });
    const {getByTestId, queryByTestId} = renderScreen();
    expect(getByTestId('voice-view')).toBeTruthy();
    expect(queryByTestId('voice-bar')).toBeNull();
    expect(
      getByTestId('voice-bar', {includeHiddenElements: true}),
    ).toBeTruthy();
  });
});
