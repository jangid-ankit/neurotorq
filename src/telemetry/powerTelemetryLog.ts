import {
  DocumentDirectoryPath,
  appendFile,
  exists,
  mkdir,
} from '@dr.pogodin/react-native-fs';
import type {ThermalState} from '../native/powerState';

export interface PowerTelemetryEntry {
  timestampMs: number;
  routerMode: string;
  modelId: string;
  tier: 'deterministic' | '350m' | '1.7b' | 'custom';
  reason: string;
  swapMs: number;
  ttftMs: number | null;
  totalMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  tokPerSec: number | null;
  thermalState: ThermalState;
  lowPowerMode: boolean;
  batteryLevel: number;
  bleConnected: boolean;
  recording: boolean;
}

const LOG_DIR = `${DocumentDirectoryPath}/neurotorq`;
const LOG_PATH = `${LOG_DIR}/power_telemetry.jsonl`;

export async function appendPowerTelemetry(
  entry: PowerTelemetryEntry,
): Promise<void> {
  try {
    if (!(await exists(LOG_DIR))) {
      await mkdir(LOG_DIR);
    }
    await appendFile(LOG_PATH, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    // Non-fatal instrumentation write
  }
}

export function getPowerTelemetryLogPath(): string {
  return LOG_PATH;
}
