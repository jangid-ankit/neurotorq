import {BluetoothTransport, UartEndpoints} from '../bluetooth/types';
import {cleanElmResponse, ElmFrameBuffer, encodeCommandBytes} from './framing';
import {
  decodePidNumber,
  formatMultiPidHex,
  formatPidHex,
  MODE01_PIDS,
  parseMode01Pid,
  parseMultiPidMode01Response,
  parseSupportedPidsBlock,
  SUPPORTED_BITMAP_PIDS,
} from './pids';
import {
  DecodedPidValue,
  ElmErrorCode,
  ElmInitReport,
  InitStepResult,
  PidKey,
  PidReading,
  RawCommandResult,
} from './types';

export interface ElmSessionConfig {
  deviceId: string;
  endpoints: UartEndpoints;
  defaultTimeoutMs?: number;
  interCommandDelayMs?: number;
  onRawChunk?: (text: string) => void;
}

interface PendingCommand {
  command: string;
  timeoutMs: number;
  resolve: (result: RawCommandResult) => void;
  startTime: number;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_TIMEOUT_MS = 2500;
const RESET_TIMEOUT_MS = 3500;
const ECU_PROBE_TIMEOUT_MS = 6000;
const STOP_NOTIFICATIONS_TIMEOUT_MS = 1500;
const DEFAULT_INTER_COMMAND_DELAY_MS = 60;
const BITMAP_OFFSETS = [0x00, 0x20, 0x40, 0x60];

function raceTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  });
}

const INIT_SEQUENCE: Array<{
  command: string;
  optional: boolean;
  timeoutMs: number;
}> = [
  {command: 'ATZ', optional: false, timeoutMs: RESET_TIMEOUT_MS},
  {command: 'ATE0', optional: false, timeoutMs: DEFAULT_TIMEOUT_MS},
  {command: 'ATL0', optional: false, timeoutMs: DEFAULT_TIMEOUT_MS},
  {command: 'ATS0', optional: true, timeoutMs: DEFAULT_TIMEOUT_MS},
  {command: 'ATH0', optional: true, timeoutMs: DEFAULT_TIMEOUT_MS},
  {command: 'ATSP0', optional: false, timeoutMs: DEFAULT_TIMEOUT_MS},
  {command: 'ATAT2', optional: true, timeoutMs: DEFAULT_TIMEOUT_MS},
];

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export class Elm327Client {
  private readonly transport: BluetoothTransport;
  private readonly config: ElmSessionConfig;
  private readonly frameBuffer = new ElmFrameBuffer();
  private readonly defaultTimeoutMs: number;
  private interCommandDelayMs: number;

  private activeCommand: PendingCommand | null = null;
  private queue: Promise<void> = Promise.resolve();
  private attached = false;
  private disconnected = false;
  private removeDisconnectListener: (() => void) | null = null;

  constructor(transport: BluetoothTransport, config: ElmSessionConfig) {
    this.transport = transport;
    this.config = config;
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.interCommandDelayMs =
      config.interCommandDelayMs ?? DEFAULT_INTER_COMMAND_DELAY_MS;
  }

  getInterCommandDelayMs(): number {
    return this.interCommandDelayMs;
  }

  setInterCommandDelayMs(ms: number): void {
    this.interCommandDelayMs = Math.max(0, ms);
  }

  async attach(): Promise<void> {
    if (this.attached) {
      return;
    }
    this.disconnected = false;
    this.frameBuffer.clear();

    this.removeDisconnectListener = this.transport.onDisconnect(deviceId => {
      if (deviceId === this.config.deviceId) {
        this.handleDisconnect();
      }
    });

    try {
      await this.transport.startNotifications(
        this.config.deviceId,
        this.config.endpoints.rx.serviceUUID,
        this.config.endpoints.rx.characteristicUUID,
        bytes => this.onBytesReceived(bytes),
      );
      this.attached = true;
    } catch (err) {
      this.removeDisconnectListener?.();
      this.removeDisconnectListener = null;
      this.disconnected = true;
      throw err;
    }
  }

  async detach(): Promise<void> {
    this.handleDisconnect();
    this.removeDisconnectListener?.();
    this.removeDisconnectListener = null;

    if (this.attached) {
      this.attached = false;
      try {
        await raceTimeout(
          this.transport.stopNotifications(
            this.config.deviceId,
            this.config.endpoints.rx.serviceUUID,
            this.config.endpoints.rx.characteristicUUID,
          ),
          STOP_NOTIFICATIONS_TIMEOUT_MS,
          'stopNotifications',
        );
      } catch {
        // Ignore errors or timeouts when detaching a dying/disconnected link.
      }
    }
  }

  sendRaw(
    command: string,
    timeoutMs: number = this.defaultTimeoutMs,
  ): Promise<RawCommandResult> {
    return new Promise(resolve => {
      this.queue = this.queue
        .then(() => this.executeSingle(command, timeoutMs))
        .then(resolve)
        .catch(() => {
          resolve(this.makeErrorResult(command, 'ADAPTER_ERROR', 0));
        });
    });
  }

  async initialize(): Promise<ElmInitReport> {
    const steps: InitStepResult[] = [];
    let adapterVersion: string | null = null;

    for (const step of INIT_SEQUENCE) {
      const res = await this.sendRaw(step.command, step.timeoutMs);
      const ok =
        res.error === null ||
        (step.command === 'ATZ' && res.cleaned.length > 0);

      if (step.command === 'ATZ' && res.cleaned.length > 0) {
        adapterVersion = res.cleaned;
      }

      steps.push({
        command: step.command,
        optional: step.optional,
        ok,
        raw: res.raw,
        error: res.error,
      });

      if (res.error === 'DISCONNECTED') {
        return {
          adapterVersion,
          protocol: null,
          supportedPids01To20: null,
          supportedPids: [],
          supportedPidBlocks: {},
          ecuConnected: false,
          steps,
        };
      }

      if (step.command === 'ATZ') {
        await delay(300);
      }
    }

    // Chain supported-PID bitmap discovery: 0100 -> 0120 -> 0140 -> 0160
    const supportedPidBlocks: Record<string, number[]> = {};
    const allPollable = new Set<number>();
    let supported01To20: number[] | null = null;

    for (let i = 0; i < BITMAP_OFFSETS.length; i++) {
      const offset = BITMAP_OFFSETS[i];
      if (i > 0) {
        // Only query the next block if the previous block advertised `offset` (e.g. 0x20).
        const prevBlockCmd = formatPidHex(BITMAP_OFFSETS[i - 1]);
        const prevList = supportedPidBlocks[prevBlockCmd] ?? [];
        if (!prevList.includes(offset)) {
          break;
        }
      }

      const cmd = formatPidHex(offset);
      const probe = await this.sendRaw(
        cmd,
        i === 0 ? ECU_PROBE_TIMEOUT_MS : this.defaultTimeoutMs,
      );

      if (probe.error === 'DISCONNECTED') {
        break;
      }

      const blockPids =
        probe.error === null
          ? parseSupportedPidsBlock(probe.cleaned, offset)
          : null;

      steps.push({
        command: cmd,
        optional: i > 0,
        ok: blockPids !== null,
        raw: probe.raw,
        error: probe.error ?? (blockPids === null ? 'INVALID_RESPONSE' : null),
      });

      if (!blockPids) {
        break;
      }

      supportedPidBlocks[cmd] = blockPids;
      if (offset === 0x00) {
        supported01To20 = blockPids;
      }
      for (const pid of blockPids) {
        if (!SUPPORTED_BITMAP_PIDS.has(pid)) {
          allPollable.add(pid);
        }
      }
    }

    let protocol: string | null = null;
    if (!this.disconnected) {
      const dpn = await this.sendRaw('ATDP', this.defaultTimeoutMs);
      if (dpn.error === null && dpn.cleaned.length > 0) {
        protocol = dpn.cleaned;
      }
    }

    const supportedPids = Array.from(allPollable).sort((a, b) => a - b);

    return {
      adapterVersion,
      protocol,
      supportedPids01To20: supported01To20,
      supportedPids,
      supportedPidBlocks,
      ecuConnected: supported01To20 !== null,
      steps,
    };
  }

  async queryPid(
    pidKey: PidKey,
    timeoutMs: number = this.defaultTimeoutMs,
  ): Promise<{reading: PidReading | null; rawResult: RawCommandResult}> {
    const def = MODE01_PIDS[pidKey];
    const rawResult = await this.sendRaw(def.command, timeoutMs);
    if (rawResult.error !== null) {
      return {reading: null, rawResult};
    }
    const reading = parseMode01Pid(
      pidKey,
      rawResult.cleaned,
      rawResult.timestampMs,
    );
    return {reading, rawResult};
  }

  async queryPidNumber(
    pidNumber: number,
    timeoutMs: number = this.defaultTimeoutMs,
  ): Promise<{decoded: DecodedPidValue | null; rawResult: RawCommandResult}> {
    const cmd = formatPidHex(pidNumber);
    const rawResult = await this.sendRaw(cmd, timeoutMs);
    if (rawResult.error !== null) {
      return {decoded: null, rawResult};
    }
    const decoded = decodePidNumber(pidNumber, rawResult.cleaned);
    return {decoded, rawResult};
  }

  /**
   * Queries multiple Mode 01 PIDs in a single CAN request (e.g. `010C0D0B06`),
   * handling both single-frame and ISO-TP multi-frame responses.
   */
  async queryMultiPids(
    pidNumbers: number[],
    timeoutMs: number = this.defaultTimeoutMs,
  ): Promise<{
    decodedList: DecodedPidValue[] | null;
    rawResult: RawCommandResult;
  }> {
    const cmd = formatMultiPidHex(pidNumbers);
    const rawResult = await this.sendRaw(cmd, timeoutMs);
    if (rawResult.error !== null) {
      return {decodedList: null, rawResult};
    }
    const decodedList = parseMultiPidMode01Response(
      pidNumbers,
      rawResult.lines.join('\n'),
    );
    return {decodedList, rawResult};
  }

  private async executeSingle(
    command: string,
    timeoutMs: number,
  ): Promise<RawCommandResult> {
    if (this.disconnected || !this.attached) {
      return this.makeErrorResult(command, 'DISCONNECTED', 0);
    }

    this.frameBuffer.clear();
    const startTime = Date.now();
    const bytes = encodeCommandBytes(command);

    return new Promise<RawCommandResult>(resolve => {
      const timer = setTimeout(() => {
        if (this.activeCommand && this.activeCommand.command === command) {
          const partial = this.frameBuffer.peek();
          this.frameBuffer.clear();
          this.activeCommand = null;
          const elapsedMs = Date.now() - startTime;
          const {cleaned, lines} = cleanElmResponse(partial, command);
          resolve({
            command,
            raw: partial,
            cleaned,
            lines,
            error: 'TIMEOUT',
            elapsedMs,
            timestampMs: Date.now(),
          });
        }
      }, timeoutMs);

      this.activeCommand = {
        command,
        timeoutMs,
        startTime,
        timer,
        resolve: result => {
          if (this.interCommandDelayMs > 0) {
            delay(this.interCommandDelayMs).then(() => resolve(result));
          } else {
            resolve(result);
          }
        },
      };

      this.transport
        .writeBytes(
          this.config.deviceId,
          this.config.endpoints.tx.serviceUUID,
          this.config.endpoints.tx.characteristicUUID,
          bytes,
          this.config.endpoints.writeWithoutResponse,
        )
        .catch(() => {
          if (
            this.activeCommand &&
            this.activeCommand.startTime === startTime
          ) {
            clearTimeout(this.activeCommand.timer);
            const active = this.activeCommand;
            this.activeCommand = null;
            active.resolve(
              this.makeErrorResult(
                command,
                this.disconnected ? 'DISCONNECTED' : 'ADAPTER_ERROR',
                Date.now() - startTime,
              ),
            );
          }
        });
    });
  }

  private onBytesReceived(bytes: number[]): void {
    const chunkText = bytes
      .filter(b => b !== 0)
      .map(b => String.fromCharCode(b & 0x7f))
      .join('');
    if (chunkText.length > 0) {
      this.config.onRawChunk?.(chunkText);
    }

    const frames = this.frameBuffer.pushBytes(bytes);
    if (frames.length === 0 || !this.activeCommand) {
      return;
    }

    const frame = frames[0];
    const active = this.activeCommand;
    this.activeCommand = null;
    clearTimeout(active.timer);

    const {cleaned, lines, error} = cleanElmResponse(frame, active.command);
    active.resolve({
      command: active.command,
      raw: frame,
      cleaned,
      lines,
      error,
      elapsedMs: Date.now() - active.startTime,
      timestampMs: Date.now(),
    });
  }

  private handleDisconnect(): void {
    this.disconnected = true;
    this.frameBuffer.clear();
    if (this.activeCommand) {
      clearTimeout(this.activeCommand.timer);
      const active = this.activeCommand;
      this.activeCommand = null;
      active.resolve(
        this.makeErrorResult(
          active.command,
          'DISCONNECTED',
          Date.now() - active.startTime,
        ),
      );
    }
  }

  private makeErrorResult(
    command: string,
    error: ElmErrorCode,
    elapsedMs: number,
  ): RawCommandResult {
    return {
      command,
      raw: '',
      cleaned: '',
      lines: [],
      error,
      elapsedMs,
      timestampMs: Date.now(),
    };
  }
}
