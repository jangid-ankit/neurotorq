export type BleAdapterState =
  | 'unknown'
  | 'resetting'
  | 'unsupported'
  | 'unauthorized'
  | 'on'
  | 'off'
  | 'turning_on'
  | 'turning_off';

export interface DiscoveredDevice {
  id: string;
  name: string | null;
  rssi: number;
  serviceUUIDs: string[];
  isConnectable?: boolean;
}

export interface CharacteristicInfo {
  serviceUUID: string;
  characteristicUUID: string;
  properties: string[];
}

export interface GattProfile {
  deviceId: string;
  characteristics: CharacteristicInfo[];
}

export interface UartEndpoints {
  rx: CharacteristicInfo;
  tx: CharacteristicInfo;
  writeWithoutResponse: boolean;
  reason: string;
}

export interface DisconnectInfo {
  domain?: string;
  code?: number;
  description?: string;
}

export interface BluetoothTransport {
  start(): Promise<void>;
  checkState(): Promise<BleAdapterState>;
  onStateChange(handler: (state: BleAdapterState) => void): () => void;
  scan(
    durationSeconds: number,
    onDevice: (device: DiscoveredDevice) => void,
    onDone?: () => void,
  ): Promise<void>;
  stopScan(): Promise<void>;
  connect(deviceId: string): Promise<void>;
  disconnect(deviceId: string): Promise<void>;
  discoverGatt(deviceId: string): Promise<GattProfile>;
  startNotifications(
    deviceId: string,
    serviceUUID: string,
    characteristicUUID: string,
    onBytes: (bytes: number[]) => void,
  ): Promise<void>;
  stopNotifications(
    deviceId: string,
    serviceUUID: string,
    characteristicUUID: string,
  ): Promise<void>;
  writeBytes(
    deviceId: string,
    serviceUUID: string,
    characteristicUUID: string,
    bytes: number[],
    withoutResponse: boolean,
  ): Promise<void>;
  onDisconnect(
    handler: (deviceId: string, info?: DisconnectInfo) => void,
  ): () => void;
  dispose?(): void;
}
