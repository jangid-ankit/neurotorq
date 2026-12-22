import {
  cleanElmResponse,
  ElmFrameBuffer,
  encodeCommandBytes,
} from '../src/obd/framing';

describe('framing', () => {
  test('encodes uppercase ASCII command with CR terminator', () => {
    expect(encodeCommandBytes('  010c \n')).toEqual([0x30, 0x31, 0x30, 0x43, 0x0d]);
  });

  test('buffers fragmented BLE chunks until > prompt arrives', () => {
    const buf = new ElmFrameBuffer();
    expect(buf.pushText('41 0C ')).toEqual([]);
    expect(buf.pushText('1A F8\r')).toEqual([]);
    expect(buf.pushText('\r>')).toEqual(['41 0C 1A F8\r\r']);
    expect(buf.peek()).toBe('');
  });

  test('returns multiple frames when two prompts arrive in one chunk', () => {
    const buf = new ElmFrameBuffer();
    expect(buf.pushText('OK>410C0FA0>')).toEqual(['OK', '410C0FA0']);
  });

  test('strips echoed command and SEARCHING noise lines', () => {
    const res = cleanElmResponse('010C\rSEARCHING...\r41 0C 1A F8\r', '010C');
    expect(res.error).toBeNull();
    expect(res.cleaned).toBe('41 0C 1A F8');
  });

  test('classifies standard ELM327 error responses', () => {
    expect(cleanElmResponse('NO DATA\r', '010C').error).toBe('NO_DATA');
    expect(cleanElmResponse('UNABLE TO CONNECT\r', '0100').error).toBe(
      'UNABLE_TO_CONNECT',
    );
    expect(cleanElmResponse('?\r', 'ATS0').error).toBe('UNKNOWN_COMMAND');
    expect(cleanElmResponse('CAN ERROR\r', '0100').error).toBe('CAN_ERROR');
    expect(cleanElmResponse('BUFFER FULL\r', '010C').error).toBe('BUFFER_FULL');
    expect(cleanElmResponse('ELM327 v2.1\r', 'ATZ').error).toBeNull();
  });
});
