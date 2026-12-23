import {
  BleAdapterState,
  BluetoothTransport,
  DiscoveredDevice,
  GattProfile,
} from '../bluetooth/types';

export type MockResponder = (command: string) => string | string[] | null;

function stringToBytes(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    bytes.push(text.charCodeAt(i));
  }
  return bytes;
}

/**
 * Simulated BLE ELM327 adapter for offline unit tests and protocol verification.
 */
export class MockBluetoothTransport implements BluetoothTransport {
  private notifyCallback: ((bytes: number[]) => void) | null = null;
  private disconnectHandlers = new Set<(deviceId: string) => void>();
  private responder: MockResponder;
  private chunkSize: number;

  public writtenCommands: string[] = [];

  constructor(responder: MockResponder, chunkSize: number = 8) {
    this.responder = responder;
    this.chunkSize = chunkSize;
  }

  async start(): Promise<void> {}

  async checkState(): Promise<BleAdapterState> {
    return 'on';
  }

  onStateChange(_handler: (state: BleAdapterState) => void): () => void {
    return () => {};
  }

  async scan(
    _durationSeconds: number,
    onDevice: (device: DiscoveredDevice) => void,
    onDone?: () => void,
  ): Promise<void> {
    onDevice({
      id: 'MOCK-ELM327',
      name: 'OBDII',
      rssi: -52,
      serviceUUIDs: ['FFF0'],
    });
    onDone?.();
  }

  async stopScan(): Promise<void> {}

  async connect(_deviceId: string): Promise<void> {}

  async disconnect(deviceId: string): Promise<void> {
    this.triggerDisconnect(deviceId);
  }

  async discoverGatt(deviceId: string): Promise<GattProfile> {
    return {
      deviceId,
      characteristics: [
        {
          serviceUUID: 'FFF0',
          characteristicUUID: 'FFF1',
          properties: ['Notify'],
        },
        {
          serviceUUID: 'FFF0',
          characteristicUUID: 'FFF2',
          properties: ['Write', 'WriteWithoutResponse'],
        },
      ],
    };
  }

  async startNotifications(
    _deviceId: string,
    _serviceUUID: string,
    _characteristicUUID: string,
    onBytes: (bytes: number[]) => void,
  ): Promise<void> {
    this.notifyCallback = onBytes;
  }

  async stopNotifications(): Promise<void> {
    this.notifyCallback = null;
  }

  async writeBytes(
    _deviceId: string,
    _serviceUUID: string,
    _characteristicUUID: string,
    bytes: number[],
    _withoutResponse: boolean,
  ): Promise<void> {
    const cmd = bytes
      .map(b => String.fromCharCode(b))
      .join('')
      .trim();
    this.writtenCommands.push(cmd);

    const reply = this.responder(cmd);
    if (reply === null) {
      return; // Simulate silent timeout
    }

    const chunks = Array.isArray(reply)
      ? reply
      : this.splitChunks(reply, this.chunkSize);

    setTimeout(() => {
      for (const chunk of chunks) {
        this.notifyCallback?.(stringToBytes(chunk));
      }
    }, 5);
  }

  onDisconnect(handler: (deviceId: string) => void): () => void {
    this.disconnectHandlers.add(handler);
    return () => {
      this.disconnectHandlers.delete(handler);
    };
  }

  triggerDisconnect(deviceId: string): void {
    for (const handler of this.disconnectHandlers) {
      handler(deviceId);
    }
  }

  private splitChunks(text: string, size: number): string[] {
    const out: string[] = [];
    for (let i = 0; i < text.length; i += size) {
      out.push(text.slice(i, i + size));
    }
    return out;
  }
}

const hex2 = (n: number): string =>
  Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .toUpperCase()
    .padStart(2, '0');

/**
 * Realistic Honda CB350RS ELM327 simulator supporting init, PID bitmap
 * discovery, MIL/DTC health checks, and single or batched Mode 01 sweeps.
 */
export function createCb350MockResponder(): MockResponder {
  let tick = 0;
  return (rawCmd: string): string => {
    const cmd = rawCmd.replace(/\s+/g, '').toUpperCase();
    tick += 1;

    if (cmd === 'ATZ') {
      return 'ELM327 v1.5\r>';
    }
    if (['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP0', 'ATAT2'].includes(cmd)) {
      return 'OK\r>';
    }
    if (cmd === 'ATDP') {
      return 'AUTO, ISO 15765-4 (CAN 11/500)\r>';
    }

    // Supported PID bitmaps: 01, 03, 06, 0B, 0C, 0D, 0F, 11, 20, 40, 5C
    if (cmd === '0100') {
      return '4100A43A8001>';
    }
    if (cmd === '0120') {
      return '412000000001>';
    }
    if (cmd === '0140') {
      return '414000000010>';
    }
    if (cmd === '0101') {
      return '410100076100>'; // MIL off, 0 stored DTCs
    }

    const rpm = Math.round(3200 + Math.sin(tick / 10) * 1200);
    const speed = Math.round(55 + Math.sin(tick / 12) * 20);
    const map = Math.round(52 + Math.sin(tick / 10) * 15);
    const tps = Math.round(25 + Math.sin(tick / 10) * 15);
    const oilC = Math.min(105, Math.round(72 + tick * 0.05));

    const values: Record<string, string> = {
      '03': '0200',
      '06': hex2(128), // 0% STFT
      '0B': hex2(map),
      '0C': hex2(Math.floor((rpm * 4) / 256)) + hex2((rpm * 4) % 256),
      '0D': hex2(speed),
      '0F': hex2(32 + 40), // 32°C IAT
      '11': hex2((tps * 255) / 100),
      '5C': hex2(oilC + 40),
    };

    if (cmd.startsWith('01')) {
      const pids = cmd.slice(2).match(/.{2}/g) ?? [];
      const payload = pids
        .filter(p => values[p])
        .map(p => `${p}${values[p]}`)
        .join('');
      return payload ? `41${payload}>` : 'NO DATA>';
    }

    return 'OK\r>';
  };
}
