import BleManager, {Characteristic, Peripheral} from 'react-native-ble-manager';
import {uuidsEqual} from './gattDiscovery';
import {
  BleAdapterState,
  BluetoothTransport,
  CharacteristicInfo,
  DisconnectInfo,
  DiscoveredDevice,
  GattProfile,
} from './types';

function extractProperties(props: Characteristic['properties']): string[] {
  if (Array.isArray(props)) {
    return props.map(String);
  }
  if (props && typeof props === 'object') {
    return Object.keys(props).filter(Boolean);
  }
  return [];
}

function toDiscoveredDevice(p: Peripheral): DiscoveredDevice {
  const name = p.name?.trim() || p.advertising?.localName?.trim() || null;
  return {
    id: p.id,
    name,
    rssi: p.rssi,
    serviceUUIDs: p.advertising?.serviceUUIDs ?? [],
    isConnectable: p.advertising?.isConnectable,
  };
}

export class BleManagerTransport implements BluetoothTransport {
  private started = false;
  private activeScanSub: {remove(): void} | null = null;
  private activeStopScanSub: {remove(): void} | null = null;
  private notifyHandlers = new Map<string, (bytes: number[]) => void>();
  private valueUpdateSub: {remove(): void} | null = null;

  async start(): Promise<void> {
    if (this.started) {
      return;
    }
    await BleManager.start({
      showAlert: false,
      // Avoid duplicate characteristic discovery and stale-attribute crashes on iOS.
      discoverIncludedServices: false,
    });
    this.started = true;
    this.ensureValueListener();
  }

  async checkState(): Promise<BleAdapterState> {
    const state = await BleManager.checkState();
    return state as BleAdapterState;
  }

  onStateChange(handler: (state: BleAdapterState) => void): () => void {
    const sub = BleManager.onDidUpdateState(({state}) => {
      handler(state as BleAdapterState);
    });
    return () => sub.remove();
  }

  async scan(
    durationSeconds: number,
    onDevice: (device: DiscoveredDevice) => void,
    onDone?: () => void,
  ): Promise<void> {
    this.clearScanSubscriptions();

    this.activeScanSub = BleManager.onDiscoverPeripheral(peripheral => {
      onDevice(toDiscoveredDevice(peripheral));
    });
    this.activeStopScanSub = BleManager.onStopScan(() => {
      this.clearScanSubscriptions();
      onDone?.();
    });

    await BleManager.scan({
      serviceUUIDs: [],
      seconds: durationSeconds,
      allowDuplicates: false,
    });
  }

  async stopScan(): Promise<void> {
    try {
      await BleManager.stopScan();
    } finally {
      this.clearScanSubscriptions();
    }
  }

  async connect(deviceId: string): Promise<void> {
    await BleManager.connect(deviceId);
  }

  async disconnect(deviceId: string): Promise<void> {
    for (const key of this.notifyHandlers.keys()) {
      if (key.startsWith(`${deviceId}|`)) {
        this.notifyHandlers.delete(key);
      }
    }
    await BleManager.disconnect(deviceId, true);
  }

  async discoverGatt(deviceId: string): Promise<GattProfile> {
    const info = await BleManager.retrieveServices(deviceId);
    const characteristics: CharacteristicInfo[] = (
      info.characteristics ?? []
    ).map(c => ({
      serviceUUID: c.service,
      characteristicUUID: c.characteristic,
      properties: extractProperties(c.properties),
    }));
    return {
      deviceId,
      characteristics,
    };
  }

  async startNotifications(
    deviceId: string,
    serviceUUID: string,
    characteristicUUID: string,
    onBytes: (bytes: number[]) => void,
  ): Promise<void> {
    this.ensureValueListener();
    const key = this.makeHandlerKey(deviceId, serviceUUID, characteristicUUID);
    this.notifyHandlers.set(key, onBytes);
    try {
      await BleManager.startNotification(
        deviceId,
        serviceUUID,
        characteristicUUID,
      );
    } catch (err) {
      this.notifyHandlers.delete(key);
      throw err;
    }
  }

  async stopNotifications(
    deviceId: string,
    serviceUUID: string,
    characteristicUUID: string,
  ): Promise<void> {
    const key = this.makeHandlerKey(deviceId, serviceUUID, characteristicUUID);
    this.notifyHandlers.delete(key);
    await BleManager.stopNotification(
      deviceId,
      serviceUUID,
      characteristicUUID,
    );
  }

  async writeBytes(
    deviceId: string,
    serviceUUID: string,
    characteristicUUID: string,
    bytes: number[],
    withoutResponse: boolean,
  ): Promise<void> {
    if (withoutResponse) {
      await BleManager.writeWithoutResponse(
        deviceId,
        serviceUUID,
        characteristicUUID,
        bytes,
        20,
        10,
      );
    } else {
      await BleManager.write(
        deviceId,
        serviceUUID,
        characteristicUUID,
        bytes,
        20,
      );
    }
  }

  onDisconnect(
    handler: (deviceId: string, info?: DisconnectInfo) => void,
  ): () => void {
    const sub = BleManager.onDisconnectPeripheral(event => {
      const {peripheral, domain, code, description} = event as {
        peripheral: string;
        domain?: string;
        code?: number;
        description?: string;
      };
      for (const key of this.notifyHandlers.keys()) {
        if (key.startsWith(`${peripheral}|`)) {
          this.notifyHandlers.delete(key);
        }
      }
      const info: DisconnectInfo | undefined =
        domain !== undefined || code !== undefined || description !== undefined
          ? {domain, code, description}
          : undefined;
      handler(peripheral, info);
    });
    return () => sub.remove();
  }

  dispose(): void {
    this.clearScanSubscriptions();
    this.valueUpdateSub?.remove();
    this.valueUpdateSub = null;
    this.notifyHandlers.clear();
    this.started = false;
  }

  private ensureValueListener(): void {
    if (this.valueUpdateSub) {
      return;
    }
    this.valueUpdateSub = BleManager.onDidUpdateValueForCharacteristic(
      event => {
        for (const [key, handler] of this.notifyHandlers.entries()) {
          const [devId, svc, ch] = key.split('|');
          if (
            devId === event.peripheral &&
            uuidsEqual(svc, event.service) &&
            uuidsEqual(ch, event.characteristic)
          ) {
            handler(event.value);
          }
        }
      },
    );
  }

  private makeHandlerKey(
    deviceId: string,
    serviceUUID: string,
    characteristicUUID: string,
  ): string {
    return `${deviceId}|${serviceUUID}|${characteristicUUID}`;
  }

  private clearScanSubscriptions(): void {
    this.activeScanSub?.remove();
    this.activeScanSub = null;
    this.activeStopScanSub?.remove();
    this.activeStopScanSub = null;
  }
}
