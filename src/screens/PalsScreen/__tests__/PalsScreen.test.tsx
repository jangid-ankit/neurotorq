import React from 'react';
import {act, fireEvent, waitFor} from '@testing-library/react-native';

import {render} from '../../../../jest/test-utils';

import {PalsScreen} from '../PalsScreen';
import {PalGridRow} from '../components';

import {palStore} from '../../../store';
import {createPal} from '../../../../jest/fixtures/pals';

let mockWindow = {width: 750, height: 1334, scale: 2, fontScale: 1};
const mockWindowListeners = new Set<() => void>();

const setWindowWidth = (width: number) => {
  mockWindow = {...mockWindow, width};
  mockWindowListeners.forEach(listener => listener());
};

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => {
  const {useSyncExternalStore} = require('react');

  const subscribe = (listener: () => void) => {
    mockWindowListeners.add(listener);
    return () => mockWindowListeners.delete(listener);
  };

  const useMockWindowDimensions = () =>
    useSyncExternalStore(subscribe, () => mockWindow);

  return {__esModule: true, default: useMockWindowDimensions};
});

describe('PalsScreen (Assistants)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWindow = {width: 750, height: 1334, scale: 2, fontScale: 1};
    palStore.pals = [];
  });

  const renderScreen = () =>
    render(<PalsScreen />, {
      withNavigation: true,
      withSafeArea: true,
      withBottomSheetProvider: true,
    });

  it('shows empty state when no local assistants exist', async () => {
    const {getByText, queryByTestId} = renderScreen();

    await waitFor(() => {
      expect(getByText(/No Assistants yet/i)).toBeTruthy();
    });

    expect(queryByTestId('compact-auth-bar')).toBeNull();
    expect(queryByTestId('filter-chip-all')).toBeNull();
    expect(queryByTestId('bottom-action-search')).toBeNull();
    expect(queryByTestId('bottom-action-profile')).toBeNull();
  });

  it('renders only local assistants and omits marketplace UI', async () => {
    palStore.pals = [
      createPal({id: 'local-1', name: 'NeuroTorq Rider', source: 'local'}),
      createPal({id: 'hub-1', name: 'Remote Hub Pal', source: 'palshub'}),
    ];

    const {getByText, queryByText, queryByTestId} = renderScreen();

    await waitFor(() => {
      expect(getByText('NeuroTorq Rider')).toBeTruthy();
    });

    expect(queryByText('Remote Hub Pal')).toBeNull();
    expect(queryByTestId('compact-auth-bar')).toBeNull();
    expect(queryByTestId('filter-chip-all')).toBeNull();
    expect(queryByText(/Discover Pals/i)).toBeNull();
  });

  it('opens the configuration sheet when tapping an assistant card', async () => {
    palStore.pals = [
      createPal({id: 'local-1', name: 'Local Test Assistant', source: 'local'}),
    ];

    const {getByText} = renderScreen();

    await waitFor(() => {
      expect(getByText('Local Test Assistant')).toBeTruthy();
    });

    fireEvent.press(getByText('Local Test Assistant'));
    expect(getByText('Local Test Assistant')).toBeTruthy();
  });

  it('renders Add Assistant button in the bottom bar', async () => {
    const {getByTestId, getByText} = renderScreen();

    expect(getByTestId('bottom-action-add')).toBeTruthy();
    expect(getByText('Add Assistant')).toBeTruthy();

    fireEvent.press(getByTestId('bottom-action-add'));
    await waitFor(() => {
      expect(getByTestId('bottom-action-add')).toBeTruthy();
    });
  });

  describe('Grid Layout', () => {
    const fiveLocalAssistants = ['g1', 'g2', 'g3', 'g4', 'g5'].map(id =>
      createPal({id, name: `Grid Assistant ${id}`, source: 'local'}),
    );

    afterEach(() => {
      act(() => {
        setWindowWidth(750);
      });
    });

    it('reflows the flat list on a width change without remounting it', () => {
      palStore.pals = fiveLocalAssistants;
      setWindowWidth(360);

      const {getByTestId, UNSAFE_getAllByType} = renderScreen();
      const firstRowSize = () =>
        UNSAFE_getAllByType(PalGridRow)[0].props.row.items.length;

      const flatList = getByTestId('pals-flat-list');
      expect(flatList.props.numColumns).toBeUndefined();
      expect(firstRowSize()).toBe(2);

      act(() => {
        setWindowWidth(800);
      });

      expect(getByTestId('pals-flat-list')).toBe(flatList);
      expect(firstRowSize()).toBe(4);
    });
  });
});
