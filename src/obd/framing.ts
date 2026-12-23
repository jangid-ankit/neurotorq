import { ElmErrorCode } from './types';

export function encodeCommandBytes(command: string): number[] {
  const normalized = command.trim().toUpperCase().replace(/\r+|\n+/g, '');
  const full = `${normalized}\r`;
  const bytes: number[] = [];
  for (let i = 0; i < full.length; i++) {
    const code = full.charCodeAt(i);
    // Keep strictly ASCII printable + CR
    if (code <= 0x7f) {
      bytes.push(code);
    }
  }
  return bytes;
}

export function decodeAsciiBytes(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x00) {
      continue;
    }
    out += String.fromCharCode(b & 0x7f);
  }
  return out;
}

/**
 * Buffers fragmented BLE notification chunks until ELM327's '>' prompt arrives.
 */
export class ElmFrameBuffer {
  private buffer = '';

  pushBytes(bytes: number[]): string[] {
    return this.pushText(decodeAsciiBytes(bytes));
  }

  pushText(chunk: string): string[] {
    this.buffer += chunk;
    const frames: string[] = [];

    let promptIndex = this.buffer.indexOf('>');
    while (promptIndex !== -1) {
      const frame = this.buffer.slice(0, promptIndex);
      frames.push(frame);
      this.buffer = this.buffer.slice(promptIndex + 1);
      promptIndex = this.buffer.indexOf('>');
    }

    return frames;
  }

  peek(): string {
    return this.buffer;
  }

  clear(): void {
    this.buffer = '';
  }
}

const NOISE_LINE_PATTERNS = [
  /^SEARCHING\.{0,3}$/i,
  /^BUS INIT:\s*\.{0,3}\s*OK$/i,
  /^BUS INIT:\s*\.{0,3}$/i,
  /^OK$/i,
];

export function stripEchoAndSplitLines(raw: string, command: string): string[] {
  const cmdUpper = command.trim().toUpperCase().replace(/\s+/g, '');
  const split = raw
    .replace(/\r/g, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.length > 0);

  return split.filter((line, idx) => {
    // Strip echoed command line if adapter echo is still enabled
    const compact = line.toUpperCase().replace(/\s+/g, '');
    if (idx === 0 && compact === cmdUpper) {
      return false;
    }
    return true;
  });
}

export function cleanElmResponse(
  raw: string,
  command: string,
): { cleaned: string; lines: string[]; error: ElmErrorCode | null } {
  const lines = stripEchoAndSplitLines(raw, command);
  const error = classifyElmError(lines);

  const dataLines = lines.filter(
    line => !NOISE_LINE_PATTERNS.some(pattern => pattern.test(line)),
  );

  return {
    cleaned: dataLines.join(' ').trim(),
    lines,
    error,
  };
}

export function classifyElmError(lines: string[]): ElmErrorCode | null {
  const joined = lines.join(' ').toUpperCase();

  if (joined.includes('UNABLE TO CONNECT')) {
    return 'UNABLE_TO_CONNECT';
  }
  if (joined.includes('NO DATA')) {
    return 'NO_DATA';
  }
  if (joined.includes('CAN ERROR')) {
    return 'CAN_ERROR';
  }
  if (joined.includes('BUS ERROR') || joined.includes('BUS BUSY')) {
    return 'BUS_ERROR';
  }
  if (joined.includes('BUFFER FULL')) {
    return 'BUFFER_FULL';
  }
  if (joined.includes('STOPPED')) {
    return 'STOPPED';
  }
  if (lines.some(l => l.trim() === '?')) {
    return 'UNKNOWN_COMMAND';
  }
  if (/\bERROR\b/.test(joined) && !joined.includes('ELM')) {
    return 'ADAPTER_ERROR';
  }
  return null;
}
