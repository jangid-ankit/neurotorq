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
