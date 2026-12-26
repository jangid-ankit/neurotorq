import {makeAutoObservable, runInAction} from 'mobx';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {AppState, type AppStateStatus} from 'react-native';

import type {
  BleAdapterState,
  DisconnectInfo,
  DiscoveredDevice,
  GattProfile,
  UartEndpoints,
} from '../bluetooth/types';
import {setKeepScreenAwake} from '../native/keepAwake';
import {
  obd2Native,
  type NativeObd2Rollup,
  type NativeObd2SampleBatch,
  type NativeObd2State,
} from '../native/obd2Native';
import {getPidMeta} from '../obd/pids';
import type {
  ElmInitReport,
  PidMetricSnapshot,
  RawCommandResult,
} from '../obd/types';
import type {RideSummary} from './csvFormat';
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
  createInitialMetrics,
  sortSupportedPids,
  updateMetricSample,
} from './telemetryProfiler';
import {
  createDefaultPidModes,
  DEFAULT_INTER_CMD_DELAY_MS,
  type HealthCheckSnapshot,
  type PidPollMode,
} from './tieredPoller';

const FUEL_MODEL_STORAGE_KEY = 'neurotorq.fuelModelMode';
const UI_THROTTLE_MS = 200; // Max 5 Hz only when Ride tab is active
const ERROR_BACKOFF_BASE_MS = 250; // 250 -> 500 -> 1000 -> 2000 ms
const ERROR_BACKOFF_MAX_MS = 2000;
export const MAX_CONSECUTIVE_POLL_ERRORS = 4;
export const CONNECT_TIMEOUT_MS = 12_000;
export const DISCOVER_GATT_TIMEOUT_MS = 8_000;
export const DETACH_TIMEOUT_MS = 2_000;
export const DISCONNECT_TIMEOUT_MS = 2_000;

export interface RawConsoleClient {
  sendRaw(command: string, timeoutMs?: number): Promise<RawCommandResult>;
}

/**
 * Exponential backoff delay for consecutive failed OBD2 sweeps.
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
 * Headless singleton wrapping native Swift OBD2Manager via obd2Native.
 * Owns MobX UI state, live ring buffer, fuel tank estimate, rides index,
 * and WatermelonDB rollups. Raw BLE, ELM327 parsing, polling, auto-reconnect,
 * and CSV disk IO all run on dedicated native serial queues in Swift.
 */
class TelemetryStore {
  isMockMode = false;
  elmClient: RawConsoleClient | null = null;
  readonly ringBuffer = new TelemetryRingBuffer(1500); // 5 min @ 5 Hz

  bleState: BleAdapterState = 'unknown';
  isScanning = false;
  devices: DiscoveredDevice[] = [];
  connectedDeviceId: string | null = null;
  connectedDeviceName: string | null = null;
  connectingDeviceId: string | null = null;
  reconnecting = false;
  reconnectAttempt = 0;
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

  rideScreenVisible = false;
  uiTick = 0;

  private initialized = false;
  private connectGeneration = 0;
  private lastUiEmitMs = 0;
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
  private mockTimer: ReturnType<typeof setInterval> | null = null;
  private mockTick = 0;
  private appState: AppStateStatus =
    (AppState.currentState as AppStateStatus) ?? 'active';
  private visibleTelemetryScreens = new Set<string>();
  private nativeStateUnsub: (() => void) | null = null;
  private nativeSamplesUnsub: (() => void) | null = null;
  private nativeRollupUnsub: (() => void) | null = null;
  private nativeRideUpdateUnsub: (() => void) | null = null;
  private nativeConnectWaiter: ((ok: boolean) => void) | null = null;
  private nativeConnectTimer: ReturnType<typeof setTimeout> | null = null;
  private appStateSub: {remove(): void} | null = null;

  constructor() {
    makeAutoObservable<
      this,
      | 'elmClient'
      | 'ringBuffer'
      | 'connectGeneration'
      | 'lastUiEmitMs'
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
      | 'mockTimer'
      | 'mockTick'
      | 'visibleTelemetryScreens'
      | 'nativeStateUnsub'
      | 'nativeSamplesUnsub'
      | 'nativeRollupUnsub'
      | 'nativeRideUpdateUnsub'
      | 'nativeConnectWaiter'
      | 'nativeConnectTimer'
      | 'appStateSub'
    >(this, {
      elmClient: false,
      ringBuffer: false,
      connectGeneration: false,
      lastUiEmitMs: false,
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
      mockTimer: false,
      mockTick: false,
      visibleTelemetryScreens: false,
      nativeStateUnsub: false,
      nativeSamplesUnsub: false,
      nativeRollupUnsub: false,
      nativeRideUpdateUnsub: false,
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

      // Close any orphaned rides left with endedAtMs === null after an app kill.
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

    if (obd2Native.supported) {
      this.bindNativeListeners();
      obd2Native.setFuelModel(this.fuelModelMode);
      obd2Native.setAppContext(this.appState, this.keepScreenAwake);
    }

    this.appStateSub = AppState.addEventListener('change', next => {
      this.appState = next;
      if (obd2Native.supported) {
        obd2Native.setAppContext(next, this.keepScreenAwake);
      }
    });
  }

  private bindNativeListeners(): void {
    this.unbindNativeListeners();
    this.nativeStateUnsub = obd2Native.observeState(state => {
      this.handleNativeState(state);
    });
    this.nativeSamplesUnsub = obd2Native.observeSamples(batch => {
      this.handleNativeSamples(batch);
    });
    this.nativeRollupUnsub = obd2Native.observeRollup(rollup => {
      this.handleNativeRollup(rollup);
    });
    this.nativeRideUpdateUnsub = obd2Native.observeRideUpdate(summary => {
      this.handleNativeRideUpdate(summary);
    });
  }

  private unbindNativeListeners(): void {
    this.nativeStateUnsub?.();
    this.nativeStateUnsub = null;
    this.nativeSamplesUnsub?.();
    this.nativeSamplesUnsub = null;
    this.nativeRollupUnsub?.();
    this.nativeRollupUnsub = null;
    this.nativeRideUpdateUnsub?.();
    this.nativeRideUpdateUnsub = null;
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
      this.clearLocalState(state.statusMessage || 'Disconnected', {
        clearError: !state.errorMessage,
      });
      runInAction(() => {
        this.bleState = state.bleState;
        this.isScanning = state.isScanning;
        this.reconnecting = Boolean(state.reconnecting);
        this.reconnectAttempt = state.reconnectAttempt ?? 0;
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
      this.reconnecting = Boolean(state.reconnecting);
      this.reconnectAttempt = state.reconnectAttempt ?? 0;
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

    this.ingestLiveSample(batch.timestampMs);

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

  private handleNativeRollup(rollup: NativeObd2Rollup): void {
    insertRideBucketInDb(rollup.rideId, rollup.bucketStartMs, rollup).catch(
      () => {},
    );
  }

  private handleNativeRideUpdate(summary: RideSummary): void {
    const isEnded = summary.endedAtMs !== null;
    runInAction(() => {
      const exists = this.rides.some(r => r.id === summary.id);
      this.rides = exists
        ? this.rides.map(r => (r.id === summary.id ? summary : r))
        : [summary, ...this.rides];
      if (isEnded) {
        if (this.activeRide?.id === summary.id) {
          this.activeRide = null;
          this.isRecording = false;
        }
      } else {
        this.activeRide = summary;
        this.isRecording = true;
      }
    });

    upsertRideSummary(summary).catch(() => {});
    upsertRideInDb(summary, this.fuelModelMode).catch(() => {});
    if (isEnded) {
      saveAppState({
        fuelTank: this.fuelTank,
        lastAdapter: this.lastAdapter,
      }).catch(() => {});
    }
  }

  dispose(): void {
    this.connectGeneration += 1;
    this.stopMockLoop();
    this.unbindNativeListeners();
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
    if (obd2Native.supported) {
      obd2Native.setFuelModel(mode);
    }
  }

  setKeepAwake(enabled: boolean): void {
    this.keepScreenAwake = enabled;
    setKeepScreenAwake(enabled);
    if (obd2Native.supported) {
      obd2Native.setAppContext(this.appState, enabled);
    }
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
    if (obd2Native.supported && !this.isMockMode) {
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
    runInAction(() => {
      this.errorMessage = null;
      this.devices = [];
      this.isScanning = true;
      this.statusMessage = 'Scanning for ELM327 adapters...';
    });
    if (obd2Native.supported && !this.isMockMode) {
      obd2Native.startScan(8);
    }
  }

  async stopScan(): Promise<void> {
    if (obd2Native.supported && !this.isMockMode) {
      obd2Native.stopScan();
    }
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
    if (!obd2Native.supported) {
      runInAction(() => {
        this.errorMessage = 'Native OBD2 module unavailable on this platform';
        this.statusMessage = this.errorMessage;
      });
      return false;
    }

    const connectGen = ++this.connectGeneration;
    this.settleNativeConnect(false);
    runInAction(() => {
      this.errorMessage = null;
      this.lastDisconnectInfo = null;
      this.reconnecting = false;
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

  async cancelConnect(): Promise<void> {
    this.connectGeneration += 1;
    this.settleNativeConnect(false);
    runInAction(() => {
      this.connectingDeviceId = null;
      this.reconnecting = false;
      this.errorMessage = null;
      this.statusMessage = 'Connection cancelled';
    });
    if (obd2Native.supported && !this.isMockMode) {
      obd2Native.disconnect();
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

  async startMockSession(): Promise<boolean> {
    await this.disconnect();
    const sorted = sortSupportedPids([
      0x0c, 0x0d, 0x0b, 0x11, 0x06, 0x03, 0x5c, 0x0f,
    ]);
    runInAction(() => {
      this.isMockMode = true;
      this.connectedDeviceId = 'MOCK-ELM327';
      this.connectedDeviceName = 'Mock CB350RS OBD2';
      this.supportedPids = sorted;
      this.pidModes = createDefaultPidModes(sorted);
      this.metrics = createInitialMetrics(sorted);
      this.isPolling = true;
      this.statusMessage = 'Mock OBD2 connected (~5 Hz)';
      this.errorMessage = null;
    });
    this.mockTick = 0;
    this.mockTimer = setInterval(() => {
      this.mockTick += 1;
      const now = Date.now();
      const rpm = Math.round(3200 + Math.sin(this.mockTick / 10) * 1200);
      const speed = Math.round(55 + Math.sin(this.mockTick / 12) * 20);
      const map = Math.round(52 + Math.sin(this.mockTick / 10) * 15);
      const tps = Math.round(25 + Math.sin(this.mockTick / 10) * 15);
      const oilC = Math.min(105, Math.round(72 + this.mockTick * 0.05));
      const fake = (pid: number, value: number, unit: string, fmt: string) => ({
        pidNumber: pid,
        command: `01${pid.toString(16).toUpperCase().padStart(2, '0')}`,
        name: getPidMeta(pid).name,
        unit,
        numericValue: value,
        formatted: fmt,
        rawHex: '',
        known: true,
      });
      this.metrics[0x0c] = updateMetricSample(
        this.metrics[0x0c],
        0x0c,
        180,
        fake(0x0c, rpm, 'rpm', rpm.toLocaleString()),
        null,
        now,
      );
      this.metrics[0x0d] = updateMetricSample(
        this.metrics[0x0d],
        0x0d,
        180,
        fake(0x0d, speed, 'km/h', `${speed} km/h`),
        null,
        now,
      );
      this.metrics[0x0b] = updateMetricSample(
        this.metrics[0x0b],
        0x0b,
        180,
        fake(0x0b, map, 'kPa', `${map} kPa`),
        null,
        now,
      );
      this.metrics[0x11] = updateMetricSample(
        this.metrics[0x11],
        0x11,
        180,
        fake(0x11, tps, '%', `${tps}%`),
        null,
        now,
      );
      this.metrics[0x06] = updateMetricSample(
        this.metrics[0x06],
        0x06,
        180,
        fake(0x06, 0, '%', '0%'),
        null,
        now,
      );
      this.metrics[0x5c] = updateMetricSample(
        this.metrics[0x5c],
        0x5c,
        180,
        fake(0x5c, oilC, '°C', `${oilC} °C`),
        null,
        now,
      );
      this.sweepHz = 5.0;
      this.cmdRateHz = 5.0;
      this.ingestLiveSample(now);
      if (this.rideScreenVisible && now - this.lastUiEmitMs >= UI_THROTTLE_MS) {
        this.lastUiEmitMs = now;
        runInAction(() => {
          this.uiTick += 1;
        });
      }
    }, 200);
    return true;
  }

  async stopMockSession(): Promise<void> {
    this.stopMockLoop();
    this.clearLocalState('Disconnected', {clearError: true});
    runInAction(() => {
      this.isMockMode = false;
    });
  }

  private stopMockLoop(): void {
    if (this.mockTimer !== null) {
      clearInterval(this.mockTimer);
      this.mockTimer = null;
    }
  }

  private clearLocalState(
    reason: string,
    options?: {clearError?: boolean},
  ): void {
    runInAction(() => {
      this.connectedDeviceId = null;
      this.connectedDeviceName = null;
      this.connectingDeviceId = null;
      this.isPolling = false;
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
    });
    this.lastSampleAtMs = 0;
    this.lastSpeedKmh = null;
    this.lastFuelRateLh = null;
  }

  async disconnect(): Promise<void> {
    this.connectGeneration += 1;
    this.settleNativeConnect(false);
    if (this.isMockMode) {
      await this.stopMockSession();
      return;
    }
    if (obd2Native.supported) {
      obd2Native.disconnect();
    }
    runInAction(() => {
      this.reconnecting = false;
      this.reconnectAttempt = 0;
    });
    this.clearLocalState('Disconnected', {clearError: true});
  }

  startPolling(): void {
    // Polling is owned automatically by native OBD2Manager after init.
  }

  stopPolling(): void {
    this.stopMockLoop();
    runInAction(() => {
      this.isPolling = false;
    });
  }

  async startRideRecording(): Promise<void> {
    if (this.isRecording || this.isMockMode || !obd2Native.supported) {
      return;
    }
    this.lastSampleAtMs = 0;
    this.lastSpeedKmh = null;
    this.lastFuelRateLh = null;
    this.activeRideRpmSum = 0;
    this.activeRideRpmCount = 0;
    obd2Native.startRide(
      this.fuelModelMode,
      this.healthCheck.milOn,
      this.healthCheck.dtcCount,
      this.healthCheck.milDistanceKm,
    );
  }

  async stopRideRecording(): Promise<void> {
    if (!this.isRecording) {
      return;
    }
    if (obd2Native.supported && !this.isMockMode) {
      obd2Native.stopRide();
    }
    this.lastSampleAtMs = 0;
    this.lastSpeedKmh = null;
    this.lastFuelRateLh = null;
  }

  async removeRide(summary: RideSummary): Promise<void> {
    const next = await deleteRide(summary);
    await deleteRideFromDb(summary.id).catch(() => {});
    runInAction(() => {
      this.rides = next;
    });
  }

  async shareRide(summary: RideSummary): Promise<void> {
    await shareRideCsv(summary);
  }

  private ingestLiveSample(nowMs: number): void {
    const num = (pid: number) => this.metrics[pid]?.numericValue ?? null;
    const rpm = num(0x0c);
    const speedKmh = num(0x0d);
    const mapKpa = num(0x0b);
    const throttlePct = num(0x11);
    const stftB1Pct = num(0x06);
    const iatC = num(0x0f);
    const oilTempC = num(0x5c);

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
      if (this.activeRide && rpm !== null) {
        this.activeRideRpmSum += rpm;
        this.activeRideRpmCount += 1;
      }
    }

    this.lastSampleAtMs = nowMs;
    this.lastSpeedKmh = speedKmh;
    this.lastFuelRateLh = est.fuelRateLh;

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
      rideAvgKmpl ?? 35,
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
