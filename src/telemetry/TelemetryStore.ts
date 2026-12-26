import {makeAutoObservable, runInAction} from 'mobx';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {AppState, type AppStateStatus} from 'react-native';

import {BleManagerTransport} from '../bluetooth/BleManagerTransport';
import {
  prefersWriteWithoutResponse,
  selectObdUartEndpoints,
} from '../bluetooth/gattDiscovery';
import type {
  BleAdapterState,
  BluetoothTransport,
  DisconnectInfo,
  DiscoveredDevice,
  GattProfile,
  UartEndpoints,
} from '../bluetooth/types';
import {setKeepScreenAwake} from '../native/keepAwake';
import {
  obd2Native,
  USE_NATIVE_OBD2,
  type NativeObd2SampleBatch,
  type NativeObd2State,
} from '../native/obd2Native';
import {Elm327Client} from '../obd/elm327Client';
import {
  createCb350MockResponder,
  MockBluetoothTransport,
  type MockResponder,
} from '../obd/mockTransport';
import {
  chunkPids,
  formatMultiPidHex,
  formatPidHex,
  getPidMeta,
  hasKnownByteCount,
} from '../obd/pids';
import type {
  DecodedPidValue,
  ElmInitReport,
  PidMetricSnapshot,
} from '../obd/types';
import type {RideCsvRow, RideSummary} from './csvFormat';
import {
  classifyRidingState,
  DEFAULT_FUEL_TANK,
  estimateConservativeRangeKm,
  estimateFuelRateWithMode,
  type FuelModelMode,
  type FuelTankState,
  integrateDistanceKm,
  integrateFuelUsedL,
} from './fuelEstimator';
import {
  appendRideRows,
  createRideFile,
  deleteRide,
  inspectRideCsvTail,
  loadAppState,
  loadRidesIndex,
  resolveRideFilePath,
  saveAppState,
  saveRidesIndex,
  type SavedAdapterInfo,
  shareRideCsv,
  upsertRideSummary,
} from './rideStorage';
import {
  deleteRideFromDb,
  insertRideBucketInDb,
  upsertRideInDb,
} from './rideDatabase';
import {
  type LiveContextSnapshot,
  TelemetryRingBuffer,
} from './rollingAggregator';
import {
  computeRollingHz,
  createInitialMetrics,
  sortSupportedPids,
  updateMetricSample,
} from './telemetryProfiler';
import {
  createDefaultPidModes,
  DEFAULT_INTER_CMD_DELAY_MS,
  filterSupported,
  ONCE_ON_CONNECT_PIDS,
  parseMonitorStatusHex,
  pickNextSlowPid,
  type HealthCheckSnapshot,
  type PidPollMode,
} from './tieredPoller';

const FUEL_MODEL_STORAGE_KEY = 'neurotorq.fuelModelMode';
const CSV_FLUSH_THRESHOLD = 15; // ~3 s @ 5 Hz
const CSV_FLUSH_INTERVAL_MS = 3000;
const DB_BUCKET_INTERVAL_MS = 60_000; // 1-min rollup into WatermelonDB
const UI_THROTTLE_MS = 200; // Max 5 Hz only when Ride tab is active
const ERROR_BACKOFF_BASE_MS = 250; // 250 -> 500 -> 1000 -> 2000 ms
const ERROR_BACKOFF_MAX_MS = 2000;
export const MAX_CONSECUTIVE_POLL_ERRORS = 4;
export const CONNECT_TIMEOUT_MS = 12_000;
export const DISCOVER_GATT_TIMEOUT_MS = 8_000;
export const DETACH_TIMEOUT_MS = 2_000;
export const DISCONNECT_TIMEOUT_MS = 2_000;

function raceTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  });
}

/**
 * Exponential backoff delay for consecutive failed OBD2 sweeps so a failing
 * BLE write/read never spins the polling loop tightly.
 */
export function computeErrorBackoffMs(consecutiveErrors: number): number {
  if (consecutiveErrors <= 0) {
    return 0;
  }
  const exponent = Math.min(consecutiveErrors - 1, 3);
  return Math.min(
    ERROR_BACKOFF_MAX_MS,
    ERROR_BACKOFF_BASE_MS * Math.pow(2, exponent),
  );
}

/**
 * Headless singleton owning BLE polling, fuel integration, ring-buffer
 * aggregation, batched CSV writes, and WatermelonDB ride rollups.
 * Decoupled from React root state so chat streaming & background BLE run cleanly.
 */
class TelemetryStore {
  transport: BluetoothTransport = new BleManagerTransport();
  useNativeObd2: boolean = USE_NATIVE_OBD2;
  isMockMode = false;
  elmClient: Elm327Client | null = null;
  readonly ringBuffer = new TelemetryRingBuffer(1500); // 5 min @ 5 Hz

  bleState: BleAdapterState = 'unknown';
  isScanning = false;
  devices: DiscoveredDevice[] = [];
  connectedDeviceId: string | null = null;
  connectedDeviceName: string | null = null;
  connectingDeviceId: string | null = null;
  gattProfile: GattProfile | null = null;
  selectedEndpoints: UartEndpoints | null = null;
  writeWithoutResponse = false;
  initReport: ElmInitReport | null = null;
  statusMessage = 'Ready to scan';
  errorMessage: string | null = null;
  lastDisconnectInfo: DisconnectInfo | null = null;

  supportedPids: number[] = [];
  pidModes: Record<number, PidPollMode> = {};
  metrics: Record<number, PidMetricSnapshot> = {};
  interCmdDelayMs = DEFAULT_INTER_CMD_DELAY_MS;
  isPolling = false;
  isRecording = false;
  keepScreenAwake = false;

  sweepHz = 0;
  cmdRateHz = 0;
  avgLatencyMs: number | null = null;
  minLatencyMs: number | null = null;
  maxLatencyMs: number | null = null;
  totalCommands = 0;
  totalErrors = 0;

  fuelModelMode: FuelModelMode = 'ols';
  fuelTank: FuelTankState = {...DEFAULT_FUEL_TANK};
  lastAdapter: SavedAdapterInfo | null = null;
  healthCheck: HealthCheckSnapshot = {
    milOn: null,
    dtcCount: null,
    milDistanceKm: null,
    obdStandard: null,
    checkedAtMs: 0,
  };
  rides: RideSummary[] = [];
  activeRide: RideSummary | null = null;

  // Throttled live view snapshot (updated only when Ride UI is active)
  rideScreenVisible = false;
  uiTick = 0;

  private initialized = false;
  private pollingLoopActive = false;
  private pollGeneration = 0;
  private connectGeneration = 0;
  private clearingConnection = false;
  private csvBuffer: RideCsvRow[] = [];
  private lastFlushMs = 0;
  private lastUiEmitMs = 0;
  private lastBucketMs = 0;
  private lastSpeedKmh: number | null = null;
  private lastFuelRateLh: number | null = null;
  private lastSampleAtMs = 0;
  private activeRideRpmSum = 0;
  private activeRideRpmCount = 0;
  private tripDistanceKm = 0;
  private tripFuelUsedL = 0;
  private tripDurationMs = 0;
  private tripRpmSum = 0;
  private tripRpmCount = 0;
  private lastSlowPolledAt: Record<number, number> = {};
  private preMockInterCmdDelayMs: number | null = null;
  private sweepTimestamps: number[] = [];
  private cmdTimestamps: number[] = [];
  private appState: AppStateStatus =
    (AppState.currentState as AppStateStatus) ?? 'active';
  private visibleTelemetryScreens = new Set<string>();
  private bleStateUnsub: (() => void) | null = null;
  private disconnectUnsub: (() => void) | null = null;
  private nativeStateUnsub: (() => void) | null = null;
  private nativeSamplesUnsub: (() => void) | null = null;
  private nativeConnectWaiter: ((ok: boolean) => void) | null = null;
  private nativeConnectTimer: ReturnType<typeof setTimeout> | null = null;
  private appStateSub: {remove(): void} | null = null;

  constructor() {
    makeAutoObservable<
      this,
      | 'transport'
      | 'elmClient'
      | 'ringBuffer'
      | 'pollingLoopActive'
      | 'pollGeneration'
      | 'connectGeneration'
      | 'clearingConnection'
      | 'csvBuffer'
      | 'lastFlushMs'
      | 'lastUiEmitMs'
      | 'lastBucketMs'
      | 'lastSpeedKmh'
      | 'lastFuelRateLh'
      | 'lastSampleAtMs'
      | 'activeRideRpmSum'
      | 'activeRideRpmCount'
      | 'tripDistanceKm'
      | 'tripFuelUsedL'
      | 'tripDurationMs'
      | 'tripRpmSum'
      | 'tripRpmCount'
      | 'lastSlowPolledAt'
      | 'preMockInterCmdDelayMs'
      | 'sweepTimestamps'
      | 'cmdTimestamps'
      | 'visibleTelemetryScreens'
      | 'bleStateUnsub'
      | 'disconnectUnsub'
      | 'nativeStateUnsub'
      | 'nativeSamplesUnsub'
      | 'nativeConnectWaiter'
      | 'nativeConnectTimer'
      | 'appStateSub'
    >(this, {
      transport: false,
      elmClient: false,
      ringBuffer: false,
      pollingLoopActive: false,
      pollGeneration: false,
      connectGeneration: false,
      clearingConnection: false,
      csvBuffer: false,
      lastFlushMs: false,
      lastUiEmitMs: false,
      lastBucketMs: false,
      lastSpeedKmh: false,
      lastFuelRateLh: false,
      lastSampleAtMs: false,
      activeRideRpmSum: false,
      activeRideRpmCount: false,
      tripDistanceKm: false,
      tripFuelUsedL: false,
      tripDurationMs: false,
      tripRpmSum: false,
      tripRpmCount: false,
      lastSlowPolledAt: false,
      preMockInterCmdDelayMs: false,
      sweepTimestamps: false,
      cmdTimestamps: false,
      visibleTelemetryScreens: false,
      bleStateUnsub: false,
      disconnectUnsub: false,
      nativeStateUnsub: false,
      nativeSamplesUnsub: false,
      nativeConnectWaiter: false,
      nativeConnectTimer: false,
      appStateSub: false,
    });
  }

  async init(): Promise<void> {
    if (this.initialized) {
      return;
    }
    this.initialized = true;

    try {
      const [appStateData, loadedRides, savedFuelMode] = await Promise.all([
        loadAppState(),
        loadRidesIndex(),
        AsyncStorage.getItem(FUEL_MODEL_STORAGE_KEY),
      ]);
      const resolvedFuelMode: FuelModelMode =
        savedFuelMode === 'speed-density' || savedFuelMode === 'ols'
          ? savedFuelMode
          : this.fuelModelMode;

      // Close any orphaned rides left with endedAtMs === null (e.g. app killed
      // or rebuilt mid-ride) so their duration never keeps ticking against Date.now().
      let repairedAny = false;
      const ridesData = await Promise.all(
        loadedRides.map(async ride => {
          const resolvedPath = await resolveRideFilePath(ride);
          const effectivePath = resolvedPath ?? ride.filePath;
          const pathChanged = effectivePath !== ride.filePath;
          if (ride.endedAtMs !== null) {
            if (!pathChanged) {
              return ride;
            }
            repairedAny = true;
            return {...ride, filePath: effectivePath};
          }
          repairedAny = true;
          const tail = await inspectRideCsvTail(effectivePath);
          const closed: RideSummary = {
            ...ride,
            filePath: effectivePath,
            endedAtMs: tail.lastTimestampMs ?? ride.startedAtMs,
            rowCount: Math.max(ride.rowCount, tail.rowCount),
          };
          await upsertRideInDb(closed, resolvedFuelMode).catch(() => {});
          return closed;
        }),
      );
      if (repairedAny) {
        await saveRidesIndex(ridesData).catch(() => {});
      }

      runInAction(() => {
        this.fuelTank = appStateData.fuelTank;
        this.lastAdapter = appStateData.lastAdapter;
        this.rides = ridesData;
        this.fuelModelMode = resolvedFuelMode;
      });
    } catch {
      // Defaults remain active
    }

    if (this.useNativeObd2 && !this.isMockMode) {
      this.bindNativeListeners();
    } else {
      try {
        await this.transport.start();
        const state = await this.transport.checkState();
        runInAction(() => {
          this.bleState = state;
        });
        this.bindTransportListeners();
      } catch (err) {
        runInAction(() => {
          this.errorMessage =
            err instanceof Error ? err.message : 'BLE start failed';
        });
      }
    }

    this.appStateSub = AppState.addEventListener('change', next => {
      this.appState = next;
      if (next === 'background') {
        // Flush pending CSV rows safely when entering background; keep BLE alive!
        this.flushCsvBuffer().catch(() => {});
      }
    });
  }

  private bindTransportListeners(): void {
    this.bleStateUnsub?.();
    this.bleStateUnsub = null;
    this.disconnectUnsub?.();
    this.disconnectUnsub = null;

    this.bleStateUnsub = this.transport.onStateChange(next => {
      runInAction(() => {
        this.bleState = next;
      });
      if (
        !this.isMockMode &&
        (next === 'off' || next === 'unauthorized' || next === 'unsupported') &&
        (this.connectedDeviceId ||
          this.connectingDeviceId ||
          this.pollingLoopActive ||
          this.elmClient)
      ) {
        this.connectGeneration += 1;
        this.clearConnectionState('Bluetooth turned off').catch(() => {});
      }
    });
    this.disconnectUnsub =
      this.transport.onDisconnect?.((deviceId, info) => {
        if (this.isMockMode) {
          return;
        }
        const matchesActive = this.connectedDeviceId === deviceId;
        const matchesConnecting = this.connectingDeviceId === deviceId;
        if (!matchesActive && !matchesConnecting) {
          return;
        }
        if (matchesConnecting) {
          this.connectGeneration += 1;
        }
        runInAction(() => {
          this.lastDisconnectInfo = info ?? null;
        });
        this.clearConnectionState('Disconnected').catch(() => {});
      }) ?? null;
  }

  private bindNativeListeners(): void {
    this.unbindNativeListeners();
    this.nativeStateUnsub = obd2Native.observeState(state => {
      this.handleNativeState(state);
    });
    this.nativeSamplesUnsub = obd2Native.observeSamples(batch => {
      this.handleNativeSamples(batch);
    });
  }

  private unbindNativeListeners(): void {
    this.nativeStateUnsub?.();
    this.nativeStateUnsub = null;
    this.nativeSamplesUnsub?.();
    this.nativeSamplesUnsub = null;
    this.settleNativeConnect(false);
  }

  private settleNativeConnect(ok: boolean): void {
    if (this.nativeConnectTimer !== null) {
      clearTimeout(this.nativeConnectTimer);
      this.nativeConnectTimer = null;
    }
    const waiter = this.nativeConnectWaiter;
    this.nativeConnectWaiter = null;
    waiter?.(ok);
  }

  private handleNativeState(state: NativeObd2State): void {
    if (this.isMockMode) {
      return;
    }
    const prevConnected = this.connectedDeviceId;
    const prevConnecting = this.connectingDeviceId;

    const nextModes: Record<number, PidPollMode> = {};
    for (const [k, v] of Object.entries(state.pidModes ?? {})) {
      const pid = Number(k);
      if (Number.isFinite(pid)) {
        nextModes[pid] = v;
      }
    }

    const becameConnected =
      prevConnected === null && state.connectedDeviceId !== null;
    const becameDisconnected =
      prevConnected !== null && state.connectedDeviceId === null;

    if (becameDisconnected) {
      this.clearConnectionState(state.statusMessage || 'Disconnected', {
        clearError: !state.errorMessage,
      }).catch(() => {});
      runInAction(() => {
        this.bleState = state.bleState;
        this.isScanning = state.isScanning;
        this.devices = state.devices;
        this.errorMessage = state.errorMessage;
      });
      this.settleNativeConnect(false);
      return;
    }

    runInAction(() => {
      this.bleState = state.bleState;
      this.isScanning = state.isScanning;
      this.isPolling = state.isPolling;
      this.devices = state.devices;
      this.connectedDeviceId = state.connectedDeviceId;
      this.connectedDeviceName = state.connectedDeviceName;
      this.connectingDeviceId = state.connectingDeviceId;
      this.selectedEndpoints = state.endpoints;
      this.writeWithoutResponse = state.writeWithoutResponse;
      this.initReport = state.initReport;
      this.supportedPids = state.supportedPids;
      this.pidModes = nextModes;
      if (state.healthCheck) {
        this.healthCheck = state.healthCheck;
      }
      this.statusMessage = state.statusMessage;
      this.errorMessage = state.errorMessage;
      this.sweepHz = state.sweepHz;
      this.cmdRateHz = state.cmdRateHz;
      this.avgLatencyMs = state.avgLatencyMs;
      this.minLatencyMs = state.minLatencyMs;
      this.maxLatencyMs = state.maxLatencyMs;
      this.totalCommands = state.totalCommands;
      this.totalErrors = state.totalErrors;
      if (becameConnected) {
        this.metrics = createInitialMetrics(state.supportedPids);
        if (state.endpoints && state.connectedDeviceId) {
          this.lastAdapter = {
            deviceId: state.connectedDeviceId,
            name: state.connectedDeviceName,
            endpoints: state.endpoints,
          };
        }
      }
    });

    if (becameConnected) {
      if (state.endpoints && state.connectedDeviceId) {
        saveAppState({
          fuelTank: this.fuelTank,
          lastAdapter: {
            deviceId: state.connectedDeviceId,
            name: state.connectedDeviceName,
            endpoints: state.endpoints,
          },
        }).catch(() => {});
      }
      this.settleNativeConnect(true);
    } else if (
      prevConnecting !== null &&
      state.connectingDeviceId === null &&
      state.connectedDeviceId === null
    ) {
      this.settleNativeConnect(false);
    }
  }

  private handleNativeSamples(batch: NativeObd2SampleBatch): void {
    if (this.isMockMode || !this.connectedDeviceId) {
      return;
    }
    this.sweepHz = batch.sweepHz;
    this.cmdRateHz = batch.cmdRateHz;
    this.avgLatencyMs = batch.avgLatencyMs;
    this.minLatencyMs = batch.minLatencyMs;
    this.maxLatencyMs = batch.maxLatencyMs;
    this.totalCommands = batch.totalCommands;
    this.totalErrors = batch.totalErrors;
    this.writeWithoutResponse = batch.writeWithoutResponse;

    for (const d of batch.decoded) {
      this.metrics[d.pidNumber] = updateMetricSample(
        this.metrics[d.pidNumber],
        d.pidNumber,
        batch.sweepMs,
        d,
        null,
        batch.timestampMs,
      );
    }

    this.ingestSweep(
      batch.timestampMs,
      batch.sweepMs,
      batch.fastPids,
      batch.slowPidPolled,
      batch.sweepErrors,
    );

    if (
      this.rideScreenVisible &&
      batch.timestampMs - this.lastUiEmitMs >= UI_THROTTLE_MS
    ) {
      this.lastUiEmitMs = batch.timestampMs;
      runInAction(() => {
        this.uiTick += 1;
      });
    }
  }

  dispose(): void {
    this.stopPolling();
    this.connectGeneration += 1;
    this.unbindNativeListeners();
    this.bleStateUnsub?.();
    this.bleStateUnsub = null;
    this.disconnectUnsub?.();
    this.disconnectUnsub = null;
    this.transport.dispose?.();
    this.appStateSub?.remove();
    this.appStateSub = null;
    this.initialized = false;
  }

  resetTripStats(): void {
    this.tripDistanceKm = 0;
    this.tripFuelUsedL = 0;
    this.tripDurationMs = 0;
    this.tripRpmSum = 0;
    this.tripRpmCount = 0;
    this.uiTick += 1;
  }

  setRideScreenVisible(visible: boolean, source: string = 'default'): void {
    if (visible) {
      this.visibleTelemetryScreens.add(source);
    } else {
      this.visibleTelemetryScreens.delete(source);
    }
    const nextVisible = this.visibleTelemetryScreens.size > 0;
    this.rideScreenVisible = nextVisible;
    if (nextVisible) {
      this.uiTick += 1;
    }
  }

  setFuelModelMode(mode: FuelModelMode): void {
    this.fuelModelMode = mode;
    AsyncStorage.setItem(FUEL_MODEL_STORAGE_KEY, mode).catch(() => {});
  }

  setKeepAwake(enabled: boolean): void {
    this.keepScreenAwake = enabled;
    setKeepScreenAwake(enabled);
  }

  async refillTank(): Promise<void> {
    this.fuelTank = {
      ...this.fuelTank,
      remainingL: this.fuelTank.capacityL,
      lastRefillAtMs: Date.now(),
    };
    await saveAppState({
      fuelTank: this.fuelTank,
      lastAdapter: this.lastAdapter,
    }).catch(() => {});
  }

  setPidMode(pid: number, mode: PidPollMode): void {
    this.pidModes = {...this.pidModes, [pid]: mode};
    if (this.useNativeObd2 && !this.isMockMode) {
      obd2Native.setPidMode(pid, mode);
    }
  }

  async startScan(): Promise<void> {
    if (
      !this.isMockMode &&
      (this.bleState === 'off' ||
        this.bleState === 'unauthorized' ||
        this.bleState === 'unsupported')
    ) {
      runInAction(() => {
        this.isScanning = false;
        this.errorMessage =
          this.bleState === 'unauthorized'
            ? 'Bluetooth permission denied'
            : 'Bluetooth is unavailable';
        this.statusMessage = this.errorMessage;
      });
      return;
    }
    this.errorMessage = null;
    this.devices = [];
    this.isScanning = true;
    this.statusMessage = 'Scanning for ELM327 adapters...';
    if (this.useNativeObd2 && !this.isMockMode) {
      obd2Native.startScan(8);
      return;
    }
    try {
      await this.transport.scan(
        8,
        device => {
          runInAction(() => {
            if (!this.devices.some(d => d.id === device.id)) {
              this.devices = [...this.devices, device].sort(
                (a, b) => (b.rssi ?? -100) - (a.rssi ?? -100),
              );
            }
          });
        },
        () => {
          runInAction(() => {
            this.isScanning = false;
            this.statusMessage = `Found ${this.devices.length} BLE device(s)`;
          });
        },
      );
    } catch (err) {
      runInAction(() => {
        this.isScanning = false;
        this.errorMessage = err instanceof Error ? err.message : 'Scan failed';
      });
    }
  }

  async stopScan(): Promise<void> {
    if (this.useNativeObd2 && !this.isMockMode) {
      obd2Native.stopScan();
      runInAction(() => {
        this.isScanning = false;
      });
      return;
    }
    await this.transport.stopScan().catch(() => {});
    runInAction(() => {
      this.isScanning = false;
    });
  }

  async connectDevice(
    device: DiscoveredDevice,
    savedEndpoints?: UartEndpoints,
  ): Promise<boolean> {
    if (this.connectingDeviceId !== null) {
      return false;
    }
    if (
      !this.isMockMode &&
      (this.bleState === 'off' ||
        this.bleState === 'unauthorized' ||
        this.bleState === 'unsupported')
    ) {
      runInAction(() => {
        this.errorMessage =
          this.bleState === 'unauthorized'
            ? 'Bluetooth permission denied'
            : 'Bluetooth is unavailable';
        this.statusMessage = this.errorMessage;
      });
      return false;
    }

    const connectGen = ++this.connectGeneration;
    if (this.useNativeObd2 && !this.isMockMode) {
      this.settleNativeConnect(false);
      runInAction(() => {
        this.errorMessage = null;
        this.lastDisconnectInfo = null;
        this.connectingDeviceId = device.id;
        this.statusMessage = `Connecting to ${device.name ?? device.id}...`;
      });
      const result = new Promise<boolean>(resolve => {
        this.nativeConnectWaiter = resolve;
        this.nativeConnectTimer = setTimeout(
          () => {
            if (connectGen === this.connectGeneration) {
              obd2Native.disconnect();
              this.settleNativeConnect(false);
            }
          },
          CONNECT_TIMEOUT_MS + DISCOVER_GATT_TIMEOUT_MS + 10_000,
        );
      });
      obd2Native.connect(device.id, device.name, savedEndpoints ?? null);
      return result;
    }
    let localClient: Elm327Client | null = null;
    const isStale = () => connectGen !== this.connectGeneration;
    const safeDisconnect = () =>
      raceTimeout(
        this.transport.disconnect(device.id),
        DISCONNECT_TIMEOUT_MS,
        'disconnect',
      ).catch(() => {});

    // Tear down any stale polling loop or half-open ELM client before reconnecting.
    this.stopPolling();
    if (this.elmClient) {
      const staleClient = this.elmClient;
      this.elmClient = null;
      await raceTimeout(
        staleClient.detach(),
        DETACH_TIMEOUT_MS,
        'detach',
      ).catch(() => {});
    }
    if (isStale()) {
      return false;
    }

    runInAction(() => {
      this.errorMessage = null;
      this.lastDisconnectInfo = null;
      this.connectingDeviceId = device.id;
      this.statusMessage = `Connecting to ${device.name ?? device.id}...`;
    });

    try {
      await this.stopScan();
      if (isStale()) {
        await safeDisconnect();
        return false;
      }
      await raceTimeout(
        this.transport.connect(device.id),
        CONNECT_TIMEOUT_MS,
        'connect',
      );
      if (isStale()) {
        await safeDisconnect();
        return false;
      }
      const profile = await raceTimeout(
        this.transport.discoverGatt(device.id),
        DISCOVER_GATT_TIMEOUT_MS,
        'discoverGatt',
      );
      if (isStale()) {
        await safeDisconnect();
        return false;
      }
      const endpoints = savedEndpoints ?? selectObdUartEndpoints(profile);
      if (!endpoints) {
        throw new Error('Could not detect UART RX/TX characteristics');
      }
      const writeNoResp = prefersWriteWithoutResponse(endpoints.tx);
      const client = new Elm327Client(this.transport, {
        deviceId: device.id,
        endpoints: {...endpoints, writeWithoutResponse: writeNoResp},
        interCommandDelayMs: this.interCmdDelayMs,
      });
      localClient = client;
      await client.attach();
      if (isStale()) {
        await raceTimeout(client.detach(), DETACH_TIMEOUT_MS, 'detach').catch(
          () => {},
        );
        await safeDisconnect();
        return false;
      }
      const initReport = await client.initialize();
      if (isStale()) {
        await raceTimeout(client.detach(), DETACH_TIMEOUT_MS, 'detach').catch(
          () => {},
        );
        await safeDisconnect();
        return false;
      }
      this.elmClient = client;
      const sorted = sortSupportedPids(initReport.supportedPids);
      const modes = createDefaultPidModes(sorted);
      const initialMetrics = createInitialMetrics(sorted);

      const saved: SavedAdapterInfo = {
        deviceId: device.id,
        name: device.name,
        endpoints,
      };

      runInAction(() => {
        this.connectedDeviceId = device.id;
        this.connectedDeviceName = device.name;
        this.gattProfile = profile;
        this.selectedEndpoints = endpoints;
        this.writeWithoutResponse = writeNoResp;
        this.initReport = initReport;
        this.supportedPids = sorted;
        this.pidModes = modes;
        this.metrics = initialMetrics;
        if (!this.isMockMode) {
          this.lastAdapter = saved;
        }
        this.statusMessage = this.isMockMode
          ? 'Mock OBD2 connected (~5 Hz)'
          : `Connected (${initReport.protocol ?? 'OBD2'})`;
      });

      if (!this.isMockMode) {
        await saveAppState({
          fuelTank: this.fuelTank,
          lastAdapter: saved,
        }).catch(() => {});
      }
      if (isStale() || this.connectedDeviceId !== device.id) {
        return false;
      }
      await this.runHealthCheck(sorted);
      if (isStale() || this.connectedDeviceId !== device.id) {
        return false;
      }
      this.startPolling();
      return true;
    } catch (err) {
      if (localClient) {
        await raceTimeout(
          localClient.detach(),
          DETACH_TIMEOUT_MS,
          'detach',
        ).catch(() => {});
        if (this.elmClient === localClient) {
          this.elmClient = null;
        }
      }
      // Explicitly cancel the pending/half-open CoreBluetooth connection.
      await safeDisconnect();
      if (!isStale()) {
        runInAction(() => {
          this.connectedDeviceId = null;
          this.connectedDeviceName = null;
          this.gattProfile = null;
          this.selectedEndpoints = null;
          this.initReport = null;
          this.elmClient = null;
          this.errorMessage =
            err instanceof Error ? err.message : 'Connection failed';
          this.statusMessage = 'Connection failed';
        });
      }
      return false;
    } finally {
      if (!isStale()) {
        runInAction(() => {
          this.connectingDeviceId = null;
        });
      }
    }
  }

  async cancelConnect(): Promise<void> {
    const id = this.connectingDeviceId;
    this.connectGeneration += 1;
    if (this.useNativeObd2 && !this.isMockMode) {
      this.settleNativeConnect(false);
      runInAction(() => {
        this.connectingDeviceId = null;
        this.errorMessage = null;
        this.statusMessage = 'Connection cancelled';
      });
      obd2Native.disconnect();
      return;
    }
    const staleClient = this.elmClient;
    this.elmClient = null;
    runInAction(() => {
      this.connectingDeviceId = null;
      this.errorMessage = null;
      this.statusMessage = 'Connection cancelled';
    });
    if (staleClient) {
      await raceTimeout(
        staleClient.detach(),
        DETACH_TIMEOUT_MS,
        'detach',
      ).catch(() => {});
    }
    if (id) {
      // Explicitly cancel the pending native CoreBluetooth connect() call.
      await raceTimeout(
        this.transport.disconnect(id),
        DISCONNECT_TIMEOUT_MS,
        'disconnect',
      ).catch(() => {});
    }
  }

  async reconnectLastAdapter(): Promise<boolean> {
    if (!this.lastAdapter) {
      return false;
    }
    return this.connectDevice(
      {
        id: this.lastAdapter.deviceId,
        name: this.lastAdapter.name,
        rssi: -100,
        serviceUUIDs: [],
      },
      this.lastAdapter.endpoints,
    );
  }

  async startMockSession(responder?: MockResponder): Promise<boolean> {
    await this.disconnect();
    this.preMockInterCmdDelayMs = this.interCmdDelayMs;
    this.transport = new MockBluetoothTransport(
      responder ?? createCb350MockResponder(),
    );
    runInAction(() => {
      this.isMockMode = true;
      // Keep mock sweeps around ~5 Hz instead of spinning at 5 ms/command.
      this.interCmdDelayMs = Math.max(this.interCmdDelayMs, 180);
    });
    const ok = await this.connectDevice({
      id: 'MOCK-ELM327',
      name: 'Mock CB350RS OBD2',
      rssi: -52,
      serviceUUIDs: ['FFF0'],
    });
    if (!ok) {
      this.restoreRealTransport();
    }
    return ok;
  }

  async stopMockSession(): Promise<void> {
    await this.disconnect();
    this.restoreRealTransport();
  }

  private restoreRealTransport(): void {
    this.transport.dispose?.();
    this.transport = new BleManagerTransport();
    const restoreDelay = this.preMockInterCmdDelayMs;
    this.preMockInterCmdDelayMs = null;
    runInAction(() => {
      this.isMockMode = false;
      if (restoreDelay !== null) {
        this.interCmdDelayMs = restoreDelay;
      }
    });
    if (this.useNativeObd2) {
      this.bindNativeListeners();
    } else {
      this.transport.start().catch(() => {});
      this.bindTransportListeners();
    }
  }

  private async clearConnectionState(
    reason: string,
    options?: {clearError?: boolean},
  ): Promise<void> {
    if (this.clearingConnection) {
      return;
    }
    this.clearingConnection = true;
    try {
      // 1. Stop polling and flip UI/connection state synchronously so slow
      // BLE teardown or disk/DB flushes never leave the app stuck "Connected".
      this.stopPolling();
      const client = this.elmClient;
      this.elmClient = null;
      const shouldStopRecording = this.isRecording && this.activeRide !== null;
      const rideSnapshot = shouldStopRecording
        ? ({...this.activeRide!} as RideSummary)
        : null;
      const pendingRows = shouldStopRecording
        ? this.csvBuffer.splice(0, this.csvBuffer.length)
        : [];
      const fuelTankSnapshot = {...this.fuelTank};
      const lastAdapterSnapshot = this.lastAdapter;
      const fuelModelSnapshot = this.fuelModelMode;

      runInAction(() => {
        this.connectedDeviceId = null;
        this.connectedDeviceName = null;
        this.connectingDeviceId = null;
        this.gattProfile = null;
        this.selectedEndpoints = null;
        this.initReport = null;
        this.supportedPids = [];
        this.pidModes = {};
        this.metrics = {};
        this.sweepHz = 0;
        this.cmdRateHz = 0;
        this.healthCheck = {
          milOn: null,
          dtcCount: null,
          milDistanceKm: null,
          obdStandard: null,
          checkedAtMs: 0,
        };
        this.statusMessage = reason;
        if (options?.clearError) {
          this.errorMessage = null;
        }
        if (shouldStopRecording) {
          this.isRecording = false;
          this.activeRide = null;
        }
      });

      this.lastSampleAtMs = 0;
      this.lastSpeedKmh = null;
      this.lastFuelRateLh = null;
      this.lastSlowPolledAt = {};
      this.sweepTimestamps = [];
      this.cmdTimestamps = [];

      // 2. Kick off ride finalization without blocking BLE teardown.
      // rideStorage's lock ensures any later createRideFile/saveAppState waits.
      if (rideSnapshot) {
        this.finalizeRideSnapshot(
          rideSnapshot,
          pendingRows,
          fuelTankSnapshot,
          lastAdapterSnapshot,
          fuelModelSnapshot,
        ).catch(() => {});
      }

      // 3. Detach ELM client with a bounded timeout so hung stopNotifications
      // during an ignition-off brownout can never stall teardown.
      if (client) {
        await raceTimeout(client.detach(), DETACH_TIMEOUT_MS, 'detach').catch(
          () => {},
        );
      }
    } finally {
      this.clearingConnection = false;
    }
  }

  private async finalizeRideSnapshot(
    ride: RideSummary,
    pendingRows: RideCsvRow[],
    fuelTank: FuelTankState,
    lastAdapter: SavedAdapterInfo | null,
    fuelModel: FuelModelMode,
  ): Promise<void> {
    if (pendingRows.length > 0) {
      await appendRideRows(ride.filePath, pendingRows).catch(() => {});
    }
    const finished: RideSummary = {...ride, endedAtMs: Date.now()};
    await upsertRideSummary(finished).catch(() => {});
    await upsertRideInDb(finished, fuelModel).catch(() => {});
    await saveAppState({
      fuelTank,
      lastAdapter,
    }).catch(() => {});
    runInAction(() => {
      this.rides = this.rides.map(r => (r.id === finished.id ? finished : r));
    });
  }

  async disconnect(): Promise<void> {
    const id = this.connectedDeviceId ?? this.connectingDeviceId;
    this.connectGeneration += 1;
    if (this.useNativeObd2 && !this.isMockMode) {
      this.settleNativeConnect(false);
      obd2Native.disconnect();
      await this.clearConnectionState('Disconnected', {clearError: true});
      return;
    }
    await this.clearConnectionState('Disconnected', {clearError: true});
    if (id) {
      await raceTimeout(
        this.transport.disconnect(id),
        DISCONNECT_TIMEOUT_MS,
        'disconnect',
      ).catch(() => {});
    }
    if (this.isMockMode) {
      this.restoreRealTransport();
    }
  }

  private async runHealthCheck(supported: number[]): Promise<void> {
    const pids = filterSupported(ONCE_ON_CONNECT_PIDS, supported);
    let milOn: boolean | null = null;
    let dtcCount: number | null = null;
    let milDistanceKm: number | null = null;
    let obdStandard: string | null = null;

    if (!this.elmClient) {
      return;
    }
    for (const pid of pids) {
      try {
        const res = await this.elmClient.queryPidNumber(pid);
        if (res.decoded) {
          if (pid === 0x01) {
            const parsed = parseMonitorStatusHex(res.decoded.rawHex);
            if (parsed) {
              milOn = parsed.milOn;
              dtcCount = parsed.dtcCount;
            }
          } else if (pid === 0x21) {
            milDistanceKm = res.decoded.numericValue;
          } else if (pid === 0x1c) {
            obdStandard = res.decoded.formatted;
          }
        }
      } catch {
        // Best-effort health check
      }
    }

    runInAction(() => {
      this.healthCheck = {
        milOn,
        dtcCount,
        milDistanceKm,
        obdStandard,
        checkedAtMs: Date.now(),
      };
    });
  }

  startPolling(): void {
    if (this.useNativeObd2 && !this.isMockMode) {
      return;
    }
    if (!this.connectedDeviceId || this.pollingLoopActive) {
      return;
    }
    const gen = ++this.pollGeneration;
    this.pollingLoopActive = true;
    this.isPolling = true;
    this.lastBucketMs = Date.now();
    this.runPollLoop(gen).catch(() => {});
  }

  stopPolling(): void {
    this.pollGeneration++;
    this.pollingLoopActive = false;
    this.isPolling = false;
  }

  async startRideRecording(): Promise<void> {
    if (this.isRecording) {
      return;
    }
    const now = Date.now();
    this.csvBuffer = [];
    this.lastFlushMs = now;
    this.lastSampleAtMs = 0;
    this.lastSpeedKmh = null;
    this.lastFuelRateLh = null;
    const summary = await createRideFile(now);
    summary.milOn = this.healthCheck.milOn;
    summary.dtcCount = this.healthCheck.dtcCount;
    summary.milDistanceKm = this.healthCheck.milDistanceKm;
    await upsertRideInDb(summary, this.fuelModelMode).catch(() => {});
    runInAction(() => {
      this.activeRide = summary;
      this.isRecording = true;
      this.rides = [{...summary}, ...this.rides];
      this.lastBucketMs = now;
      this.activeRideRpmSum = 0;
      this.activeRideRpmCount = 0;
    });
    if (!this.pollingLoopActive && this.connectedDeviceId) {
      this.startPolling();
    }
  }

  async stopRideRecording(): Promise<void> {
    if (!this.isRecording || !this.activeRide) {
      return;
    }
    await this.flushCsvBuffer();
    const ride = this.activeRide;
    const finished: RideSummary = {...ride, endedAtMs: Date.now()};
    this.csvBuffer = [];
    this.lastSampleAtMs = 0;
    this.lastSpeedKmh = null;
    this.lastFuelRateLh = null;
    await upsertRideSummary(finished).catch(() => {});
    await upsertRideInDb(finished, this.fuelModelMode).catch(() => {});
    await saveAppState({
      fuelTank: this.fuelTank,
      lastAdapter: this.lastAdapter,
    }).catch(() => {});
    runInAction(() => {
      this.isRecording = false;
      this.activeRide = null;
      this.rides = this.rides.map(r => (r.id === finished.id ? finished : r));
    });
  }

  async removeRide(summary: RideSummary): Promise<void> {
    const next = await deleteRide(summary);
    await deleteRideFromDb(summary.id).catch(() => {});
    runInAction(() => {
      this.rides = next;
    });
  }

  async shareRide(summary: RideSummary): Promise<void> {
    if (this.activeRide?.id === summary.id) {
      await this.flushCsvBuffer();
    }
    await shareRideCsv(summary);
  }

  private async runPollLoop(gen: number): Promise<void> {
    let consecutiveErrors = 0;

    while (
      this.pollingLoopActive &&
      this.pollGeneration === gen &&
      this.connectedDeviceId
    ) {
      const fastPids = this.supportedPids.filter(
        p => this.pidModes[p] === 'fast',
      );
      const slowPids = this.supportedPids.filter(
        p => this.pidModes[p] === 'slow',
      );
      if (fastPids.length === 0) {
        await new Promise(r => setTimeout(r, 250));
        continue;
      }

      const sweepStart = Date.now();
      const chunks = chunkPids(fastPids);
      let sweepErrors = 0;
      let sawDisconnectError = false;
      let lastErrorCode: string | null = null;
      const decodedMap: Record<number, DecodedPidValue> = {};

      for (const chunk of chunks) {
        if (
          !this.pollingLoopActive ||
          this.pollGeneration !== gen ||
          sawDisconnectError
        ) {
          break;
        }
        const canBatch = chunk.length > 1 && chunk.every(hasKnownByteCount);
        const t0 = Date.now();
        try {
          if (!this.elmClient) {
            sawDisconnectError = true;
            lastErrorCode = 'DISCONNECTED';
            break;
          }
          if (canBatch) {
            const res = await this.elmClient.queryMultiPids(chunk);
            const dt = Date.now() - t0;
            this.recordCommandStats(dt, res.rawResult.error ? 1 : 0);
            if (res.rawResult.error === 'DISCONNECTED') {
              sweepErrors += 1;
              sawDisconnectError = true;
              lastErrorCode = 'DISCONNECTED';
              break;
            }
            if (res.decodedList) {
              for (const d of res.decodedList) {
                decodedMap[d.pidNumber] = d;
                this.metrics[d.pidNumber] = updateMetricSample(
                  this.metrics[d.pidNumber],
                  d.pidNumber,
                  dt,
                  d,
                  null,
                  Date.now(),
                );
              }
            } else {
              sweepErrors += 1;
              lastErrorCode = res.rawResult.error ?? 'INVALID_RESPONSE';
            }
          } else {
            for (const pid of chunk) {
              if (
                !this.pollingLoopActive ||
                this.pollGeneration !== gen ||
                sawDisconnectError
              ) {
                break;
              }
              const res = await this.elmClient.queryPidNumber(pid);
              const dt = Date.now() - t0;
              this.recordCommandStats(dt, res.rawResult.error ? 1 : 0);
              if (res.rawResult.error === 'DISCONNECTED') {
                sweepErrors += 1;
                sawDisconnectError = true;
                lastErrorCode = 'DISCONNECTED';
                break;
              }
              this.metrics[pid] = updateMetricSample(
                this.metrics[pid],
                pid,
                dt,
                res.decoded,
                res.rawResult.error,
                Date.now(),
              );
              if (res.decoded) {
                decodedMap[pid] = res.decoded;
              } else {
                sweepErrors += 1;
                lastErrorCode = res.rawResult.error ?? 'INVALID_RESPONSE';
              }
            }
          }
        } catch (err) {
          sweepErrors += 1;
          lastErrorCode = err instanceof Error ? err.message : 'ADAPTER_ERROR';
          this.recordCommandStats(Date.now() - t0, 1);
        }
        if (this.interCmdDelayMs > 0 && !sawDisconnectError) {
          await new Promise(r => setTimeout(r, this.interCmdDelayMs));
        }
      }

      if (!this.pollingLoopActive || this.pollGeneration !== gen) {
        break;
      }

      // Immediately exit and trigger disconnect handling on a hard BLE drop.
      if (sawDisconnectError) {
        const id = this.connectedDeviceId;
        runInAction(() => {
          this.errorMessage = 'BLE link lost (DISCONNECTED)';
        });
        await this.clearConnectionState('Disconnected');
        if (id) {
          await raceTimeout(
            this.transport.disconnect(id),
            DISCONNECT_TIMEOUT_MS,
            'disconnect',
          ).catch(() => {});
        }
        break;
      }

      const hasFreshData = Object.keys(decodedMap).length > 0;

      // On a completely failed sweep: do NOT log frozen/stale telemetry rows,
      // apply exponential backoff, and disconnect after N consecutive errors.
      if (!hasFreshData && sweepErrors > 0) {
        consecutiveErrors += 1;
        runInAction(() => {
          if (this.activeRide) {
            this.activeRide.errorCount += sweepErrors;
          }
          this.errorMessage = `OBD2 read error (${lastErrorCode ?? 'unknown'}) ${consecutiveErrors}/${MAX_CONSECUTIVE_POLL_ERRORS}`;
        });

        if (consecutiveErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
          const id = this.connectedDeviceId;
          await this.clearConnectionState(
            `Link lost (${lastErrorCode ?? 'read errors'})`,
          );
          if (id) {
            await raceTimeout(
              this.transport.disconnect(id),
              DISCONNECT_TIMEOUT_MS,
              'disconnect',
            ).catch(() => {});
          }
          break;
        }

        const backoffMs = computeErrorBackoffMs(consecutiveErrors);
        await new Promise(r => setTimeout(r, backoffMs));
        continue;
      }

      // Interleave at most one overdue slow-tier PID only on healthy sweeps
      let slowPidPolled = '';
      const dueSlow = pickNextSlowPid(
        slowPids,
        this.lastSlowPolledAt,
        Date.now(),
      );
      if (
        dueSlow !== null &&
        sweepErrors === 0 &&
        this.pollingLoopActive &&
        this.pollGeneration === gen &&
        this.elmClient
      ) {
        const t0 = Date.now();
        try {
          const res = await this.elmClient.queryPidNumber(dueSlow);
          const dt = Date.now() - t0;
          this.recordCommandStats(dt, res.rawResult.error ? 1 : 0);
          if (res.rawResult.error === 'DISCONNECTED') {
            const id = this.connectedDeviceId;
            await this.clearConnectionState('Disconnected');
            if (id) {
              await raceTimeout(
                this.transport.disconnect(id),
                DISCONNECT_TIMEOUT_MS,
                'disconnect',
              ).catch(() => {});
            }
            break;
          }
          this.lastSlowPolledAt[dueSlow] = Date.now();
          slowPidPolled = formatPidHex(dueSlow);
          this.metrics[dueSlow] = updateMetricSample(
            this.metrics[dueSlow],
            dueSlow,
            dt,
            res.decoded,
            res.rawResult.error,
            Date.now(),
          );
          if (res.decoded) {
            decodedMap[dueSlow] = res.decoded;
          }
        } catch {
          this.lastSlowPolledAt[dueSlow] = Date.now();
        }
      }

      if (!this.pollingLoopActive || this.pollGeneration !== gen) {
        break;
      }

      consecutiveErrors = 0;

      const now = Date.now();
      const sweepMs = now - sweepStart;
      this.sweepTimestamps.push(now);
      this.sweepTimestamps = this.sweepTimestamps.filter(t => now - t <= 4000);
      this.sweepHz = computeRollingHz(this.sweepTimestamps, now);
      this.cmdRateHz = computeRollingHz(this.cmdTimestamps, now);

      this.ingestSweep(now, sweepMs, fastPids, slowPidPolled, sweepErrors);

      // Throttled UI notification ONLY when Ride screen is visible
      if (this.rideScreenVisible && now - this.lastUiEmitMs >= UI_THROTTLE_MS) {
        this.lastUiEmitMs = now;
        runInAction(() => {
          this.uiTick += 1;
        });
      }
    }
  }

  private recordCommandStats(elapsedMs: number, errors: number): void {
    const now = Date.now();
    this.totalCommands += 1;
    this.totalErrors += errors;
    this.cmdTimestamps.push(now);
    this.cmdTimestamps = this.cmdTimestamps.filter(t => now - t <= 4000);
    this.minLatencyMs =
      this.minLatencyMs === null
        ? elapsedMs
        : Math.min(this.minLatencyMs, elapsedMs);
    this.maxLatencyMs =
      this.maxLatencyMs === null
        ? elapsedMs
        : Math.max(this.maxLatencyMs, elapsedMs);
    this.avgLatencyMs =
      this.avgLatencyMs === null
        ? elapsedMs
        : Math.round(
            (this.avgLatencyMs * Math.max(1, this.totalCommands - 1) +
              elapsedMs) /
              this.totalCommands,
          );
  }

  private ingestSweep(
    nowMs: number,
    sweepMs: number,
    fastPids: number[],
    slowPidPolled: string,
    sweepErrors: number,
  ): void {
    const num = (pid: number) => this.metrics[pid]?.numericValue ?? null;
    const rpm = num(0x0c);
    const speedKmh = num(0x0d);
    const mapKpa = num(0x0b);
    const throttlePct = num(0x11);
    const stftB1Pct = num(0x06);
    const iatC = num(0x0f);
    const oilTempC = num(0x5c);
    const fuelSys = this.metrics[0x03]?.formatted ?? null;

    const ridingState = classifyRidingState(this.lastSpeedKmh, speedKmh);
    const est = estimateFuelRateWithMode(
      {rpm, mapKpa, speedKmh, iatC, stftPct: stftB1Pct},
      this.fuelModelMode,
    );

    const dtMs = this.lastSampleAtMs > 0 ? nowMs - this.lastSampleAtMs : null;
    if (dtMs !== null && dtMs > 0) {
      const usedL = integrateFuelUsedL(
        this.lastFuelRateLh,
        est.fuelRateLh,
        dtMs,
      );
      const distKm = integrateDistanceKm(this.lastSpeedKmh, speedKmh, dtMs);
      if (usedL > 0) {
        this.fuelTank.remainingL = Math.max(
          0,
          this.fuelTank.remainingL - usedL,
        );
      }
      this.tripDistanceKm += distKm;
      this.tripFuelUsedL += usedL;
      this.tripDurationMs += dtMs;
      if (rpm !== null) {
        this.tripRpmSum += rpm;
        this.tripRpmCount += 1;
      }
      if (this.activeRide) {
        this.activeRide.rowCount += 1;
        this.activeRide.errorCount += sweepErrors;
        this.activeRide.estFuelUsedL += usedL;
        this.activeRide.distanceEstKm += distKm;
        if (rpm !== null) {
          this.activeRideRpmSum += rpm;
          this.activeRideRpmCount += 1;
          if (rpm > this.activeRide.maxRpm) {
            this.activeRide.maxRpm = rpm;
          }
        }
        if (speedKmh !== null && speedKmh > this.activeRide.maxSpeedKmh) {
          this.activeRide.maxSpeedKmh = speedKmh;
        }
        if (
          oilTempC !== null &&
          (this.activeRide.maxOilTempC === null ||
            oilTempC > this.activeRide.maxOilTempC)
        ) {
          this.activeRide.maxOilTempC = oilTempC;
        }
      }
    }

    this.lastSampleAtMs = nowMs;
    this.lastSpeedKmh = speedKmh;
    this.lastFuelRateLh = est.fuelRateLh;

    // Push into O(1) ring buffer (always warm for LLM context & talents)
    this.ringBuffer.push({
      timestampMs: nowMs,
      rpm,
      speedKmh,
      mapKpa,
      throttlePct,
      stftB1Pct,
      iatC,
      oilTempC,
      fuelRateLh: est.fuelRateLh,
      kmpl: est.kmpl,
      ridingState,
    });

    if (this.isRecording && this.activeRide) {
      this.csvBuffer.push({
        timestampMs: nowMs,
        dtMs,
        sweepMs,
        rpm,
        speedKmh,
        mapKpa,
        throttlePct,
        stftB1Pct,
        iatC,
        oilTempC,
        fuelSys,
        estFuelLh: est.fuelRateLh,
        estKmpl: est.kmpl,
        slowPidPolled,
        polledPids: formatMultiPidHex(fastPids),
        sweepHz: this.sweepHz,
        cmdRateHz: this.cmdRateHz,
        interCmdDelayMs: this.interCmdDelayMs,
        writeNoResp: this.writeWithoutResponse ? 1 : 0,
        appState: this.appState,
        screenAwake: this.keepScreenAwake ? 1 : 0,
        extraPids: getPidMeta(0x0c).shortName ? '' : '',
        rawErrors: sweepErrors > 0 ? String(sweepErrors) : '',
      });

      if (
        this.csvBuffer.length >= CSV_FLUSH_THRESHOLD ||
        nowMs - this.lastFlushMs >= CSV_FLUSH_INTERVAL_MS
      ) {
        this.flushCsvBuffer().catch(() => {});
      }

      if (nowMs - this.lastBucketMs >= DB_BUCKET_INTERVAL_MS) {
        const stats = this.ringBuffer.computeWindowStats(60, nowMs);
        const startMs = this.lastBucketMs;
        this.lastBucketMs = nowMs;
        insertRideBucketInDb(this.activeRide.id, startMs, stats).catch(
          () => {},
        );
        upsertRideInDb(this.activeRide, this.fuelModelMode).catch(() => {});
      }
    }
  }

  private async flushCsvBuffer(): Promise<void> {
    const ride = this.activeRide;
    if (!ride || this.csvBuffer.length === 0) {
      return;
    }
    const batch = this.csvBuffer.splice(0, this.csvBuffer.length);
    const snapshot: RideSummary = {...ride};
    this.lastFlushMs = Date.now();
    await appendRideRows(snapshot.filePath, batch);
    await upsertRideSummary(snapshot).catch(() => {});
    runInAction(() => {
      this.rides = this.rides.map(r =>
        r.id === snapshot.id && r.endedAtMs === null ? snapshot : r,
      );
    });
  }

  get tripDisplay(): {
    distanceKm: number;
    fuelUsedL: number;
    avgKmpl: number | null;
    avgSpeedKmh: number | null;
    avgRpm: number | null;
  } {
    const avgKmpl =
      this.tripFuelUsedL > 0.005 && this.tripDistanceKm > 0.01
        ? Math.round((this.tripDistanceKm / this.tripFuelUsedL) * 10) / 10
        : null;
    const durationH = this.tripDurationMs / 3_600_000;
    const avgSpeedKmh =
      this.tripDurationMs >= 2000
        ? Math.round(this.tripDistanceKm / durationH)
        : null;
    const avgRpm =
      this.tripRpmCount > 0
        ? Math.round(this.tripRpmSum / this.tripRpmCount)
        : null;
    return {
      distanceKm: this.tripDistanceKm,
      fuelUsedL: this.tripFuelUsedL,
      avgKmpl,
      avgSpeedKmh,
      avgRpm,
    };
  }

  get liveSnapshot(): LiveContextSnapshot {
    const ride = this.activeRide;
    const rideAvgKmpl =
      ride && ride.estFuelUsedL > 0.005
        ? Math.round((ride.distanceEstKm / ride.estFuelUsedL) * 10) / 10
        : null;
    const rideAvgRpm =
      ride && this.activeRideRpmCount > 0
        ? Math.round(this.activeRideRpmSum / this.activeRideRpmCount)
        : null;
    const estRangeKm = estimateConservativeRangeKm(
      this.fuelTank.remainingL,
      rideAvgKmpl ?? 35, // Honda CB350RS realistic fallback until ride average warms up
      this.fuelTank.reserveL,
    );
    return {
      connected: Boolean(this.connectedDeviceId),
      riding: this.isRecording,
      fuelModel: this.fuelModelMode,
      latest: this.ringBuffer.getLatest(),
      remainingFuelL: this.fuelTank.remainingL,
      tankCapacityL: this.fuelTank.capacityL,
      estRangeKm,
      rideDistanceKm: ride?.distanceEstKm ?? 0,
      rideFuelUsedL: ride?.estFuelUsedL ?? 0,
      rideDurationSec: ride
        ? Math.max(0, (Date.now() - ride.startedAtMs) / 1000)
        : 0,
      rideAvgKmpl,
      rideAvgRpm,
      milOn: this.healthCheck.milOn,
      dtcCount: this.healthCheck.dtcCount,
      milDistanceKm: this.healthCheck.milDistanceKm,
      sweepHz: this.sweepHz,
    };
  }
}

export const telemetryStore = new TelemetryStore();
