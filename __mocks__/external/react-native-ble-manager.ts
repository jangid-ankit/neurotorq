const noopSub = () => ({remove: jest.fn()});

const BleManager = {
  start: jest.fn().mockResolvedValue(undefined),
  checkState: jest.fn().mockResolvedValue('on'),
  scan: jest.fn().mockResolvedValue(undefined),
  stopScan: jest.fn().mockResolvedValue(undefined),
  connect: jest.fn().mockResolvedValue(undefined),
  disconnect: jest.fn().mockResolvedValue(undefined),
  retrieveServices: jest.fn().mockResolvedValue({
    services: [],
    characteristics: [],
  }),
  startNotification: jest.fn().mockResolvedValue(undefined),
  stopNotification: jest.fn().mockResolvedValue(undefined),
  write: jest.fn().mockResolvedValue(undefined),
  writeWithoutResponse: jest.fn().mockResolvedValue(undefined),
  onDidUpdateState: jest.fn(noopSub),
  onDiscoverPeripheral: jest.fn(noopSub),
  onStopScan: jest.fn(noopSub),
  onDidUpdateValueForCharacteristic: jest.fn(noopSub),
  onDisconnectPeripheral: jest.fn(noopSub),
};

export default BleManager;
