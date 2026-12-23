import { CharacteristicInfo, GattProfile, UartEndpoints } from './types';

const BT_BASE_SUFFIX = '-0000-1000-8000-00805F9B34FB';

/**
 * Common BLE UART-over-GATT service UUIDs used by ELM327 adapters.
 * Ordered by prevalence on generic iOS-compatible Super Mini / Vlink / Veepeak dongles.
 */
export const KNOWN_OBD_SERVICE_UUIDS = [
  'FFF0',
  'FFE0',
  '18F0',
  'E7810A71-73AE-499D-8C15-FAA9AEF0C3F2', // Common Vgate / generic 128-bit serial
  '6E400001-B5A3-F393-E0A9-E50E24DCCA9E', // Nordic UART Service (NUS)
  '0000FFF0-0000-1000-8000-00805F9B34FB',
  '0000FFE0-0000-1000-8000-00805F9B34FB',
  '000018F0-0000-1000-8000-00805F9B34FB',
];

/**
 * Standard non-UART BLE services that should not be auto-selected as OBD channels.
 */
const IGNORED_SERVICE_SHORT_UUIDS = new Set([
  '1800', // Generic Access
  '1801', // Generic Attribute
  '180A', // Device Information
  '180F', // Battery Service
]);

export function normalizeUuid(uuid: string): string {
  const upper = uuid.trim().toUpperCase();
  if (upper.length === 4 && /^[0-9A-F]{4}$/.test(upper)) {
    return upper;
  }
  if (upper.length === 8 && upper.startsWith('0000') && /^[0-9A-F]{8}$/.test(upper)) {
    return upper.slice(4);
  }
  if (upper.startsWith('0000') && upper.endsWith(BT_BASE_SUFFIX)) {
    return upper.slice(4, 8);
  }
  return upper;
}

export function uuidsEqual(a: string, b: string): boolean {
  return normalizeUuid(a) === normalizeUuid(b);
}

export function isObdCandidateName(name: string | null): boolean {
  if (!name) {
    return false;
  }
  return /obd|elm|vlink|v-link|veepeak|icar|carista|ios-v|ble-obd|konnwei|mucar|anc/i.test(
    name,
  );
}

export function isRxCharacteristic(c: CharacteristicInfo): boolean {
  return c.properties.some(p => {
    const lower = p.toLowerCase();
    return lower === 'notify' || lower === 'indicate';
  });
}

export function isTxCharacteristic(c: CharacteristicInfo): boolean {
  return c.properties.some(p => {
    const lower = p.toLowerCase();
    return lower === 'write' || lower === 'writewithoutresponse';
  });
}

export function prefersWriteWithoutResponse(c: CharacteristicInfo): boolean {
  const hasWrite = c.properties.some(p => p.toLowerCase() === 'write');
  const hasWriteNoResp = c.properties.some(
    p => p.toLowerCase() === 'writewithoutresponse',
  );
  // Prefer WriteWithResponse when both exist (more reliable on V2.1 clones);
  // fall back to WriteWithoutResponse if it's the only supported mode.
  return !hasWrite && hasWriteNoResp;
}

function pickPairFromGroup(
  chars: CharacteristicInfo[],
  reason: string,
): UartEndpoints | null {
  const rxCandidates = chars.filter(isRxCharacteristic);
  const txCandidates = chars.filter(isTxCharacteristic);

  if (rxCandidates.length === 0 || txCandidates.length === 0) {
    return null;
  }

  // Prefer distinct RX/TX if available (e.g. FFF1 notify + FFF2 write);
  // otherwise allow shared RX/TX (e.g. FFE1 notify+write).
  const rx = rxCandidates[0];
  const distinctTx = txCandidates.find(
    c => !uuidsEqual(c.characteristicUUID, rx.characteristicUUID),
  );
  const tx = distinctTx ?? txCandidates[0];

  return {
    rx,
    tx,
    writeWithoutResponse: prefersWriteWithoutResponse(tx),
    reason,
  };
}

/**
 * Heuristically picks the best RX (notify/indicate) and TX (write) characteristics
 * from a discovered GATT profile. Users can always override these manually in the UI.
 */
export function selectObdUartEndpoints(profile: GattProfile): UartEndpoints | null {
  const byService = new Map<string, CharacteristicInfo[]>();
  for (const ch of profile.characteristics) {
    const key = normalizeUuid(ch.serviceUUID);
    const list = byService.get(key) ?? [];
    list.push(ch);
    byService.set(key, list);
  }

  // 1. Check known ELM327/UART services first
  for (const known of KNOWN_OBD_SERVICE_UUIDS) {
    const key = normalizeUuid(known);
    const group = byService.get(key);
    if (!group) {
      continue;
    }
    const pair = pickPairFromGroup(group, `Matched known OBD/UART service ${key}`);
    if (pair) {
      return pair;
    }
  }

  // 2. Fallback: any non-standard service offering both notify/indicate and write
  for (const [serviceKey, group] of byService.entries()) {
    if (IGNORED_SERVICE_SHORT_UUIDS.has(serviceKey)) {
      continue;
    }
    const pair = pickPairFromGroup(
      group,
      `Fallback UART pair in service ${serviceKey}`,
    );
    if (pair) {
      return pair;
    }
  }

  return null;
}
