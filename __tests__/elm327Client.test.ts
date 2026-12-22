import { selectObdUartEndpoints } from '../src/bluetooth/gattDiscovery';
import { Elm327Client } from '../src/obd/elm327Client';
import { MockBluetoothTransport } from '../src/obd/mockTransport';

async function createClient(
  responder: ConstructorParameters<typeof MockBluetoothTransport>[0],
) {
  const transport = new MockBluetoothTransport(responder, 5);
  const gatt = await transport.discoverGatt('MOCK-ELM327');
  const endpoints = selectObdUartEndpoints(gatt)!;
  const client = new Elm327Client(transport, {
    deviceId: 'MOCK-ELM327',
    endpoints,
    defaultTimeoutMs: 150,
    interCommandDelayMs: 0,
  });
  await client.attach();
  return { client, transport };
}

describe('Elm327Client', () => {
  test('chains 0100 -> 0120 discovery and skips bitmap marker PIDs', async () => {
    const { client, transport } = await createClient(cmd => {
      switch (cmd) {
        case 'ATZ':
          return 'ELM327 v2.1\r\r>';
        case 'ATE0':
          return 'ATE0\rOK\r>';
        case 'ATL0':
          return 'OK\r>';
        case 'ATS0':
          return '?\r>';
        case 'ATH0':
          return 'OK\r>';
        case 'ATSP0':
          return 'OK\r>';
        case 'ATAT2':
          return 'OK\r>';
        case '0100':
          // Includes 0x0B, 0x0C, 0x0D, 0x11 and 0x20 continuation bit
          return 'SEARCHING...\r4100F43E8011\r>';
        case '0120':
          // Advertises 0x21 and 0x2F (Fuel Level), no 0x40 continuation bit
          return '412080020000\r>';
        case 'ATDP':
          return 'AUTO,ISO 15765-4 (CAN 29/500)\r>';
        default:
          return '?\r>';
      }
    });

    const report = await client.initialize();
    expect(report.ecuConnected).toBe(true);
    expect(report.adapterVersion).toBe('ELM327 v2.1');
    expect(report.protocol).toBe('AUTO,ISO 15765-4 (CAN 29/500)');
    expect(report.supportedPids).toContain(0x0c);
    expect(report.supportedPids).toContain(0x21);
    expect(report.supportedPids).toContain(0x2f);
    expect(report.supportedPids).not.toContain(0x20);
    expect(Object.keys(report.supportedPidBlocks)).toEqual(['0100', '0120']);
    expect(transport.writtenCommands).toEqual([
      'ATZ',
      'ATE0',
      'ATL0',
      'ATS0',
      'ATH0',
      'ATSP0',
      'ATAT2',
      '0100',
      '0120',
      'ATDP',
    ]);
    await client.detach();
  });

  test('serializes concurrent commands and supports queryPidNumber', async () => {
    const { client, transport } = await createClient(cmd => {
      if (cmd === '010C') {
        return '410C14A0\r>';
      }
      if (cmd === '010D') {
        return '410D28\r>';
      }
      if (cmd === '010F') {
        return '410F48\r>';
      }
      return 'OK\r>';
    });

    const [r1, r2, r3] = await Promise.all([
      client.queryPid('rpm'),
      client.queryPid('speed'),
      client.queryPidNumber(0x0f),
    ]);

    expect(transport.writtenCommands).toEqual(['010C', '010D', '010F']);
    expect(r1.reading?.value).toBe(1320);
    expect(r2.reading?.value).toBe(40);
    expect(r3.decoded?.numericValue).toBe(32);
    await client.detach();
  });

  test('handles NO DATA, timeout, and mid-flight disconnect cleanly', async () => {
    const { client, transport } = await createClient(cmd => {
      if (cmd === '010C') {
        return 'NO DATA\r>';
      }
      return null;
    });

    const noData = await client.queryPid('rpm');
    expect(noData.reading).toBeNull();
    expect(noData.rawResult.error).toBe('NO_DATA');

    const timedOut = await client.sendRaw('010B', 60);
    expect(timedOut.error).toBe('TIMEOUT');

    const pending = client.sendRaw('0111', 500);
    setTimeout(() => transport.triggerDisconnect('MOCK-ELM327'), 15);
    const aborted = await pending;
    expect(aborted.error).toBe('DISCONNECTED');

    await client.detach();
  });
});
