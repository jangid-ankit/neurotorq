export type ElmErrorCode =
  | 'NO_DATA'
  | 'UNABLE_TO_CONNECT'
  | 'UNKNOWN_COMMAND'
  | 'CAN_ERROR'
  | 'BUS_ERROR'
  | 'STOPPED'
  | 'BUFFER_FULL'
  | 'ADAPTER_ERROR'
  | 'TIMEOUT'
  | 'DISCONNECTED'
  | 'INVALID_RESPONSE';

export interface RawCommandResult {
  command: string;
  raw: string;
  cleaned: string;
  lines: string[];
  error: ElmErrorCode | null;
  elapsedMs: number;
  timestampMs: number;
}

export interface InitStepResult {
  command: string;
  optional: boolean;
  ok: boolean;
  raw: string;
  error: ElmErrorCode | null;
}

export interface ElmInitReport {
  adapterVersion: string | null;
  protocol: string | null;
  /** Legacy 0100-only list (0x01–0x20), kept for convenience. */
  supportedPids01To20: number[] | null;
  /** All discovered pollable Mode 01 PIDs across 0100/0120/0140/0160 (excludes bitmap PIDs 0x20/0x40/0x60/0x80). */
  supportedPids: number[];
  /** Raw discovered PIDs per queried bitmap command (e.g. '0100', '0120'). */
  supportedPidBlocks: Record<string, number[]>;
  ecuConnected: boolean;
  steps: InitStepResult[];
}

export type PidKey = 'rpm' | 'speed' | 'map' | 'throttle';

export interface PidReading {
  pid: PidKey;
  command: string;
  value: number;
  unit: string;
  rawHex: string;
  timestampMs: number;
}

export interface DecodedPidValue {
  pidNumber: number;
  command: string;
  name: string;
  unit: string;
  numericValue: number | null;
  formatted: string;
  rawHex: string;
  known: boolean;
}

export interface PidMetricSnapshot {
  pidNumber: number;
  command: string;
  name: string;
  unit: string;
  known: boolean;
  formatted: string;
  rawHex: string;
  numericValue: number | null;
  lastLatencyMs: number | null;
  avgLatencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  samples: number;
  errors: number;
  lastError: ElmErrorCode | null;
  lastTimestampMs: number | null;
}
