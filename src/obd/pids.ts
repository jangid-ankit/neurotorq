import { DecodedPidValue, PidKey, PidReading } from './types';

export interface PidDefinition {
  key: PidKey;
  label: string;
  command: string;
  pidNumber: number;
  byteCount: number;
  unit: string;
  decode: (bytes: number[]) => number;
}

export interface PidCatalogEntry {
  pidNumber: number;
  name: string;
  shortName: string;
  byteCount: number;
  unit: string;
  core?: boolean;
  decodeNumeric?: (bytes: number[]) => number;
  format?: (bytes: number[]) => string;
}

export const CORE_PID_NUMBERS = [0x0c, 0x0d, 0x0b, 0x11];

/**
 * Bitmap query PIDs that report which subsequent PIDs are supported (not sensor values).
 */
export const SUPPORTED_BITMAP_PIDS = new Set([0x00, 0x20, 0x40, 0x60, 0x80, 0xa0, 0xc0]);

const OBD_STANDARDS_MAP: Record<number, string> = {
  1: 'OBD-II CARB',
  2: 'OBD EPA',
  3: 'OBD + OBD-II',
  4: 'OBD-I',
  5: 'Not OBD',
  6: 'EOBD',
  7: 'EOBD + OBD-II',
  8: 'EOBD + OBD',
  9: 'EOBD + OBD + OBD-II',
  10: 'JOBD',
  11: 'JOBD + OBD-II',
  12: 'JOBD + EOBD',
  13: 'JOBD + EOBD + OBD-II',
  17: 'EMD',
  18: 'EMD+',
  28: 'OBDBr-1',
  29: 'OBDBr-2',
  30: 'KOBD',
  31: 'IOBD I',
  32: 'IOBD II',
  33: 'HD EOBD-IV',
  35: 'EURO V / BS6+',
};

const FUEL_SYSTEM_STATUS_MAP: Record<number, string> = {
  0: 'Off',
  1: 'Open (cold)',
  2: 'Closed (O2)',
  4: 'Open (load/cut)',
  8: 'Open (fault)',
  16: 'Closed (O2 fault)',
};

const FUEL_TYPE_MAP: Record<number, string> = {
  1: 'Gasoline',
  2: 'Methanol',
  3: 'Ethanol',
  4: 'Diesel',
  5: 'LPG',
  6: 'CNG',
  8: 'Electric',
  9: 'Bifuel Gas',
};

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function toHexBytes(bytes: number[]): string {
  return bytes.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

function formatFuelTrim(byte: number): number {
  return round1(((byte - 128) * 100) / 128);
}

function formatO2Narrow(bytes: number[]): string {
  const v = round2(bytes[0] / 200);
  if (bytes[1] === 0xff) {
    return `${v.toFixed(2)} V (no trim)`;
  }
  const trim = formatFuelTrim(bytes[1]);
  return `${v.toFixed(2)} V / ${trim >= 0 ? '+' : ''}${trim.toFixed(1)}%`;
}

function formatO2Wide(bytes: number[]): string {
  const lambda = round2(((bytes[0] * 256 + bytes[1]) * 2) / 65536);
  const v = round2(((bytes[2] * 256 + bytes[3]) * 8) / 65536);
  return `λ ${lambda.toFixed(2)} / ${v.toFixed(2)} V`;
}

function formatMonitorStatus(bytes: number[]): string {
  const milOn = (bytes[0] & 0x80) !== 0;
  const dtcCount = bytes[0] & 0x7f;
  return `MIL ${milOn ? 'ON' : 'OFF'} · ${dtcCount} DTC`;
}

function createPidCatalog(): Record<number, PidCatalogEntry> {
  const entries: PidCatalogEntry[] = [
    {
      pidNumber: 0x01,
      name: 'Monitor Status',
      shortName: 'Monitor',
      byteCount: 4,
      unit: '',
      format: formatMonitorStatus,
    },
    {
      pidNumber: 0x02,
      name: 'Freeze DTC',
      shortName: 'Freeze DTC',
      byteCount: 2,
      unit: '',
      format: b => toHexBytes(b),
    },
    {
      pidNumber: 0x03,
      name: 'Fuel System Status',
      shortName: 'Fuel Sys',
      byteCount: 2,
      unit: '',
      format: b => FUEL_SYSTEM_STATUS_MAP[b[0]] ?? `Code ${b[0]}`,
    },
    {
      pidNumber: 0x04,
      name: 'Calculated Engine Load',
      shortName: 'Load',
      byteCount: 1,
      unit: '%',
      decodeNumeric: b => round1((b[0] * 100) / 255),
    },
    {
      pidNumber: 0x05,
      name: 'Coolant Temp',
      shortName: 'Coolant',
      byteCount: 1,
      unit: '°C',
      decodeNumeric: b => b[0] - 40,
    },
    {
      pidNumber: 0x06,
      name: 'Short-Term Fuel Trim B1',
      shortName: 'STFT B1',
      byteCount: 1,
      unit: '%',
      decodeNumeric: b => formatFuelTrim(b[0]),
    },
    {
      pidNumber: 0x07,
      name: 'Long-Term Fuel Trim B1',
      shortName: 'LTFT B1',
      byteCount: 1,
      unit: '%',
      decodeNumeric: b => formatFuelTrim(b[0]),
    },
    {
      pidNumber: 0x0a,
      name: 'Fuel Pressure',
      shortName: 'Fuel P',
      byteCount: 1,
      unit: 'kPa',
      decodeNumeric: b => b[0] * 3,
    },
    {
      pidNumber: 0x0b,
      name: 'Intake MAP',
      shortName: 'MAP',
      byteCount: 1,
      unit: 'kPa',
      core: true,
      decodeNumeric: b => b[0],
    },
    {
      pidNumber: 0x0c,
      name: 'Engine RPM',
      shortName: 'RPM',
      byteCount: 2,
      unit: 'rpm',
      core: true,
      decodeNumeric: b => (b[0] * 256 + b[1]) / 4,
      format: b => Math.round((b[0] * 256 + b[1]) / 4).toLocaleString(),
    },
    {
      pidNumber: 0x0d,
      name: 'Vehicle Speed',
      shortName: 'Speed',
      byteCount: 1,
      unit: 'km/h',
      core: true,
      decodeNumeric: b => b[0],
    },
    {
      pidNumber: 0x0e,
      name: 'Timing Advance',
      shortName: 'Timing',
      byteCount: 1,
      unit: '°',
      decodeNumeric: b => round1(b[0] / 2 - 64),
    },
    {
      pidNumber: 0x0f,
      name: 'Intake Air Temp',
      shortName: 'IAT',
      byteCount: 1,
      unit: '°C',
      decodeNumeric: b => b[0] - 40,
    },
    {
      pidNumber: 0x10,
      name: 'MAF Air Flow Rate',
      shortName: 'MAF',
      byteCount: 2,
      unit: 'g/s',
      decodeNumeric: b => round2((b[0] * 256 + b[1]) / 100),
    },
    {
      pidNumber: 0x11,
      name: 'Throttle Position',
      shortName: 'Throttle',
      byteCount: 1,
      unit: '%',
      core: true,
      decodeNumeric: b => round1((b[0] * 100) / 255),
    },
    {
      pidNumber: 0x13,
      name: 'O2 Sensors Present',
      shortName: 'O2 Map',
      byteCount: 1,
      unit: '',
      format: b => `0x${b[0].toString(16).toUpperCase().padStart(2, '0')}`,
    },
    {
      pidNumber: 0x14,
      name: 'O2 Sensor B1S1',
      shortName: 'O2 B1S1',
      byteCount: 2,
      unit: '',
      decodeNumeric: b => round2(b[0] / 200),
      format: formatO2Narrow,
    },
    {
      pidNumber: 0x15,
      name: 'O2 Sensor B1S2',
      shortName: 'O2 B1S2',
      byteCount: 2,
      unit: '',
      decodeNumeric: b => round2(b[0] / 200),
      format: formatO2Narrow,
    },
    {
      pidNumber: 0x1c,
      name: 'OBD Standard',
      shortName: 'OBD Std',
      byteCount: 1,
      unit: '',
      format: b => OBD_STANDARDS_MAP[b[0]] ?? `Std ${b[0]}`,
    },
    {
      pidNumber: 0x1f,
      name: 'Engine Run Time',
      shortName: 'Run Time',
      byteCount: 2,
      unit: 's',
      decodeNumeric: b => b[0] * 256 + b[1],
    },
    {
      pidNumber: 0x21,
      name: 'Distance w/ MIL On',
      shortName: 'MIL Dist',
      byteCount: 2,
      unit: 'km',
      decodeNumeric: b => b[0] * 256 + b[1],
    },
    {
      pidNumber: 0x24,
      name: 'Wideband O2 B1S1',
      shortName: 'WB O2 B1S1',
      byteCount: 4,
      unit: '',
      decodeNumeric: b => round2(((b[0] * 256 + b[1]) * 2) / 65536),
      format: formatO2Wide,
    },
    {
      pidNumber: 0x2e,
      name: 'Commanded Evap Purge',
      shortName: 'Evap Purge',
      byteCount: 1,
      unit: '%',
      decodeNumeric: b => round1((b[0] * 100) / 255),
    },
    {
      pidNumber: 0x2f,
      name: 'Fuel Tank Level',
      shortName: 'Fuel Lvl',
      byteCount: 1,
      unit: '%',
      decodeNumeric: b => round1((b[0] * 100) / 255),
    },
    {
      pidNumber: 0x30,
      name: 'Warmups Since Clear',
      shortName: 'Warmups',
      byteCount: 1,
      unit: '',
      decodeNumeric: b => b[0],
    },
    {
      pidNumber: 0x31,
      name: 'Distance Since Clear',
      shortName: 'Dist Clr',
      byteCount: 2,
      unit: 'km',
      decodeNumeric: b => b[0] * 256 + b[1],
    },
    {
      pidNumber: 0x33,
      name: 'Barometric Pressure',
      shortName: 'Baro',
      byteCount: 1,
      unit: 'kPa',
      decodeNumeric: b => b[0],
    },
    {
      pidNumber: 0x34,
      name: 'Wideband O2 B1S1 (Current)',
      shortName: 'WB O2 I',
      byteCount: 4,
      unit: '',
      decodeNumeric: b => round2(((b[0] * 256 + b[1]) * 2) / 65536),
      format: b => {
        const lambda = round2(((b[0] * 256 + b[1]) * 2) / 65536);
        const ma = round2((b[2] * 256 + b[3]) / 256 - 128);
        return `λ ${lambda.toFixed(2)} / ${ma.toFixed(1)} mA`;
      },
    },
    {
      pidNumber: 0x3c,
      name: 'Catalyst Temp B1S1',
      shortName: 'Cat Temp',
      byteCount: 2,
      unit: '°C',
      decodeNumeric: b => round1((b[0] * 256 + b[1]) / 10 - 40),
    },
    {
      pidNumber: 0x41,
      name: 'Monitor Status (Drive Cycle)',
      shortName: 'Mon Cycle',
      byteCount: 4,
      unit: '',
      format: b => toHexBytes(b),
    },
    {
      pidNumber: 0x42,
      name: 'Control Module Voltage',
      shortName: 'Battery V',
      byteCount: 2,
      unit: 'V',
      decodeNumeric: b => round2((b[0] * 256 + b[1]) / 1000),
    },
    {
      pidNumber: 0x43,
      name: 'Absolute Load Value',
      shortName: 'Abs Load',
      byteCount: 2,
      unit: '%',
      decodeNumeric: b => round1(((b[0] * 256 + b[1]) * 100) / 255),
    },
    {
      pidNumber: 0x44,
      name: 'Commanded Equivalence Ratio',
      shortName: 'Cmd Lambda',
      byteCount: 2,
      unit: 'λ',
      decodeNumeric: b => round2(((b[0] * 256 + b[1]) * 2) / 65536),
    },
    {
      pidNumber: 0x45,
      name: 'Relative Throttle Pos',
      shortName: 'Rel TPS',
      byteCount: 1,
      unit: '%',
      decodeNumeric: b => round1((b[0] * 100) / 255),
    },
    {
      pidNumber: 0x46,
      name: 'Ambient Air Temp',
      shortName: 'Ambient',
      byteCount: 1,
      unit: '°C',
      decodeNumeric: b => b[0] - 40,
    },
    {
      pidNumber: 0x47,
      name: 'Absolute Throttle B',
      shortName: 'TPS B',
      byteCount: 1,
      unit: '%',
      decodeNumeric: b => round1((b[0] * 100) / 255),
    },
    {
      pidNumber: 0x49,
      name: 'Accelerator Pedal D',
      shortName: 'Pedal D',
      byteCount: 1,
      unit: '%',
      decodeNumeric: b => round1((b[0] * 100) / 255),
    },
    {
      pidNumber: 0x4a,
      name: 'Accelerator Pedal E',
      shortName: 'Pedal E',
      byteCount: 1,
      unit: '%',
      decodeNumeric: b => round1((b[0] * 100) / 255),
    },
    {
      pidNumber: 0x4c,
      name: 'Commanded Throttle',
      shortName: 'Cmd TPS',
      byteCount: 1,
      unit: '%',
      decodeNumeric: b => round1((b[0] * 100) / 255),
    },
    {
      pidNumber: 0x4d,
      name: 'Time Run w/ MIL On',
      shortName: 'MIL Time',
      byteCount: 2,
      unit: 'min',
      decodeNumeric: b => b[0] * 256 + b[1],
    },
    {
      pidNumber: 0x4e,
      name: 'Time Since Clear',
      shortName: 'Clr Time',
      byteCount: 2,
      unit: 'min',
      decodeNumeric: b => b[0] * 256 + b[1],
    },
    {
      pidNumber: 0x51,
      name: 'Fuel Type',
      shortName: 'Fuel Type',
      byteCount: 1,
      unit: '',
      format: b => FUEL_TYPE_MAP[b[0]] ?? `Type ${b[0]}`,
    },
    {
      pidNumber: 0x5a,
      name: 'Relative Pedal Position',
      shortName: 'Rel Pedal',
      byteCount: 1,
      unit: '%',
      decodeNumeric: b => round1((b[0] * 100) / 255),
    },
    {
      pidNumber: 0x5c,
      name: 'Engine Oil Temp',
      shortName: 'Oil Temp',
      byteCount: 1,
      unit: '°C',
      decodeNumeric: b => b[0] - 40,
    },
    {
      pidNumber: 0x5e,
      name: 'Engine Fuel Rate',
      shortName: 'Fuel Rate',
      byteCount: 2,
      unit: 'L/h',
      decodeNumeric: b => round2((b[0] * 256 + b[1]) / 20),
    },
  ];

  const map: Record<number, PidCatalogEntry> = {};
  for (const entry of entries) {
    map[entry.pidNumber] = entry;
  }
  return map;
}

export const PID_CATALOG: Record<number, PidCatalogEntry> = createPidCatalog();

export const MODE01_PIDS: Record<PidKey, PidDefinition> = {
  rpm: {
    key: 'rpm',
    label: 'RPM',
    command: '010C',
    pidNumber: 0x0c,
    byteCount: 2,
    unit: 'rpm',
    decode: ([a, b]) => (a * 256 + b) / 4,
  },
  speed: {
    key: 'speed',
    label: 'Speed',
    command: '010D',
    pidNumber: 0x0d,
    byteCount: 1,
    unit: 'km/h',
    decode: ([a]) => a,
  },
  map: {
    key: 'map',
    label: 'MAP',
    command: '010B',
    pidNumber: 0x0b,
    byteCount: 1,
    unit: 'kPa',
    decode: ([a]) => a,
  },
  throttle: {
    key: 'throttle',
    label: 'Throttle',
    command: '0111',
    pidNumber: 0x11,
    byteCount: 1,
    unit: '%',
    decode: ([a]) => round1((a * 100) / 255),
  },
};

export function getPidMeta(pidNumber: number): {
  command: string;
  name: string;
  shortName: string;
  unit: string;
  known: boolean;
  core: boolean;
} {
  const entry = PID_CATALOG[pidNumber];
  const hex = pidNumber.toString(16).toUpperCase().padStart(2, '0');
  return {
    command: `01${hex}`,
    name: entry ? entry.name : `PID 0x${hex} (raw)`,
    shortName: entry ? entry.shortName : `0x${hex}`,
    unit: entry?.unit ?? '',
    known: Boolean(entry),
    core: Boolean(entry?.core),
  };
}

/**
 * Extracts payload data bytes from a Mode 01 response matching `41 <PID> <bytes...>`.
 * Handles both spaced (`41 0C 1A F8`) and compact (`410C1AF8`) formats,
 * as well as leading status text like `SEARCHING...`.
 */
export function extractMode01Payload(
  rawText: string,
  expectedPidHex: string,
  expectedByteCount?: number,
): number[] | null {
  const pidUpper = expectedPidHex.trim().toUpperCase().padStart(2, '0');
  const header = `41${pidUpper}`;

  const compact = rawText.toUpperCase().replace(/\s+/g, '');
  const idx = compact.indexOf(header);
  if (idx === -1) {
    return null;
  }

  const tail = compact.slice(idx + header.length);
  const hexMatch = tail.match(/^[0-9A-F]+/);
  if (!hexMatch) {
    return null;
  }

  const availableHex = hexMatch[0];
  const neededHexLen =
    expectedByteCount !== undefined
      ? expectedByteCount * 2
      : Math.floor(availableHex.length / 2) * 2;

  if (neededHexLen === 0 || availableHex.length < neededHexLen) {
    return null;
  }

  const dataHex = availableHex.slice(0, neededHexLen);
  const bytes: number[] = [];
  for (let i = 0; i < neededHexLen; i += 2) {
    bytes.push(parseInt(dataHex.slice(i, i + 2), 16));
  }
  return bytes;
}

/**
 * Decodes a supported-PID bitmap block (`0100`, `0120`, `0140`, `0160`).
 * `baseOffset` is 0x00 for 0100, 0x20 for 0120, 0x40 for 0140, etc.
 */
export function parseSupportedPidsBlock(
  rawText: string,
  baseOffset: number,
): number[] | null {
  const queryHex = baseOffset.toString(16).toUpperCase().padStart(2, '0');
  const bytes = extractMode01Payload(rawText, queryHex, 4);
  if (!bytes) {
    return null;
  }

  const supported: number[] = [];
  for (let byteIndex = 0; byteIndex < 4; byteIndex++) {
    const value = bytes[byteIndex];
    for (let bit = 0; bit < 8; bit++) {
      const mask = 1 << (7 - bit);
      if ((value & mask) !== 0) {
        const pidNum = baseOffset + byteIndex * 8 + bit + 1;
        supported.push(pidNum);
      }
    }
  }
  return supported;
}

/**
 * Decodes `0100` response (`41 00 A B C D`) into the list of supported Mode 01 PIDs (0x01–0x20).
 */
export function parseSupportedPids01To20(rawText: string): number[] | null {
  return parseSupportedPidsBlock(rawText, 0x00);
}

export function decodePidNumber(
  pidNumber: number,
  rawText: string,
): DecodedPidValue | null {
  const entry = PID_CATALOG[pidNumber];
  const pidHex = pidNumber.toString(16).toUpperCase().padStart(2, '0');
  const bytes = extractMode01Payload(rawText, pidHex, entry?.byteCount);
  if (!bytes) {
    return null;
  }

  const rawHex = toHexBytes(bytes);
  const meta = getPidMeta(pidNumber);

  if (!entry) {
    return {
      pidNumber,
      command: meta.command,
      name: meta.name,
      unit: '',
      numericValue: null,
      formatted: rawHex,
      rawHex,
      known: false,
    };
  }

  const numericValue = entry.decodeNumeric ? entry.decodeNumeric(bytes) : null;
  const formatted = entry.format
    ? entry.format(bytes)
    : numericValue !== null
    ? `${numericValue}${entry.unit ? ` ${entry.unit}` : ''}`
    : rawHex;

  return {
    pidNumber,
    command: meta.command,
    name: meta.name,
    unit: meta.unit,
    numericValue,
    formatted,
    rawHex,
    known: true,
  };
}

export function parseMode01Pid(
  pidKey: PidKey,
  rawText: string,
  timestampMs: number = Date.now(),
): PidReading | null {
  const def = MODE01_PIDS[pidKey];
  const pidHex = def.pidNumber.toString(16).toUpperCase().padStart(2, '0');
  const bytes = extractMode01Payload(rawText, pidHex, def.byteCount);
  if (!bytes) {
    return null;
  }

  const value = def.decode(bytes);
  return {
    pid: pidKey,
    command: def.command,
    value,
    unit: def.unit,
    rawHex: toHexBytes(bytes),
    timestampMs,
  };
}

export function formatPidHex(pidNumber: number): string {
  return `01${pidNumber.toString(16).toUpperCase().padStart(2, '0')}`;
}

export function formatMultiPidHex(pidNumbers: number[]): string {
  const body = pidNumbers
    .map(p => p.toString(16).toUpperCase().padStart(2, '0'))
    .join('');
  return `01${body}`;
}

export function hasKnownByteCount(pidNumber: number): boolean {
  return PID_CATALOG[pidNumber]?.byteCount !== undefined;
}

export function chunkPids(pidNumbers: number[], maxPerRequest = 6): number[][] {
  const chunks: number[][] = [];
  for (let i = 0; i < pidNumbers.length; i += maxPerRequest) {
    chunks.push(pidNumbers.slice(i, i + maxPerRequest));
  }
  return chunks;
}

/**
 * Reassembles a single-frame OR ISO-TP multi-frame Mode 01 response into one
 * uppercase hex string without spaces or frame headers.
 * Example multi-frame input:
 *   "00B\r0: 41 0C 00 00 0D 00\r1: 0B 64 06 80 00"
 * -> "410C00000D000B64068000"
 */
export function reassembleIsoTpHex(rawText: string): string {
  const lines = rawText
    .replace(/\r/g, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0 && !/^SEARCHING\.{0,3}$/i.test(l));

  const frameLines: Array<{ index: number; hex: string }> = [];
  for (const line of lines) {
    const match = line.match(/^([0-9A-F]{1,2}):\s*([0-9A-F\s]+)$/i);
    if (match) {
      frameLines.push({
        index: parseInt(match[1], 16),
        hex: match[2].toUpperCase().replace(/\s+/g, ''),
      });
    }
  }

  if (frameLines.length > 0) {
    frameLines.sort((a, b) => a.index - b.index);
    return frameLines.map(f => f.hex).join('');
  }

  return lines.join('').toUpperCase().replace(/\s+/g, '');
}

/**
 * Decodes a multi-PID Mode 01 response (single-frame or ISO-TP multi-frame)
 * matching `requestedPids` in exact order. Stops once all requested PIDs are
 * parsed so trailing ISO-TP padding bytes (e.g. `00`) are safely ignored.
 */
export function parseMultiPidMode01Response(
  requestedPids: number[],
  rawText: string,
): DecodedPidValue[] | null {
  if (requestedPids.length === 0) {
    return [];
  }
  if (!requestedPids.every(hasKnownByteCount)) {
    return null;
  }

  const stream = reassembleIsoTpHex(rawText);
  const startIdx = stream.indexOf('41');
  if (startIdx === -1) {
    return null;
  }

  let cursor = startIdx + 2;
  const results: DecodedPidValue[] = [];

  for (const pidNumber of requestedPids) {
    const entry = PID_CATALOG[pidNumber];
    const expectedHex = pidNumber.toString(16).toUpperCase().padStart(2, '0');
    const actualHex = stream.slice(cursor, cursor + 2);
    if (actualHex !== expectedHex) {
      return null;
    }
    cursor += 2;

    const neededHexLen = entry.byteCount * 2;
    const dataHex = stream.slice(cursor, cursor + neededHexLen);
    if (dataHex.length < neededHexLen || !/^[0-9A-F]+$/.test(dataHex)) {
      return null;
    }
    cursor += neededHexLen;

    const bytes: number[] = [];
    for (let i = 0; i < neededHexLen; i += 2) {
      bytes.push(parseInt(dataHex.slice(i, i + 2), 16));
    }

    const rawHex = toHexBytes(bytes);
    const meta = getPidMeta(pidNumber);
    const numericValue = entry.decodeNumeric ? entry.decodeNumeric(bytes) : null;
    const formatted = entry.format
      ? entry.format(bytes)
      : numericValue !== null
      ? `${numericValue}${entry.unit ? ` ${entry.unit}` : ''}`
      : rawHex;

    results.push({
      pidNumber,
      command: meta.command,
      name: meta.name,
      unit: meta.unit,
      numericValue,
      formatted,
      rawHex,
      known: true,
    });
  }

  return results;
}
