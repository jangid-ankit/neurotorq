import {NativeEventEmitter, NativeModules, Platform} from 'react-native';

import type {
  BleAdapterState,
  DiscoveredDevice,
  UartEndpoints,
} from '../bluetooth/types';
import type {DecodedPidValue, ElmInitReport} from '../obd/types';
import type {RideSummary} from '../telemetry/csvFormat';
import type {HealthCheckSnapshot, PidPollMode} from '../telemetry/tieredPoller';
import type {WindowStats} from '../telemetry/rollingAggregator';

export type NativeObd2State = {
  phase:
    | 'idle'
    | 'scanning'
    | 'connecting'
    | 'discoveringServices'
    | 'discoveringCharacteristics'
    | 'subscribing'
    | 'initializing'
    | 'healthCheck'
    | 'polling'
    | 'disconnecting';
  bleState: BleAdapterState;
  isScanning: boolean;
  isPolling: boolean;
  reconnecting?: boolean;
  reconnectAttempt?: number;
  devices: DiscoveredDevice[];
  connectedDeviceId: string | null;
  connectedDeviceName: string | null;
  connectingDeviceId: string | null;
  endpoints: UartEndpoints | null;
  writeWithoutResponse: boolean;
  initReport: ElmInitReport | null;
  healthCheck: HealthCheckSnapshot | null;
  supportedPids: number[];
  pidModes: Record<string, PidPollMode>;
  statusMessage: string;
  errorMessage: string | null;
  sweepHz: number;
  cmdRateHz: number;
  avgLatencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  totalCommands: number;
  totalErrors: number;
};

export type NativeObd2SampleBatch = {
  timestampMs: number;
  sweepMs: number;
  fastPids: number[];
  decoded: DecodedPidValue[];
  slowPidPolled: string;
  sweepErrors: number;
  sweepHz: number;
  cmdRateHz: number;
  avgLatencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  totalCommands: number;
  totalErrors: number;
  writeWithoutResponse: boolean;
};

export type NativeObd2Rollup = WindowStats & {
  rideId: string;
  bucketStartMs: number;
};

const nativeModule = Platform.OS === 'ios' && NativeModules.OBD2Module;
const emitter = nativeModule ? new NativeEventEmitter(nativeModule) : null;

export const obd2Native = {
  supported: Boolean(emitter),
  refresh: () => nativeModule?.refresh(),
  startScan: (durationSeconds = 8) => nativeModule?.startScan(durationSeconds),
  stopScan: () => nativeModule?.stopScan(),
  connect: (
    deviceId: string,
    name: string | null,
    endpoints?: UartEndpoints | null,
  ) => nativeModule?.connect(deviceId, name, endpoints ?? null),
  disconnect: () => nativeModule?.disconnect(),
  setPidMode: (pid: number, mode: PidPollMode) =>
    nativeModule?.setPidMode(pid, mode),
  startRide: (
    fuelModel: string,
    milOn: boolean | null,
    dtcCount: number | null,
    milDistanceKm: number | null,
  ) =>
    nativeModule?.startRide?.(
      fuelModel,
      milOn ?? null,
      dtcCount ?? null,
      milDistanceKm ?? null,
    ),
  stopRide: () => nativeModule?.stopRide?.(),
  setFuelModel: (fuelModel: string) => nativeModule?.setFuelModel?.(fuelModel),
  setAppContext: (appState: string, screenAwake: boolean) =>
    nativeModule?.setAppContext?.(appState, screenAwake),
  observeState(handler: (state: NativeObd2State) => void) {
    const sub = emitter?.addListener('obd2State', event =>
      handler(event as NativeObd2State),
    );
    if (sub) {
      nativeModule.refresh();
    }
    return () => sub?.remove();
  },
  observeSamples(handler: (batch: NativeObd2SampleBatch) => void) {
    const sub = emitter?.addListener('obd2Samples', event =>
      handler(event as NativeObd2SampleBatch),
    );
    return () => sub?.remove();
  },
  observeRollup(handler: (rollup: NativeObd2Rollup) => void) {
    const sub = emitter?.addListener('obd2Rollup', event =>
      handler(event as NativeObd2Rollup),
    );
    return () => sub?.remove();
  },
  observeRideUpdate(handler: (summary: RideSummary) => void) {
    const sub = emitter?.addListener('obd2RideUpdate', event =>
      handler(event as RideSummary),
    );
    return () => sub?.remove();
  },
};
