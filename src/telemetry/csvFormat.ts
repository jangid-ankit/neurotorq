export interface RideCsvRow {
  timestampMs: number;
  dtMs: number | null;
  sweepMs: number;
  rpm: number | null;
  speedKmh: number | null;
  mapKpa: number | null;
  throttlePct: number | null;
  stftB1Pct: number | null;
  iatC: number | null;
  oilTempC: number | null;
  fuelSys: string | null;
  estFuelLh: number | null;
  estKmpl: number | null;
  slowPidPolled: string;
  polledPids: string;
  sweepHz: number;
  cmdRateHz: number;
  interCmdDelayMs: number;
  writeNoResp: 0 | 1;
  appState: string;
  screenAwake: 0 | 1;
  extraPids: string;
  rawErrors: string;
}

export interface RideSummary {
  id: string;
  fileName: string;
  filePath: string;
  startedAtMs: number;
  endedAtMs: number | null;
  rowCount: number;
  errorCount: number;
  estFuelUsedL: number;
  distanceEstKm: number;
  maxRpm: number;
  maxSpeedKmh: number;
  maxOilTempC: number | null;
  milOn: boolean | null;
  dtcCount: number | null;
  milDistanceKm: number | null;
}

export const RIDE_CSV_COLUMNS = [
  'timestamp_ms',
  'dt_ms',
  'sweep_ms',
  'rpm',
  'speed_kmh',
  'map_kpa',
  'throttle_pct',
  'stft_b1_pct',
  'iat_c',
  'oil_temp_c',
  'fuel_sys',
  'est_fuel_lh',
  'est_kmpl',
  'slow_pid_polled',
  'polled_pids',
  'sweep_hz',
  'cmd_rate_hz',
  'inter_cmd_delay_ms',
  'write_no_resp',
  'app_state',
  'screen_awake',
  'extra_pids',
  'raw_errors',
] as const;

export const RIDE_CSV_HEADER = RIDE_CSV_COLUMNS.join(',');

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeRideCsvRow(row: RideCsvRow): string {
  return [
    row.timestampMs,
    row.dtMs,
    row.sweepMs,
    row.rpm,
    row.speedKmh,
    row.mapKpa,
    row.throttlePct,
    row.stftB1Pct,
    row.iatC,
    row.oilTempC,
    row.fuelSys,
    row.estFuelLh,
    row.estKmpl,
    row.slowPidPolled,
    row.polledPids,
    row.sweepHz,
    row.cmdRateHz,
    row.interCmdDelayMs,
    row.writeNoResp,
    row.appState,
    row.screenAwake,
    row.extraPids,
    row.rawErrors,
  ]
    .map(csvCell)
    .join(',');
}

export function formatRideFileName(startedAtMs: number): string {
  const d = new Date(startedAtMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `ride_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(
    d.getHours(),
  )}${pad(d.getMinutes())}${pad(d.getSeconds())}.csv`;
}
