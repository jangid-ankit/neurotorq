import {NativeEventEmitter, NativeModules, Platform} from 'react-native';

import type {
  BleAdapterState,
  DiscoveredDevice,
  UartEndpoints,
} from '../bluetooth/types';
import type {DecodedPidValue, ElmInitReport} from '../obd/types';
import type {HealthCheckSnapshot, PidPollMode} from '../telemetry/tieredPoller';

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

const nativeModule = Platform.OS === 'ios' && NativeModules.OBD2Module;
const emitter = nativeModule ? new NativeEventEmitter(nativeModule) : null;

export const USE_NATIVE_OBD2 = Boolean(emitter);

export const obd2Native = {
  supported: USE_NATIVE_OBD2,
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
};
