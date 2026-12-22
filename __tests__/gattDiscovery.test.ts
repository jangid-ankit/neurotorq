import {
  isObdCandidateName,
  normalizeUuid,
  selectObdUartEndpoints,
} from '../src/bluetooth/gattDiscovery';

describe('gattDiscovery', () => {
  test('normalizes 16-bit and 128-bit Bluetooth base UUIDs', () => {
    expect(normalizeUuid('fff0')).toBe('FFF0');
    expect(normalizeUuid('0000fff1-0000-1000-8000-00805f9b34fb')).toBe('FFF1');
    expect(normalizeUuid('0000FFE0')).toBe('FFE0');
    expect(normalizeUuid('e7810a71-73ae-499d-8c15-faa9aef0c3f2')).toBe(
      'E7810A71-73AE-499D-8C15-FAA9AEF0C3F2',
    );
  });

  test('detects common OBD adapter names', () => {
    expect(isObdCandidateName('OBDII')).toBe(true);
    expect(isObdCandidateName('IOS-Vlink')).toBe(true);
    expect(isObdCandidateName('VEEPEAK')).toBe(true);
    expect(isObdCandidateName('ELM327-BLE')).toBe(true);
    expect(isObdCandidateName('AirPods Pro')).toBe(false);
    expect(isObdCandidateName(null)).toBe(false);
  });

  test('prefers known FFF0 service with distinct RX and TX', () => {
    const result = selectObdUartEndpoints({
      deviceId: 'd1',
      characteristics: [
        { serviceUUID: '1800', characteristicUUID: '2A00', properties: ['Read'] },
        { serviceUUID: 'FFF0', characteristicUUID: 'FFF1', properties: ['Notify'] },
        {
          serviceUUID: 'FFF0',
          characteristicUUID: 'FFF2',
          properties: ['Write', 'WriteWithoutResponse'],
        },
      ],
    });

    expect(result).not.toBeNull();
    expect(result!.rx.characteristicUUID).toBe('FFF1');
    expect(result!.tx.characteristicUUID).toBe('FFF2');
    expect(result!.writeWithoutResponse).toBe(false);
  });

  test('supports shared RX/TX characteristic on FFE0/FFE1', () => {
    const result = selectObdUartEndpoints({
      deviceId: 'd2',
      characteristics: [
        {
          serviceUUID: '0000FFE0-0000-1000-8000-00805F9B34FB',
          characteristicUUID: '0000FFE1-0000-1000-8000-00805F9B34FB',
          properties: ['Notify', 'WriteWithoutResponse'],
        },
      ],
    });

    expect(result).not.toBeNull();
    expect(result!.rx.characteristicUUID).toBe(result!.tx.characteristicUUID);
    expect(result!.writeWithoutResponse).toBe(true);
  });

  test('ignores standard services when falling back', () => {
    const result = selectObdUartEndpoints({
      deviceId: 'd3',
      characteristics: [
        {
          serviceUUID: '1801',
          characteristicUUID: '2A05',
          properties: ['Indicate', 'Write'],
        },
        {
          serviceUUID: '180F',
          characteristicUUID: '2A19',
          properties: ['Read', 'Notify'],
        },
      ],
    });

    expect(result).toBeNull();
  });
});
