/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';

jest.mock('react-native-ble-manager', () => ({
  __esModule: true,
  default: {
    start: jest.fn(() => Promise.resolve()),
    checkState: jest.fn(() => Promise.resolve('on')),
    onDidUpdateState: jest.fn(() => ({ remove: jest.fn() })),
    onDiscoverPeripheral: jest.fn(() => ({ remove: jest.fn() })),
    onStopScan: jest.fn(() => ({ remove: jest.fn() })),
    onDisconnectPeripheral: jest.fn(() => ({ remove: jest.fn() })),
    onDidUpdateValueForCharacteristic: jest.fn(() => ({ remove: jest.fn() })),
    scan: jest.fn(() => Promise.resolve()),
    stopScan: jest.fn(() => Promise.resolve()),
    connect: jest.fn(() => Promise.resolve()),
    disconnect: jest.fn(() => Promise.resolve()),
    retrieveServices: jest.fn(() => Promise.resolve({ characteristics: [] })),
    startNotification: jest.fn(() => Promise.resolve()),
    stopNotification: jest.fn(() => Promise.resolve()),
    write: jest.fn(() => Promise.resolve()),
    writeWithoutResponse: jest.fn(() => Promise.resolve()),
  },
}));

jest.mock('@dr.pogodin/react-native-fs', () => ({
  DocumentDirectoryPath: '/mock-docs',
  exists: jest.fn(() => Promise.resolve(false)),
  mkdir: jest.fn(() => Promise.resolve()),
  readFile: jest.fn(() => Promise.resolve('')),
  writeFile: jest.fn(() => Promise.resolve()),
  appendFile: jest.fn(() => Promise.resolve()),
  unlink: jest.fn(() => Promise.resolve()),
}));

jest.mock('react-native-share', () => ({
  __esModule: true,
  default: {
    open: jest.fn(() => Promise.resolve()),
  },
}));

import App from '../App';

test('renders correctly', async () => {
  await ReactTestRenderer.act(() => {
    ReactTestRenderer.create(<App />);
  });
});
