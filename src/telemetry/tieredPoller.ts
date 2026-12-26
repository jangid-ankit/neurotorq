/**
 * Honda CB350RS smart default polling schedule (multi-PID CAN batched!):
 * - Fast (1 request `010C0D0B0611`): RPM, Speed, MAP, STFT B1, Throttle
 * - Slow (batched when due): Fuel Sys 10s, Oil 20s, IAT 20s
 * - Load (0104) & other PIDs start OFF and can be toggled live anytime.
 */
export const ONCE_ON_CONNECT_PIDS = [0x01, 0x21, 0x1c] as const;
export const FAST_TIER_PIDS = [0x0c, 0x0d, 0x0b, 0x06, 0x11] as const;
export const SLOW_TIER_PIDS = [0x03, 0x5c, 0x0f] as const;

export const DEFAULT_SLOW_INTERVAL_MS = 5000;
export const DEFAULT_INTER_CMD_DELAY_MS = 0;
export const MAX_PIDS_PER_BATCH = 6;

export const SLOW_PID_INTERVAL_MS: Record<number, number> = {
  0x06: 5000, // STFT B1
  0x03: 10000, // Fuel System Status
  0x5c: 20000, // Engine Oil Temp
  0x0f: 20000, // Intake Air Temp
};

export type PidPollMode = 'off' | 'fast' | 'slow';

export interface HealthCheckSnapshot {
  milOn: boolean | null;
  dtcCount: number | null;
  milDistanceKm: number | null;
  obdStandard: string | null;
  checkedAtMs: number;
}

export function getSlowIntervalMs(pidNumber: number): number {
  return SLOW_PID_INTERVAL_MS[pidNumber] ?? DEFAULT_SLOW_INTERVAL_MS;
}

export function createDefaultPidModes(
  supportedPids: number[],
): Record<number, PidPollMode> {
  const fastSet = new Set<number>(FAST_TIER_PIDS);
  const slowSet = new Set<number>(SLOW_TIER_PIDS);
  const modes: Record<number, PidPollMode> = {};
  for (const pid of supportedPids) {
    if (fastSet.has(pid)) {
      modes[pid] = 'fast';
    } else if (slowSet.has(pid)) {
      modes[pid] = 'slow';
    } else {
      modes[pid] = 'off';
    }
  }
  return modes;
}

export function estimateSweepHz(
  fastCount: number,
  avgCmdMs: number | null,
  delayMs: number = 0,
): number {
  if (fastCount <= 0) {
    return 0;
  }
  const requestCount = Math.ceil(fastCount / MAX_PIDS_PER_BATCH);
  const perCmdMs = (avgCmdMs ?? 280) + delayMs;
  if (perCmdMs <= 0) {
    return 0;
  }
  return Math.round((1000 / (requestCount * perCmdMs)) * 10) / 10;
}

/**
 * Extracts MIL flag and DTC count from the first byte of a `0101` response hex string.
 */
export function parseMonitorStatusHex(
  rawHex: string,
): { milOn: boolean; dtcCount: number } | null {
  const firstToken = rawHex.trim().split(/\s+/)[0];
  if (!firstToken || !/^[0-9A-Fa-f]{2}$/.test(firstToken)) {
    return null;
  }
  const byte0 = parseInt(firstToken, 16);
  return {
    milOn: (byte0 & 0x80) !== 0,
    dtcCount: byte0 & 0x7f,
  };
}

/**
 * Picks at most one due slow-tier PID so slow reads are interleaved evenly
 * across fast sweeps instead of stalling the bus with back-to-back reads.
 */
export function pickNextSlowPid(
  availableSlowPids: number[],
  lastPolledAtMs: Record<number, number>,
  nowMs: number,
  intervalOverrideMs?: number,
): number | null {
  if (availableSlowPids.length === 0) {
    return null;
  }

  let bestPid: number | null = null;
  let bestOverdue = -1;

  for (const pid of availableSlowPids) {
    const interval = intervalOverrideMs ?? getSlowIntervalMs(pid);
    const last = lastPolledAtMs[pid] ?? 0;
    const overdue = nowMs - last - interval;
    if (overdue >= 0 && overdue > bestOverdue) {
      bestOverdue = overdue;
      bestPid = pid;
    }
  }

  return bestPid;
}

export function filterSupported(
  desired: readonly number[],
  supportedPids: number[],
): number[] {
  const supportedSet = new Set(supportedPids);
  return desired.filter(pid => supportedSet.has(pid));
}
