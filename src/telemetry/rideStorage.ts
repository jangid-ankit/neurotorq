import {
  DocumentDirectoryPath,
  appendFile,
  exists,
  mkdir,
  readFile,
  unlink,
  writeFile,
} from '@dr.pogodin/react-native-fs';
import Share from 'react-native-share';
import {UartEndpoints} from '../bluetooth/types';
import {
  RIDE_CSV_HEADER,
  RideCsvRow,
  RideSummary,
  formatRideFileName,
  serializeRideCsvRow,
} from './csvFormat';
import {DEFAULT_FUEL_TANK, FuelTankState} from './fuelEstimator';

export interface SavedAdapterInfo {
  deviceId: string;
  name: string | null;
  endpoints: UartEndpoints;
}

export interface PersistedAppState {
  fuelTank: FuelTankState;
  lastAdapter: SavedAdapterInfo | null;
}

const BASE_DIR = `${DocumentDirectoryPath}/neurotorq`;
const RIDES_DIR = `${BASE_DIR}/rides`;
const INDEX_PATH = `${BASE_DIR}/rides_index.json`;
const STATE_PATH = `${BASE_DIR}/app_state.json`;

/**
 * Serializes all ride storage & app_state writes (and dependent reads) so a
 * background CSV flush, stopRideRecording, createRideFile, or saveAppState
 * never races on rides_index.json or app_state.json.
 */
let storageQueue: Promise<void> = Promise.resolve();

function withStorageLock<T>(task: () => Promise<T>): Promise<T> {
  const run = storageQueue.then(task, task);
  storageQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function ensureDirs(): Promise<void> {
  if (!(await exists(BASE_DIR))) {
    await mkdir(BASE_DIR);
  }
  if (!(await exists(RIDES_DIR))) {
    await mkdir(RIDES_DIR);
  }
}

async function loadRidesIndexUnlocked(): Promise<RideSummary[]> {
  try {
    await ensureDirs();
    if (!(await exists(INDEX_PATH))) {
      return [];
    }
    const raw = await readFile(INDEX_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RideSummary[]) : [];
  } catch {
    return [];
  }
}

async function saveRidesIndexUnlocked(rides: RideSummary[]): Promise<void> {
  await ensureDirs();
  await writeFile(INDEX_PATH, JSON.stringify(rides, null, 2), 'utf8');
}

export async function loadAppState(): Promise<PersistedAppState> {
  return withStorageLock(async () => {
    try {
      await ensureDirs();
      if (!(await exists(STATE_PATH))) {
        return {
          fuelTank: {...DEFAULT_FUEL_TANK, lastRefillAtMs: Date.now()},
          lastAdapter: null,
        };
      }
      const raw = await readFile(STATE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedAppState>;
      return {
        fuelTank: parsed.fuelTank
          ? {...DEFAULT_FUEL_TANK, ...parsed.fuelTank}
          : {...DEFAULT_FUEL_TANK, lastRefillAtMs: Date.now()},
        lastAdapter: parsed.lastAdapter ?? null,
      };
    } catch {
      return {
        fuelTank: {...DEFAULT_FUEL_TANK, lastRefillAtMs: Date.now()},
        lastAdapter: null,
      };
    }
  });
}

export async function saveAppState(state: PersistedAppState): Promise<void> {
  return withStorageLock(async () => {
    await ensureDirs();
    await writeFile(STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
  });
}

export async function loadRidesIndex(): Promise<RideSummary[]> {
  return withStorageLock(loadRidesIndexUnlocked);
}

export async function saveRidesIndex(rides: RideSummary[]): Promise<void> {
  return withStorageLock(() => saveRidesIndexUnlocked(rides));
}

export async function createRideFile(
  startedAtMs: number,
): Promise<RideSummary> {
  return withStorageLock(async () => {
    await ensureDirs();
    const fileName = formatRideFileName(startedAtMs);
    const filePath = `${RIDES_DIR}/${fileName}`;
    await writeFile(filePath, `${RIDE_CSV_HEADER}\n`, 'utf8');

    const summary: RideSummary = {
      id: `ride_${startedAtMs}`,
      fileName,
      filePath,
      startedAtMs,
      endedAtMs: null,
      rowCount: 0,
      errorCount: 0,
      estFuelUsedL: 0,
      distanceEstKm: 0,
      maxRpm: 0,
      maxSpeedKmh: 0,
      maxOilTempC: null,
      milOn: null,
      dtcCount: null,
      milDistanceKm: null,
    };

    const existing = await loadRidesIndexUnlocked();
    await saveRidesIndexUnlocked([summary, ...existing]);
    return summary;
  });
}

export async function appendRideRows(
  filePath: string,
  rows: RideCsvRow[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  const chunk = `${rows.map(serializeRideCsvRow).join('\n')}\n`;
  return withStorageLock(() => appendFile(filePath, chunk, 'utf8'));
}

/**
 * Recovers the last recorded timestamp_ms and data row count from a ride CSV
 * file (used to close orphaned rides left with endedAtMs === null after an
 * app termination or Xcode rebuild mid-ride).
 */
export async function inspectRideCsvTail(
  filePath: string,
): Promise<{rowCount: number; lastTimestampMs: number | null}> {
  try {
    if (!(await exists(filePath))) {
      return {rowCount: 0, lastTimestampMs: null};
    }
    const raw = await readFile(filePath, 'utf8');
    const lines = raw
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => line.length > 0);
    if (lines.length <= 1) {
      return {rowCount: 0, lastTimestampMs: null};
    }
    const lastLine = lines[lines.length - 1];
    const firstComma = lastLine.indexOf(',');
    const tsStr = firstComma === -1 ? lastLine : lastLine.slice(0, firstComma);
    const parsedTs = Number(tsStr);
    return {
      rowCount: lines.length - 1,
      lastTimestampMs:
        Number.isFinite(parsedTs) && parsedTs > 0 ? parsedTs : null,
    };
  } catch {
    return {rowCount: 0, lastTimestampMs: null};
  }
}

export async function upsertRideSummary(summary: RideSummary): Promise<void> {
  return withStorageLock(async () => {
    const existing = await loadRidesIndexUnlocked();
    const idx = existing.findIndex(r => r.id === summary.id);
    const next =
      idx === -1
        ? [summary, ...existing]
        : existing.map((r, i) => (i === idx ? summary : r));
    await saveRidesIndexUnlocked(next);
  });
}

function stripFileScheme(path: string): string {
  return path.replace(/^file:\/\//, '');
}

/**
 * Resolves a ride CSV path against the current app sandbox Documents directory
 * first so rides recorded before an iOS container UUID rotation remain
 * readable, deletable, and shareable.
 */
export async function resolveRideFilePath(
  summary: Pick<RideSummary, 'fileName' | 'filePath'>,
): Promise<string | null> {
  const currentPath = `${RIDES_DIR}/${summary.fileName}`;
  if (await exists(currentPath)) {
    return currentPath;
  }
  const storedPath = stripFileScheme(summary.filePath);
  if (storedPath !== currentPath && (await exists(storedPath))) {
    return storedPath;
  }
  return null;
}

export async function deleteRide(summary: RideSummary): Promise<RideSummary[]> {
  return withStorageLock(async () => {
    try {
      const resolvedPath = await resolveRideFilePath(summary);
      if (resolvedPath) {
        await unlink(resolvedPath);
      }
    } catch {
      // Ignore missing file on delete
    }
    const existing = await loadRidesIndexUnlocked();
    const next = existing.filter(r => r.id !== summary.id);
    await saveRidesIndexUnlocked(next);
    return next;
  });
}

export async function shareRideCsv(summary: RideSummary): Promise<void> {
  const resolvedPath = await resolveRideFilePath(summary);
  if (!resolvedPath) {
    throw new Error(`Ride CSV file not found: ${summary.fileName}`);
  }
  await Share.open({
    title: summary.fileName,
    subject: summary.fileName,
    url: encodeURI(`file://${resolvedPath}`),
    type: 'text/csv',
    filename: summary.fileName,
    failOnCancel: false,
  });
}
