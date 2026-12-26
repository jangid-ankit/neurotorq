import React from 'react';
import {fireEvent, render} from '@testing-library/react-native';
import {NavigationContainer} from '@react-navigation/native';
import {createDrawerNavigator} from '@react-navigation/drawer';
import {PaperProvider} from 'react-native-paper';

import {
  ConsoleScreen,
  getOilStatus,
  getRpmBarCount,
  RPM_BAR_COUNT,
} from '../ConsoleScreen';
import {lockLandscape, unlockAndPortrait} from '../../../native/orientation';
import {telemetryStore} from '../../../telemetry/TelemetryStore';

jest.mock('../../../native/orientation', () => ({
  lockLandscape: jest.fn(),
  unlockAndPortrait: jest.fn(),
}));

const Drawer = createDrawerNavigator();

const renderConsole = () =>
  render(
    <PaperProvider>
      <NavigationContainer>
        <Drawer.Navigator>
          <Drawer.Screen name="Console" component={ConsoleScreen} />
        </Drawer.Navigator>
      </NavigationContainer>
    </PaperProvider>,
  );

describe('ConsoleScreen helpers', () => {
  it('maps RPM to stepped bar count capped at RPM_BAR_COUNT', () => {
    expect(getRpmBarCount(null)).toBe(0);
    expect(getRpmBarCount(0)).toBe(0);
    expect(getRpmBarCount(3250)).toBe(12);
    expect(getRpmBarCount(7000)).toBe(RPM_BAR_COUNT);
  });

  it('classifies oil temperature status for CB350RS', () => {
    expect(getOilStatus(null)).toBe('Oil');
    expect(getOilStatus(45)).toBe('Oil, cold');
    expect(getOilStatus(84)).toBe('Oil, ok');
    expect(getOilStatus(120)).toBe('Oil, hot');
  });
});

describe('ConsoleScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    telemetryStore.resetTripStats();
    telemetryStore.ringBuffer.clear();
    telemetryStore.connectedDeviceId = 'MOCK-ELM327';
    telemetryStore.isMockMode = false;
    telemetryStore.isRecording = false;
    telemetryStore.keepScreenAwake = false;
    telemetryStore.sweepHz = 2.6;
    telemetryStore.avgLatencyMs = 210;
  });

  it('locks landscape on focus and unlocks on unmount', () => {
    const {unmount} = renderConsole();
    expect(lockLandscape).toHaveBeenCalledTimes(1);

    unmount();
    expect(unlockAndPortrait).toHaveBeenCalledTimes(1);
  });

  it('renders telemetry readouts and triggers mock, awake, log, and trip reset actions', () => {
    telemetryStore.ringBuffer.push({
      timestampMs: Date.now(),
      rpm: 2800,
      speedKmh: 58,
      mapKpa: 60,
      throttlePct: 18,
      stftB1Pct: 0,
      iatC: 32,
      oilTempC: 84,
      fuelRateLh: 1.41,
      kmpl: 41.2,
      ridingState: 'constant',
    });

    const mockSpy = jest
      .spyOn(telemetryStore, 'startMockSession')
      .mockResolvedValueOnce(true);
    const startLogSpy = jest
      .spyOn(telemetryStore, 'startRideRecording')
      .mockResolvedValueOnce();
    const awakeSpy = jest
      .spyOn(telemetryStore, 'setKeepAwake')
      .mockImplementation(() => {});
    const resetSpy = jest.spyOn(telemetryStore, 'resetTripStats');

    const {getByTestId, getByText} = renderConsole();

    expect(getByTestId('console-rpm-value').props.children).toBe('2,800');
    expect(getByTestId('console-speed-value').props.children).toBe(58);
    expect(getByTestId('console-economy-value').props.children).toBe('41.2');
    expect(getByTestId('console-link-stats').props.children).toBe(
      '2.6 Hz, 210 ms',
    );
    expect(getByText('Oil, ok')).toBeTruthy();

    fireEvent.press(getByTestId('console-mock-button'));
    expect(mockSpy).toHaveBeenCalledTimes(1);

    fireEvent.press(getByTestId('console-awake-button'));
    expect(awakeSpy).toHaveBeenCalledWith(true);

    fireEvent.press(getByTestId('console-log-button'));
    expect(startLogSpy).toHaveBeenCalledTimes(1);

    fireEvent.press(getByTestId('console-reset-trip-button'));
    expect(resetSpy).toHaveBeenCalledTimes(1);

    mockSpy.mockRestore();
    startLogSpy.mockRestore();
    awakeSpy.mockRestore();
    resetSpy.mockRestore();
  });
});
