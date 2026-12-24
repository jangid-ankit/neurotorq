import React from 'react';
import {Linking, Alert, StyleSheet} from 'react-native';

import {observable, runInAction} from 'mobx';

import {
  render,
  fireEvent,
  waitFor,
  act,
  within,
} from '../../../../../jest/test-utils';
import {
  basicModel,
  createModel,
  downloadedModel,
  downloadingModel,
  largeMemoryModel,
} from '../../../../../jest/fixtures/models';

// Unmock useMemoryCheck for memory warning tests
jest.unmock('../../../../hooks/useMemoryCheck');

import {ModelCard} from '../ModelCard';

import {downloadManager} from '../../../../services/downloads';
import {checkNow} from '../../../../services/memory';
import {ttsRuntime} from '../../../../services/tts/runtime';

import {modelStore, uiStore} from '../../../../store';
import {ModelType} from '../../../../utils/types';

import {l10n} from '../../../../locales';

jest.useFakeTimers(); // Mock all timers

// Mock Linking - need to spy on the actual Linking object
const mockOpenURL = jest.fn().mockImplementation(() => Promise.resolve());
jest.spyOn(Linking, 'openURL').mockImplementation(mockOpenURL);

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({
    navigate: mockNavigate,
  }),
}));

const customRender = (ui: React.ReactElement, options: any = {}) =>
  render(ui, {withBottomSheetProvider: true, withNavigation: true, ...options});

describe('ModelCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (checkNow as jest.Mock).mockImplementation(
      jest.requireActual('../../../../services/memory').checkNow,
    );
  });

  it('renders model details correctly', async () => {
    const {getByText} = customRender(<ModelCard model={basicModel} />);
    await waitFor(() => {
      expect(getByText(basicModel.name)).toBeTruthy();
    });
  });

  it('handles memory warning correctly', async () => {
    const {getByText, getByTestId, queryByText, queryByTestId} = customRender(
      <ModelCard model={largeMemoryModel} />,
    );

    // If the model is downloaded and the device is low on memory, the warning should be displayed.
    // Now uses memoryTight or lowMemory instead of shortWarning
    await waitFor(() => {
      // Should show either "Memory tight" or "Low memory" warning
      const hasTightWarning = queryByText(l10n.en.memory.memoryTight);
      const hasLowMemoryWarning = queryByText(l10n.en.memory.lowMemory);
      expect(hasTightWarning || hasLowMemoryWarning).toBeTruthy();
      expect(queryByTestId('memory-warning-snackbar')).toBeNull();
    });

    // Snackbar
    act(() => {
      fireEvent.press(getByTestId('memory-warning-button'));
    });
    await waitFor(() => {
      expect(getByText(l10n.en.common.dismiss)).toBeTruthy();
      expect(queryByTestId('memory-warning-snackbar')).toBeTruthy();
    });
    act(() => {
      fireEvent.press(getByText(l10n.en.common.dismiss));
    });
    await waitFor(() => {
      expect(queryByText(l10n.en.common.dismiss)).toBeNull();
      expect(queryByTestId('memory-warning-snackbar')).toBeNull();
    });
  }, 10000);

  it('shows the memory badge while a TTS engine is loaded', async () => {
    // 4 GB × 1.2 = 4.8 GB fits the 5 GB line; with the engine it does not.
    const nearLine = createModel({
      id: 'near-line',
      name: 'near line',
      isDownloaded: true,
      size: 4e9,
    });
    const kokoro = {
      id: 'kokoro' as const,
      isInstalled: jest.fn(),
      getVoices: jest.fn(),
      loadInto: jest.fn().mockResolvedValue(undefined),
      play: jest.fn(),
      playStreaming: jest.fn(),
      stop: jest.fn(),
    };
    const {queryByText} = customRender(<ModelCard model={nearLine} />);
    const badge = () =>
      queryByText(l10n.en.memory.memoryTight) ??
      queryByText(l10n.en.memory.lowMemory);
    await act(async () => {});
    expect(badge()).toBeNull();

    await act(() => ttsRuntime.acquire(kokoro, async () => undefined));
    await waitFor(() => expect(badge()).toBeTruthy());

    await act(() => ttsRuntime.release());
    await waitFor(() => expect(badge()).toBeNull());
  });

  it('handles download overlay and download button correctly', async () => {
    if (!jest.isMockFunction(modelStore.checkSpaceAndDownload)) {
      jest.spyOn(modelStore, 'checkSpaceAndDownload');
    }

    const {getByTestId, queryByTestId} = customRender(
      <ModelCard model={basicModel} />,
    );

    await waitFor(() => {
      expect(getByTestId('download-button')).toBeTruthy();
      expect(queryByTestId('download-progress-bar')).toBeNull();
    });
    const downloadButton = getByTestId('download-button');

    act(() => {
      fireEvent.press(downloadButton);
    });

    expect(modelStore.checkSpaceAndDownload).toHaveBeenCalledWith(
      basicModel.id,
    );
  });

  it('progress bar is shown when downloading', async () => {
    // Mock the isDownloading method to return true for the downloadingModel
    (downloadManager.isDownloading as jest.Mock).mockImplementation(modelId => {
      return modelId === downloadingModel.id;
    });

    // Mock the getDownloadProgress method to return a progress value
    (downloadManager.getDownloadProgress as jest.Mock).mockImplementation(
      modelId => {
        return modelId === downloadingModel.id ? 50 : 0; // 50% progress
      },
    );

    const {getByTestId, queryByTestId, rerender} = customRender(
      <ModelCard model={basicModel} />,
    );

    await waitFor(() => {
      expect(getByTestId('download-button')).toBeTruthy();
      expect(queryByTestId('download-progress-bar')).toBeNull();
    });

    rerender(<ModelCard model={downloadingModel} />);

    await waitFor(() => {
      expect(getByTestId('download-progress-bar')).toBeTruthy();
    });
  });

  it('opens the HuggingFace URL when the icon button is pressed', async () => {
    const {getByTestId} = customRender(<ModelCard model={basicModel} />);

    // First expand the details to see the HuggingFace link
    const expandButton = getByTestId('expand-details-button');
    fireEvent.press(expandButton);

    await waitFor(() => {
      const openButton = getByTestId('open-huggingface-url');
      fireEvent.press(openButton);
    });

    expect(Linking.openURL).toHaveBeenCalledWith(basicModel.hfUrl);
  });

  it('handles model load correctly', async () => {
    const {getByTestId} = customRender(<ModelCard model={downloadedModel} />);

    expect(getByTestId('load-button')).toBeTruthy();

    act(() => {
      fireEvent.press(getByTestId('load-button'));
    });

    expect(modelStore.selectModel).toHaveBeenCalledWith(downloadedModel);
    expect(mockNavigate).not.toHaveBeenCalled();

    uiStore.autoNavigatetoChat = true;
    act(() => {
      fireEvent.press(getByTestId('load-button'));
    });
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('Chat');
    });
  });

  it('handles model offload', async () => {
    const {getByTestId} = customRender(
      <ModelCard model={downloadedModel} activeModelId={downloadedModel.id} />,
    );

    expect(getByTestId('offload-button')).toBeTruthy();

    act(() => {
      fireEvent.press(getByTestId('offload-button'));
    });

    expect(modelStore.manualReleaseContext).toHaveBeenCalled();
  });

  // Add tests for delete functionality
  describe('Delete functionality', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      jest.spyOn(Alert, 'alert').mockImplementation();
    });

    it('shows delete confirmation for regular models', async () => {
      const {getByTestId} = customRender(<ModelCard model={downloadedModel} />);

      const deleteButton = getByTestId('delete-button');
      fireEvent.press(deleteButton);

      expect(Alert.alert).toHaveBeenCalledWith(
        expect.stringContaining('Delete'),
        expect.stringContaining('delete'),
        expect.arrayContaining([
          expect.objectContaining({text: 'Cancel'}),
          expect.objectContaining({text: 'Delete'}),
        ]),
      );
    });

    it('handles delete confirmation for regular models', async () => {
      (Alert.alert as jest.Mock).mockImplementation(
        (title, message, buttons) => {
          // Simulate pressing "Delete" button
          buttons[1].onPress();
        },
      );

      const {getByTestId} = customRender(<ModelCard model={downloadedModel} />);

      const deleteButton = getByTestId('delete-button');
      fireEvent.press(deleteButton);

      expect(modelStore.deleteModel).toHaveBeenCalledWith(downloadedModel);
    });

    it('shows special confirmation for projection models', async () => {
      const projectionModel = {
        ...downloadedModel,
        modelType: ModelType.PROJECTION,
      };

      const {getByTestId} = customRender(<ModelCard model={projectionModel} />);

      const deleteButton = getByTestId('delete-button');
      fireEvent.press(deleteButton);

      expect(Alert.alert).toHaveBeenCalledWith(
        expect.stringContaining('Delete'),
        expect.stringContaining('projection'),
        expect.arrayContaining([
          expect.objectContaining({text: 'Cancel'}),
          expect.objectContaining({text: 'Delete'}),
        ]),
      );
    });
  });

  // Add tests for download cancellation
  describe('Download cancellation', () => {
    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('shows cancel button when downloading', async () => {
      (downloadManager.isDownloading as jest.Mock).mockReturnValue(true);

      const {getByTestId} = customRender(
        <ModelCard model={downloadingModel} />,
      );

      await waitFor(() => {
        expect(getByTestId('cancel-button')).toBeTruthy();
      });
    });

    it('handles download cancellation', async () => {
      (downloadManager.isDownloading as jest.Mock).mockReturnValue(true);

      const {getByTestId} = customRender(
        <ModelCard model={downloadingModel} />,
      );

      const cancelButton = getByTestId('cancel-button');
      fireEvent.press(cancelButton);

      expect(modelStore.cancelDownload).toHaveBeenCalledWith(
        downloadingModel.id,
      );
    });
  });

  // Add tests for settings functionality
  describe('Settings functionality', () => {
    const mockOnOpenSettings = jest.fn();

    beforeEach(() => {
      jest.clearAllMocks();

      // Reset downloadManager mock to ensure models are not downloading
      (downloadManager.isDownloading as jest.Mock).mockImplementation(
        modelId => {
          return modelId === downloadingModel.id;
        },
      );
    });

    it('calls onOpenSettings when settings button is pressed', async () => {
      const {getByTestId} = customRender(
        <ModelCard
          model={downloadedModel}
          onOpenSettings={mockOnOpenSettings}
        />,
      );

      const settingsButton = getByTestId('settings-button');
      fireEvent.press(settingsButton);

      expect(mockOnOpenSettings).toHaveBeenCalled();
    });
  });

  // Add tests for loading states
  describe('Loading states', () => {
    beforeEach(() => {
      jest.clearAllMocks();

      // Reset modelStore to a clean state
      modelStore.isContextLoading = false;
      modelStore.loadingModel = undefined;
      modelStore.selectModel = jest.fn(); // optional: re-mock if necessary

      // Reset downloadManager mock to ensure models are not downloading
      (downloadManager.isDownloading as jest.Mock).mockImplementation(
        modelId => {
          return modelId === downloadingModel.id;
        },
      );
    });

    it('shows loading indicator when model is being loaded', async () => {
      modelStore.isContextLoading = true;
      modelStore.loadingModel = downloadedModel;

      const {getByTestId} = customRender(<ModelCard model={downloadedModel} />);

      await waitFor(() => {
        expect(getByTestId('loading-indicator')).toBeTruthy();
      });
    });

    it('handles model loading errors', async () => {
      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();
      (modelStore.selectModel as jest.Mock).mockRejectedValue(
        new Error('Loading failed'),
      );

      const {getByTestId} = customRender(<ModelCard model={downloadedModel} />);

      const loadButton = getByTestId('load-button');
      fireEvent.press(loadButton);

      await waitFor(() => {
        expect(consoleLogSpy).toHaveBeenCalledWith(
          'Error: Error: Loading failed',
        );
      });

      consoleLogSpy.mockRestore();
    });
  });

  // Add tests for projection model functionality
  describe('Projection model functionality', () => {
    const projectionModel = {
      ...downloadedModel,
      modelType: ModelType.PROJECTION,
      id: 'test/projection-model',
    };

    const visionModel = {
      ...downloadedModel,
      supportsMultimodal: true,
      defaultProjectionModel: projectionModel.id,
    };

    beforeEach(() => {
      jest.clearAllMocks();

      // Reset downloadManager mock to ensure models are not downloading
      (downloadManager.isDownloading as jest.Mock).mockImplementation(
        modelId => {
          return modelId === downloadingModel.id;
        },
      );

      // Mock projection model status
      modelStore.getProjectionModelStatus = jest.fn().mockReturnValue({
        isAvailable: true,
        state: 'available',
      });

      // Mock vision preference
      modelStore.getModelVisionPreference = jest.fn().mockReturnValue(true);
    });

    it('shows vision controls for vision models', async () => {
      const {getByTestId, getByText} = customRender(
        <ModelCard model={visionModel} />,
      );

      // First expand the details to see the vision toggle
      const expandButton = getByTestId('expand-details-button');
      fireEvent.press(expandButton);

      await waitFor(() => {
        expect(getByText('Vision')).toBeTruthy();
      });

      // Vision controls should be visible in the expanded details
      const visionToggle = getByTestId('vision-skill-touchable');
      expect(visionToggle).toBeTruthy();
    });

    it('shows projection model selector for vision models', async () => {
      const {getByTestId} = customRender(<ModelCard model={visionModel} />);
      (modelStore.getCompatibleProjectionModels as jest.Mock) = jest
        .fn()
        .mockReturnValue([projectionModel]);

      // First expand the details to see the projection model selector
      const expandButton = getByTestId('expand-details-button');
      fireEvent.press(expandButton);

      await waitFor(() => {
        expect(getByTestId('projection-model-selector')).toBeTruthy();
      });

      const projectionModelButton = getByTestId(
        'select-projection-model-button',
      );
      fireEvent.press(projectionModelButton);

      expect(modelStore.setDefaultProjectionModel).toHaveBeenCalledWith(
        visionModel.id,
        expect.any(String),
      );
    });

    describe('download projection model action', () => {
      const visionModelWithMissingProjection = {
        ...downloadedModel,
        supportsMultimodal: true,
        defaultProjectionModel: 'missing/projection-model',
      };
      const missingProjector = {
        ...downloadedModel,
        id: 'missing/projection-model',
        modelType: ModelType.PROJECTION,
        isDownloaded: false,
        size: 851_234_567,
        progress: 0,
      };

      beforeEach(() => {
        modelStore.getProjectionModelStatus = jest.fn().mockReturnValue({
          isAvailable: false,
          state: 'missing',
        });
      });

      it('offers the projector as one button with its size', async () => {
        modelStore.getProjectionModelStatus = jest.fn().mockReturnValue({
          isAvailable: false,
          state: 'missing',
          projectionModel: missingProjector,
        });
        const {getByTestId, getByText} = customRender(
          <ModelCard model={visionModelWithMissingProjection} />,
        );

        const offer = getByTestId('projection-warning-badge');
        expect(
          getByText(l10n.en.models.modelCard.projectorOffer.rowTitle),
        ).toBeTruthy();
        expect(getByText('851 MB')).toBeTruthy();
        expect(offer.props.accessibilityRole).toBe('button');
        expect(offer.props.accessibilityLabel).toBe(
          'Download projection model, 851 MB',
        );
        expect(
          StyleSheet.flatten(offer.props.style).minHeight,
        ).toBeGreaterThanOrEqual(44);
      });

      it('falls back to Download without a projector size', async () => {
        const {getByTestId, getByText, queryByText} = customRender(
          <ModelCard model={visionModelWithMissingProjection} />,
        );

        expect(
          getByText(l10n.en.models.modelCard.projectorOffer.download),
        ).toBeTruthy();
        expect(queryByText(/MB$/)).toBeNull();
        expect(
          getByTestId('projection-warning-badge').props.accessibilityLabel,
        ).toBe(l10n.en.models.modelCard.labels.downloadProjectionModel);
      });

      it('shows on the collapsed card and downloads the selected projector', async () => {
        const {getByTestId} = customRender(
          <ModelCard model={visionModelWithMissingProjection} />,
        );

        await waitFor(() => {
          expect(getByTestId('projection-warning-badge')).toBeTruthy();
        });
        fireEvent.press(getByTestId('projection-warning-badge'));

        expect(modelStore.checkSpaceAndDownload).toHaveBeenCalledWith(
          'missing/projection-model',
        );
      });

      it('renders once when the card is expanded', async () => {
        const {getAllByTestId, getByTestId} = customRender(
          <ModelCard model={visionModelWithMissingProjection} />,
        );

        fireEvent.press(getByTestId('expand-details-button'));

        await waitFor(() => {
          expect(getAllByTestId('projection-warning-badge')).toHaveLength(1);
        });
      });

      it('shows download progress in place of the offer while the projector downloads', async () => {
        modelStore.getProjectionModelStatus = jest.fn().mockReturnValue({
          isAvailable: true,
          state: 'downloading',
          projectionModel: {...missingProjector, progress: 34.4},
        });
        const {getByTestId, queryByTestId} = customRender(
          <ModelCard model={visionModelWithMissingProjection} />,
        );

        const row = getByTestId('projector-download-progress');
        expect(
          within(row).getByText('Downloading projection model · 34%'),
        ).toBeTruthy();
        expect(
          within(row).getByRole('progressbar').props.accessibilityValue.now,
        ).toBe(34);
        expect(queryByTestId('projection-warning-badge')).toBeNull();
      });

      it('follows the projector download and offers it again after a failure or cancel', async () => {
        const projector = observable({...missingProjector, progress: 10});
        const download = observable({active: true});
        modelStore.getProjectionModelStatus = jest.fn(() =>
          download.active
            ? {
                isAvailable: true,
                state: 'downloading',
                projectionModel: projector,
              }
            : {
                isAvailable: false,
                state: 'missing',
                projectionModel: projector,
              },
        );
        const {getByTestId, getByText, queryByTestId} = customRender(
          <ModelCard model={visionModelWithMissingProjection} />,
        );
        expect(getByText('Downloading projection model · 10%')).toBeTruthy();

        act(() => {
          runInAction(() => {
            projector.progress = 60;
          });
        });
        expect(getByText('Downloading projection model · 60%')).toBeTruthy();

        act(() => {
          runInAction(() => {
            download.active = false;
          });
        });
        expect(queryByTestId('projector-download-progress')).toBeNull();
        expect(getByTestId('projection-warning-badge')).toBeTruthy();
      });

      it.each([
        ['vision is off', {}, false],
        ['the model is not downloaded', {isDownloaded: false}, true],
      ])(
        'shows no projector progress when %s',
        async (_label, overrides, visionOn) => {
          modelStore.getModelVisionPreference = jest
            .fn()
            .mockReturnValue(visionOn);
          modelStore.getProjectionModelStatus = jest.fn().mockReturnValue({
            isAvailable: true,
            state: 'downloading',
            projectionModel: {...missingProjector, progress: 50},
          });

          const {queryByTestId} = customRender(
            <ModelCard
              model={{...visionModelWithMissingProjection, ...overrides}}
            />,
          );

          expect(queryByTestId('projector-download-progress')).toBeNull();
          expect(queryByTestId('projection-warning-badge')).toBeNull();
        },
      );

      it.each([
        ['vision is off', {}, false, 'missing'],
        ['the projector is downloaded', {}, true, 'downloaded'],
        ['the projector is downloading', {}, true, 'downloading'],
        ['the model is not downloaded', {isDownloaded: false}, true, 'missing'],
        [
          'no projector is selected',
          {defaultProjectionModel: undefined},
          true,
          'not_needed',
        ],
      ])(
        'is absent when %s',
        async (_label, overrides, visionOn, projectorState) => {
          modelStore.getModelVisionPreference = jest
            .fn()
            .mockReturnValue(visionOn);
          modelStore.getProjectionModelStatus = jest.fn().mockReturnValue({
            isAvailable: projectorState === 'downloaded',
            state: projectorState,
          });

          const {getByTestId, queryByTestId} = customRender(
            <ModelCard
              model={{...visionModelWithMissingProjection, ...overrides}}
            />,
          );
          fireEvent.press(getByTestId('expand-details-button'));

          await waitFor(() => {
            expect(queryByTestId('projection-warning-badge')).toBeNull();
          });
        },
      );
    });
  });

  describe('MTP (speculative) capability skill', () => {
    const mtpModel = createModel({
      id: 'mtp-model',
      name: 'mtp model',
      isDownloaded: true,
      ggufMetadata: {nextn_predict_layers: 1},
    });

    const plainModel = createModel({
      id: 'plain-model',
      name: 'plain model',
      isDownloaded: true,
      ggufMetadata: {nextn_predict_layers: 0},
    });

    // The capabilities line joins labels with ', ' in a single Text node, so a
    // substring match is enough. Escape regex metacharacters in the label
    // ("Speculative (MTP)") before building the matcher.
    const mtpLabelPattern = new RegExp(
      l10n.en.models.modelCapabilities.mtp.replace(
        /[.*+?^${}()|[\]\\]/g,
        '\\$&',
      ),
    );

    it('appends the MTP skill in the expanded details when the model is MTP-capable', async () => {
      const {getByTestId, getByText} = customRender(
        <ModelCard model={mtpModel} />,
      );

      fireEvent.press(getByTestId('expand-details-button'));

      await waitFor(() => {
        expect(getByText(mtpLabelPattern)).toBeTruthy();
      });
    });

    it('omits the MTP skill when the model is not MTP-capable', async () => {
      const {getByTestId, queryByText} = customRender(
        <ModelCard model={plainModel} />,
      );

      fireEvent.press(getByTestId('expand-details-button'));

      await waitFor(() => {
        expect(getByTestId('expand-details-button')).toBeTruthy();
      });
      expect(queryByText(mtpLabelPattern)).toBeNull();
    });

    it.each([
      ['without trunk tensors', false, true],
      ['with trunk tensors', true, false],
    ])(
      'disables Load for a downloaded MTP header %s only when it is draft-only',
      (_case, hasTrunk, draftOnly) => {
        const model = createModel({
          id: 'ggml-org/Qwen3.5-4B-GGUF/mtp-Qwen3.5-4B-Q4_0.gguf',
          name: 'mtp-Qwen3.5-4B-Q4_0',
          filename: 'mtp-Qwen3.5-4B-Q4_0.gguf',
          isDownloaded: true,
          ggufMetadata: {
            architecture: 'qwen35',
            n_layers: 33,
            nextn_predict_layers: 1,
            has_trunk: hasTrunk,
          },
        });

        const {queryByTestId} = customRender(<ModelCard model={model} />);

        expect(!!queryByTestId('draft-only-load-disabled')).toBe(draftOnly);
        expect(!!queryByTestId('load-button')).toBe(!draftOnly);
      },
    );
  });

  it('renders no vision cell on a local card', async () => {
    const {getByTestId, queryByTestId} = customRender(
      <ModelCard model={downloadedModel} />,
    );

    act(() => {
      fireEvent.press(getByTestId('expand-details-button'));
    });

    await waitFor(() => {
      expect(getByTestId('memory-requirement')).toBeTruthy();
    });
    expect(
      queryByTestId(`model-card-vision-capability-${downloadedModel.filename}`),
    ).toBeNull();
  });

  it('gives a local card no spoken vision stop at all', async () => {
    const {getByTestId, queryAllByLabelText} = customRender(
      <ModelCard model={downloadedModel} />,
    );

    act(() => {
      fireEvent.press(getByTestId('expand-details-button'));
    });

    await waitFor(() => {
      expect(getByTestId('memory-requirement')).toBeTruthy();
    });
    // The local card states vision through the toggle, which is its own
    // labelled control; a second unlabelled-value announcement on the header
    // glyph would be new noise on every text model.
    expect(queryAllByLabelText(/^Vision:/)).toHaveLength(0);
  });
});
