import {
  appendFile,
  exists,
  readFile,
  writeFile,
} from '@dr.pogodin/react-native-fs';
import {appendRideRows, createRideFile, saveAppState} from '../rideStorage';
import {DEFAULT_FUEL_TANK} from '../fuelEstimator';

jest.mock('@dr.pogodin/react-native-fs', () => ({
  DocumentDirectoryPath: '/mock-docs',
  exists: jest.fn(async () => true),
  mkdir: jest.fn(async () => {}),
  readFile: jest.fn(async () => '[]'),
  writeFile: jest.fn(async () => {}),
  appendFile: jest.fn(async () => {}),
  unlink: jest.fn(async () => {}),
}));

describe('rideStorage serialization lock', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (exists as jest.Mock).mockResolvedValue(true);
    (readFile as jest.Mock).mockResolvedValue('[]');
    (writeFile as jest.Mock).mockResolvedValue(undefined);
    (appendFile as jest.Mock).mockResolvedValue(undefined);
  });

  it('blocks createRideFile and saveAppState until an in-flight appendRideRows finishes', async () => {
    const events: string[] = [];
    let releaseFlush!: () => void;

    (appendFile as jest.Mock).mockImplementation(
      () =>
        new Promise<void>(resolve => {
          events.push('flush:start');
          releaseFlush = () => {
            events.push('flush:end');
            resolve();
          };
        }),
    );
    (writeFile as jest.Mock).mockImplementation(async (path: string) => {
      if (path.endsWith('.csv')) {
        events.push('createRide:csv');
      } else if (path.endsWith('rides_index.json')) {
        events.push('createRide:index');
      } else if (path.endsWith('app_state.json')) {
        events.push('saveAppState');
      }
    });

    const flushPromise = appendRideRows('/mock-docs/neurotorq/rides/old.csv', [
      {
        timestampMs: 1000,
        dtMs: 200,
        sweepMs: 120,
        rpm: 3000,
        speedKmh: 40,
        mapKpa: 50,
        throttlePct: 20,
        stftB1Pct: 0,
        iatC: 30,
        oilTempC: 80,
        fuelSys: 'CL',
        estFuelLh: 1.2,
        estKmpl: 33,
        slowPidPolled: '',
        polledPids: '010C',
        sweepHz: 5,
        cmdRateHz: 5,
        interCmdDelayMs: 0,
        writeNoResp: 0,
        appState: 'active',
        screenAwake: 0,
        extraPids: '',
        rawErrors: '',
      },
    ]);

    const newRidePromise = createRideFile(2000);
    const appStatePromise = saveAppState({
      fuelTank: {...DEFAULT_FUEL_TANK},
      lastAdapter: null,
    });

    // Wait a couple microtasks to confirm neither write started before flush finished
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(['flush:start']);

    releaseFlush();
    await Promise.all([flushPromise, newRidePromise, appStatePromise]);

    expect(events).toEqual([
      'flush:start',
      'flush:end',
      'createRide:csv',
      'createRide:index',
      'saveAppState',
    ]);
  });
});
