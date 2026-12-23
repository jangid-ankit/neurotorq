import type {RidingState} from './fuelEstimator';

export interface TelemetrySample {
  timestampMs: number;
  rpm: number | null;
  speedKmh: number | null;
  mapKpa: number | null;
  throttlePct: number | null;
  stftB1Pct: number | null;
  iatC: number | null;
  oilTempC: number | null;
  fuelRateLh: number | null;
  kmpl: number | null;
  ridingState: RidingState;
}

export interface WindowStats {
  windowSeconds: number;
  sampleCount: number;
  avgRpm: number | null;
  maxRpm: number | null;
  avgSpeedKmh: number | null;
  maxSpeedKmh: number | null;
  avgMapKpa: number | null;
  avgFuelLh: number | null;
  avgKmpl: number | null;
  avgStftPct: number | null;
  maxOilTempC: number | null;
  latestOilTempC: number | null;
  latestIatC: number | null;
  stateBreakdownPct: Record<RidingState, number>;
}

export interface LiveContextSnapshot {
  connected: boolean;
  riding: boolean;
  fuelModel: 'speed-density' | 'ols';
  latest: TelemetrySample | null;
  remainingFuelL: number;
  tankCapacityL: number;
  estRangeKm: number | null;
  rideDistanceKm: number;
  rideFuelUsedL: number;
  rideDurationSec: number;
  rideAvgKmpl: number | null;
  rideAvgRpm?: number | null;
  milOn: boolean | null;
  dtcCount: number | null;
  milDistanceKm: number | null;
  sweepHz: number;
}

const DEFAULT_CAPACITY = 1500; // 5 min @ 5 Hz

/**
 * Fixed-capacity ring buffer for live 5 Hz telemetry samples.
 * Zero disk I/O and O(1) push; window stats are computed only when queried.
 */
export class TelemetryRingBuffer {
  private readonly buffer: Array<TelemetrySample | undefined>;
  private head = 0;
  private count = 0;

  constructor(private readonly capacity: number = DEFAULT_CAPACITY) {
    this.buffer = new Array(capacity);
  }

  push(sample: TelemetrySample): void {
    this.buffer[this.head] = sample;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    }
  }

  clear(): void {
    this.buffer.fill(undefined);
    this.head = 0;
    this.count = 0;
  }

  get size(): number {
    return this.count;
  }

  getLatest(): TelemetrySample | null {
    if (this.count === 0) {
      return null;
    }
    const idx = (this.head - 1 + this.capacity) % this.capacity;
    return this.buffer[idx] ?? null;
  }

  getSamplesSince(sinceMs: number): TelemetrySample[] {
    const out: TelemetrySample[] = [];
    for (let i = 0; i < this.count; i++) {
      const idx = (this.head - this.count + i + this.capacity) % this.capacity;
      const item = this.buffer[idx];
      if (item && item.timestampMs >= sinceMs) {
        out.push(item);
      }
    }
    return out;
  }

  computeWindowStats(windowSeconds: number, nowMs = Date.now()): WindowStats {
    const samples = this.getSamplesSince(nowMs - windowSeconds * 1000);
    const states: Record<RidingState, number> = {
      acceleration: 0,
      constant: 0,
      deceleration: 0,
      stopped: 0,
    };

    if (samples.length === 0) {
      return {
        windowSeconds,
        sampleCount: 0,
        avgRpm: null,
        maxRpm: null,
        avgSpeedKmh: null,
        maxSpeedKmh: null,
        avgMapKpa: null,
        avgFuelLh: null,
        avgKmpl: null,
        avgStftPct: null,
        maxOilTempC: null,
        latestOilTempC: null,
        latestIatC: null,
        stateBreakdownPct: states,
      };
    }

    let rpmSum = 0, rpmN = 0, maxRpm = -Infinity;
    let spdSum = 0, spdN = 0, maxSpd = -Infinity;
    let mapSum = 0, mapN = 0;
    let fuelSum = 0, fuelN = 0;
    let kmplSum = 0, kmplN = 0;
    let stftSum = 0, stftN = 0;
    let maxOil = -Infinity, latestOil: number | null = null, latestIat: number | null = null;

    for (const s of samples) {
      states[s.ridingState] += 1;
      if (s.rpm !== null) {
        rpmSum += s.rpm;
        rpmN += 1;
        if (s.rpm > maxRpm) {
          maxRpm = s.rpm;
        }
      }
      if (s.speedKmh !== null) {
        spdSum += s.speedKmh;
        spdN += 1;
        if (s.speedKmh > maxSpd) {
          maxSpd = s.speedKmh;
        }
      }
      if (s.mapKpa !== null) {
        mapSum += s.mapKpa;
        mapN += 1;
      }
      if (s.fuelRateLh !== null) {
        fuelSum += s.fuelRateLh;
        fuelN += 1;
      }
      if (s.kmpl !== null && s.kmpl > 0) {
        kmplSum += s.kmpl;
        kmplN += 1;
      }
      if (s.stftB1Pct !== null) {
        stftSum += s.stftB1Pct;
        stftN += 1;
      }
      if (s.oilTempC !== null) {
        latestOil = s.oilTempC;
        if (s.oilTempC > maxOil) {
          maxOil = s.oilTempC;
        }
      }
      if (s.iatC !== null) {
        latestIat = s.iatC;
      }
    }

    const total = samples.length;
    return {
      windowSeconds,
      sampleCount: total,
      avgRpm: rpmN ? Math.round(rpmSum / rpmN) : null,
      maxRpm: rpmN ? Math.round(maxRpm) : null,
      avgSpeedKmh: spdN ? Math.round((spdSum / spdN) * 10) / 10 : null,
      maxSpeedKmh: spdN ? Math.round(maxSpd) : null,
      avgMapKpa: mapN ? Math.round((mapSum / mapN) * 10) / 10 : null,
      avgFuelLh: fuelN ? Math.round((fuelSum / fuelN) * 100) / 100 : null,
      avgKmpl: kmplN ? Math.round((kmplSum / kmplN) * 10) / 10 : null,
      avgStftPct: stftN ? Math.round((stftSum / stftN) * 10) / 10 : null,
      maxOilTempC: maxOil > -Infinity ? maxOil : null,
      latestOilTempC: latestOil,
      latestIatC: latestIat,
      stateBreakdownPct: {
        acceleration: Math.round((states.acceleration / total) * 100),
        constant: Math.round((states.constant / total) * 100),
        deceleration: Math.round((states.deceleration / total) * 100),
        stopped: Math.round((states.stopped / total) * 100),
      },
    };
  }
}

/**
 * Formats a compact, unambiguous live telemetry block appended ephemerally to
 * the latest bike-related user turn (Option B) so system prompts and prior
 * conversation turns stay 100% KV-cacheable.
 */
export function formatLiveSnapshotForPrompt(snap: LiveContextSnapshot): string {
  if (!snap.connected) {
    const rangeStr = snap.estRangeKm !== null ? `${snap.estRangeKm}km` : 'n/a';
    return `[LIVE BIKE STATUS: BLE=disconnected | FuelRemaining=${snap.remainingFuelL.toFixed(1)}L (tankCapacity=${snap.tankCapacityL.toFixed(0)}L, estRange=${rangeStr}) | FuelModel=${snap.fuelModel}]`;
  }
  const l = snap.latest;
  const parts: string[] = [
    `BLE=connected(${snap.sweepHz.toFixed(1)}Hz)`,
    `Recording=${snap.riding ? 'yes' : 'no'}`,
    `FuelModel=${snap.fuelModel}`,
  ];
  if (l) {
    if (l.rpm !== null) parts.push(`RPM=${Math.round(l.rpm)}`);
    if (l.speedKmh !== null) parts.push(`Speed=${Math.round(l.speedKmh)}km/h`);
    if (l.mapKpa !== null) parts.push(`ManifoldPressure(MAP)=${Math.round(l.mapKpa)}kPa`);
    if (l.throttlePct !== null) parts.push(`Throttle=${l.throttlePct.toFixed(1)}%`);
    if (l.oilTempC !== null) parts.push(`OilTemp=${l.oilTempC}C`);
    if (l.iatC !== null) parts.push(`IntakeAirTemp=${l.iatC}C`);
    if (l.stftB1Pct !== null) {
      parts.push(`FuelTrim(STFT)=${l.stftB1Pct >= 0 ? '+' : ''}${l.stftB1Pct}%`);
    }
    if (l.fuelRateLh !== null) parts.push(`FuelRate=${l.fuelRateLh.toFixed(2)}L/h`);
    if (l.kmpl !== null) parts.push(`InstantFuelEcon=${l.kmpl.toFixed(1)}km/L`);
    parts.push(`RidingState=${l.ridingState}`);
  }
  parts.push(
    `FuelRemaining=${snap.remainingFuelL.toFixed(1)}L(tankCapacity=${snap.tankCapacityL.toFixed(0)}L)`,
  );
  if (snap.estRangeKm !== null) parts.push(`EstRange=${snap.estRangeKm}km`);
  if (snap.riding) {
    const min = Math.round(snap.rideDurationSec / 60);
    const avgRpmPart =
      snap.rideAvgRpm !== null && snap.rideAvgRpm !== undefined
        ? `, avgRPM=${Math.round(snap.rideAvgRpm)}`
        : '';
    parts.push(
      `RideSoFar=${snap.rideDistanceKm.toFixed(2)}km, ${min}min, avgFuelEcon=${snap.rideAvgKmpl?.toFixed(1) ?? '--'}km/L${avgRpmPart}`,
    );
  }
  if (snap.milOn !== null) {
    parts.push(
      `CheckEngineLight(MIL)=${snap.milOn ? 'ON' : 'OFF'}, DTCs=${snap.dtcCount ?? 0}`,
    );
  }
  return `[LIVE BIKE STATUS: ${parts.join(' | ')}]`;
}
