import {
  decodePidNumber,
  formatMultiPidHex,
  parseMode01Pid,
  parseMultiPidMode01Response,
  parseSupportedPids01To20,
  parseSupportedPidsBlock,
} from '../src/obd/pids';

describe('pids', () => {
  test('decodes 0100 supported PID bitmap', () => {
    // 0xBE 0x3F 0xA8 0x13: includes 0x0B (MAP), 0x0C (RPM), 0x0D (Speed), 0x11 (Throttle)
    const pids = parseSupportedPids01To20('41 00 BE 3F A8 13');
    expect(pids).not.toBeNull();
    expect(pids).toContain(0x0b);
    expect(pids).toContain(0x0c);
    expect(pids).toContain(0x0d);
    expect(pids).toContain(0x11);
    expect(pids).toContain(0x01);
    expect(pids).not.toContain(0x02);
  });

  test('decodes CB350RS 0100 bitmap including 0x20 continuation flag', () => {
    // From real Honda CB350RS screenshot: 01,02,03,04,06,0B,0C,0D,0E,0F,11,1C,20
    const pids = parseSupportedPidsBlock('4100F43E8011', 0x00);
    expect(pids).toEqual([
      0x01, 0x02, 0x03, 0x04, 0x06, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x11, 0x1c,
      0x20,
    ]);
  });

  test('decodes 0120 continuation block with offset 0x20', () => {
    // 0x80 0x00 0x00 0x01 => PID 0x21 (Distance w/ MIL) and 0x40 (next bitmap)
    const pids = parseSupportedPidsBlock('412080000001', 0x20);
    expect(pids).toEqual([0x21, 0x40]);
  });

  test('decodes RPM in both spaced and compact responses', () => {
    const r1 = parseMode01Pid('rpm', '41 0C 1A F8', 1000);
    expect(r1?.value).toBe(1726);
    expect(r1?.unit).toBe('rpm');
    expect(r1?.rawHex).toBe('1A F8');

    const r2 = parseMode01Pid('rpm', 'SEARCHING...410C2734', 2000);
    expect(r2?.value).toBe(2509);
  });

  test('decodes Speed, MAP, and Throttle', () => {
    expect(parseMode01Pid('speed', '410D3C')?.value).toBe(60);
    expect(parseMode01Pid('map', '41 0B 65')?.value).toBe(101);
    expect(parseMode01Pid('throttle', '41 11 FF')?.value).toBe(100);
    expect(parseMode01Pid('throttle', '41 11 00')?.value).toBe(0);
    expect(parseMode01Pid('throttle', '41 11 80')?.value).toBeCloseTo(50.2, 1);
  });

  test('decodes extended catalog PIDs and falls back to raw hex for unknown PIDs', () => {
    const load = decodePidNumber(0x04, '410480');
    expect(load?.known).toBe(true);
    expect(load?.numericValue).toBeCloseTo(50.2, 1);
    expect(load?.formatted).toBe('50.2 %');

    const iat = decodePidNumber(0x0f, '410F48'); // 0x48 = 72 -> 72 - 40 = 32 °C
    expect(iat?.numericValue).toBe(32);

    const timing = decodePidNumber(0x0e, '410E90'); // 144 / 2 - 64 = 8°
    expect(timing?.numericValue).toBe(8);

    const stft = decodePidNumber(0x06, '410680'); // neutral 0%
    expect(stft?.numericValue).toBe(0);

    const rawUnknown = decodePidNumber(0x1e, '411EAB');
    expect(rawUnknown?.known).toBe(false);
    expect(rawUnknown?.formatted).toBe('AB');
  });

  test('rejects malformed or mismatched PID responses', () => {
    expect(parseMode01Pid('rpm', '41 0D 3C')).toBeNull();
    expect(parseMode01Pid('rpm', '41 0C 1A')).toBeNull();
    expect(parseMode01Pid('rpm', 'NO DATA')).toBeNull();
    expect(parseSupportedPids01To20('41 00 ZZ 00 00 00')).toBeNull();
  });

  test('parses real CB350RS single-frame and ISO-TP multi-frame multi-PID responses', () => {
    expect(formatMultiPidHex([0x0c, 0x0d, 0x0b, 0x06])).toBe('010C0D0B06');

    // Exact screenshot reply to 010C0B: single CAN frame
    const two = parseMultiPidMode01Response(
      [0x0c, 0x0b],
      '41 0C 00 00 0B 64',
    );
    expect(two?.map(d => [d.pidNumber, d.numericValue])).toEqual([
      [0x0c, 0],
      [0x0b, 100],
    ]);

    // Exact screenshot reply to 010C0D0B: ISO-TP 2-frame
    const three = parseMultiPidMode01Response(
      [0x0c, 0x0d, 0x0b],
      '008\r\n0: 41 0C 00 00 0D 00 \r\n1: 0B 64',
    );
    expect(three?.map(d => [d.pidNumber, d.numericValue])).toEqual([
      [0x0c, 0],
      [0x0d, 0],
      [0x0b, 100],
    ]);

    // Exact screenshot reply to 010C0D0B06: ISO-TP 2-frame with trailing 00 pad
    const four = parseMultiPidMode01Response(
      [0x0c, 0x0d, 0x0b, 0x06],
      '00B\r\n0: 41 0C 00 00 0D 00 \r\n1: 0B 64 06 80 00',
    );
    expect(four?.map(d => [d.pidNumber, d.numericValue])).toEqual([
      [0x0c, 0],
      [0x0d, 0],
      [0x0b, 100],
      [0x06, 0],
    ]);

    // Compact no-space ISO-TP variant
    const compact = parseMultiPidMode01Response(
      [0x0c, 0x0d, 0x0b, 0x06],
      '00B\r0:410C14A00D28\r1:0B55068000',
    );
    expect(compact?.map(d => [d.pidNumber, d.numericValue])).toEqual([
      [0x0c, 1320],
      [0x0d, 40],
      [0x0b, 85],
      [0x06, 0],
    ]);

    // Mismatched PID order rejected cleanly (triggers fallback)
    expect(
      parseMultiPidMode01Response([0x0c, 0x0b], '41 0C 00 00 0D 00'),
    ).toBeNull();
  });
});
