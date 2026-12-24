import React from 'react';
import {Alert} from 'react-native';

import {
  render,
  fireEvent,
  waitFor,
  act,
} from '../../../../../../jest/test-utils';
import {SquarePalCard} from '../SquarePalCard';

import {palStore, chatSessionStore, modelStore} from '../../../../../store';
import {downloadedModel} from '../../../../../../jest/fixtures/models';
import type {Pal} from '../../../../../store/PalStore';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({
    navigate: mockNavigate,
  }),
}));

jest.mock('../../../../../utils/exportUtils', () => ({
  exportPal: jest.fn(),
}));

const {exportPal} = require('../../../../../utils/exportUtils');

describe('SquarePalCard', () => {
  const mockOnPress = jest.fn();

  const createLocalPal = (overrides: Partial<Pal> = {}): Pal => ({
    type: 'local',
    id: 'test-pal-1',
    name: 'Test Assistant',
    description: 'A helpful test assistant',
    systemPrompt: 'You are a helpful assistant.',
    originalSystemPrompt: 'You are a helpful assistant.',
    isSystemPromptChanged: false,
    useAIPrompt: false,
    parameters: {},
    parameterSchema: [],
    source: 'local',
    created_at: '2023-01-01T00:00:00Z',
    updated_at: '2023-01-01T00:00:00Z',
    capabilities: {},
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockNavigate.mockClear();
    palStore.pals = [];
  });

  describe('Rendering', () => {
    it('renders local assistant correctly', () => {
      const pal = createLocalPal();
      const {getByText} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      expect(getByText('Test Assistant')).toBeTruthy();
      expect(getByText('A helpful test assistant')).toBeTruthy();
    });

    it('renders thumbnail image when available', () => {
      const pal = createLocalPal({
        thumbnail_url: 'https://example.com/thumb.jpg',
      });
      const {UNSAFE_getByType} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      const images = UNSAFE_getByType(require('react-native').Image);
      expect(images).toBeTruthy();
    });

    it('renders first letter when no thumbnail available', () => {
      const pal = createLocalPal({name: 'Test Assistant'});
      const {getByText} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      expect(getByText('T')).toBeTruthy();
    });
  });

  describe('User Interactions', () => {
    it('calls onPress when card is pressed', () => {
      const pal = createLocalPal();
      const {getByText} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      fireEvent.press(getByText('Test Assistant'));
      expect(mockOnPress).toHaveBeenCalledTimes(1);
    });

    it('shows delete confirmation when delete button is pressed', () => {
      jest.spyOn(Alert, 'alert');
      const pal = createLocalPal();
      const {UNSAFE_getAllByType} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      const iconButtons = UNSAFE_getAllByType(
        require('react-native-paper').IconButton,
      );
      fireEvent.press(iconButtons[1]);
      expect(Alert.alert).toHaveBeenCalled();
    });

    it('calls exportPal when share button is pressed', async () => {
      const pal = createLocalPal();
      const {UNSAFE_getAllByType} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      const iconButtons = UNSAFE_getAllByType(
        require('react-native-paper').IconButton,
      );

      await act(async () => {
        fireEvent.press(iconButtons[0]);
      });

      await waitFor(() => {
        expect(exportPal).toHaveBeenCalledWith(pal.id);
      });
    });
  });

  describe('Chat Navigation', () => {
    it('navigates to chat when chat button is pressed', async () => {
      const pal = createLocalPal({defaultModel: downloadedModel});
      modelStore.models = [downloadedModel];

      const {UNSAFE_getAllByType} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      const touchables = UNSAFE_getAllByType(
        require('react-native').TouchableOpacity,
      );

      await act(async () => {
        fireEvent.press(touchables[1]);
      });

      await waitFor(() => {
        expect(chatSessionStore.setActivePal).toHaveBeenCalledWith(pal.id);
        expect(mockNavigate).toHaveBeenCalledWith('Chat');
      });
    });
  });

  describe('Model Warning', () => {
    it('shows model warning when default model is not available', () => {
      const pal = createLocalPal({
        defaultModel: {...downloadedModel, id: 'unavailable-model'},
      });
      modelStore.isModelAvailable = jest.fn().mockReturnValue(false);

      const {getByText} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      expect(getByText('Model not downloaded')).toBeTruthy();
      expect(getByText('A helpful test assistant').props.numberOfLines).toBe(1);
    });

    it('does not show model warning when model is available', () => {
      const pal = createLocalPal({defaultModel: downloadedModel});
      modelStore.isModelAvailable = jest.fn().mockReturnValue(true);

      const {queryByText} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      expect(queryByText('Model not downloaded')).toBeNull();
    });
  });

  describe('Content Display', () => {
    it('displays cleaned system prompt when no description', () => {
      const pal = createLocalPal({
        description: undefined,
        systemPrompt: 'You are a helpful coding assistant.',
      });

      const {getByText} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );
      expect(getByText(/helpful coding assistant/i)).toBeTruthy();
    });

    it('displays parameter summary when available', () => {
      const pal = createLocalPal({
        description: undefined,
        systemPrompt: undefined,
        parameters: {
          role: 'coding assistant',
          expertise: 'TypeScript',
          style: 'concise',
        },
      });

      const {getByText} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );
      expect(getByText(/coding assistant • TypeScript • concise/)).toBeTruthy();
    });

    it('displays fallback text for video capability assistants', () => {
      const pal = createLocalPal({
        description: undefined,
        systemPrompt: undefined,
        capabilities: {
          video: true,
          multimodal: true,
        },
      });

      const {getByText} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );
      expect(getByText('Video AI Assistant')).toBeTruthy();
    });

    it('displays generic fallback when no content', () => {
      const pal = createLocalPal({
        description: undefined,
        systemPrompt: undefined,
        parameters: {},
        capabilities: {},
      });

      const {getByText} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );
      expect(getByText('AI Assistant')).toBeTruthy();
    });
  });

  describe('Video Capability', () => {
    it('shows camera icon for video-capable assistants', () => {
      const pal = createLocalPal({
        capabilities: {
          video: true,
          multimodal: true,
        },
      });

      const {UNSAFE_getAllByType} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      const cameraIcons = UNSAFE_getAllByType(
        require('../../../../../assets/icons').CameraIcon,
      );
      expect(cameraIcons.length).toBeGreaterThan(0);
    });

    it('shows chat icon for non-video assistants', () => {
      const pal = createLocalPal({capabilities: {}});

      const {UNSAFE_getAllByType} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      const chatIcons = UNSAFE_getAllByType(
        require('../../../../../assets/icons').ChatIcon,
      );
      expect(chatIcons.length).toBeGreaterThan(0);
    });
  });

  describe('Error Handling', () => {
    it('handles share error gracefully', async () => {
      jest.spyOn(Alert, 'alert');
      exportPal.mockRejectedValueOnce(new Error('Share failed'));

      const pal = createLocalPal();
      const {UNSAFE_getAllByType} = render(
        <SquarePalCard pal={pal} onPress={mockOnPress} />,
      );

      const iconButtons = UNSAFE_getAllByType(
        require('react-native-paper').IconButton,
      );

      await act(async () => {
        fireEvent.press(iconButtons[0]);
      });

      await waitFor(() => {
        expect(Alert.alert).toHaveBeenCalledWith(
          'Share Error',
          'Failed to share assistant. Please try again.',
          [{text: 'OK'}],
        );
      });
    });
  });
});
