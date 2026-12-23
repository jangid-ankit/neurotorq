import type {LiveContextSnapshot, WindowStats} from './rollingAggregator';
import type {StoredRideRecord} from './rideDatabase';

export interface DeterministicAnswer {
  intent: string;
  text: string;
}

/**
 * Normalize voice transcripts and mobile keyboard punctuation (e.g. iOS curly
 * apostrophes ’ -> ') so regex intents match reliably.
 */
function normalizeQuery(query: string): string {
  return query
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[?.!,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ANALYTICAL_OR_HISTORICAL_RE =
  /\b(why|explain|compare|trend|analyze|analyse|advice|should|shall|problem|cause|wrong|weird|history|last ride|past|average|avg|over the last|last \d+)\b/;

const BIKE_QUERY_RE =
  /\b(rpm|revs?|speed|fast|slow|throttle|tps|gear|shift|oil|engine|temp|temperature|hot|cold|coolant|iat|intake|map|manifold|pressure|stft|trim|fuel|tank|range|mileage|kmpl|km\/l|economy|efficiency|fault|codes?|dtc|dtcs|mil|check engine|diagnostic|diagnostics|obd|ble|ride|riding|trip|cruise|cb350|bike|motorcycle)\b/;

/**
 * Returns true when a prompt is about the motorcycle, live sensors, fuel,
 * diagnostics, or riding — used by Option B to gate ephemeral telemetry
 * injection on the current user turn only.
 */
export function isBikeTelemetryQuery(query: string): boolean {
  const q = normalizeQuery(query);
  if (!q) {
    return false;
  }
  return BIKE_QUERY_RE.test(q);
}

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function parseCountToken(token: string | undefined): number | null {
  if (!token) {
    return null;
  }
  const lower = token.toLowerCase();
  if (WORD_NUMBERS[lower] !== undefined) {
    return WORD_NUMBERS[lower];
  }
  const num = Number(lower);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

/**
 * Extracts a rolling-window duration in seconds (5..300) when a query asks
 * about e.g. "last 3 minutes", "past 30 seconds", "over the last two mins".
 */
export function parseRequestedWindowSeconds(query: string): number | null {
  const q = normalizeQuery(query);
  const m = q.match(
    /\b(?:last|past)\s+(\d+|one|two|three|four|five)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes)\b/,
  );
  if (!m) {
    return null;
  }
  const count = parseCountToken(m[1]);
  if (count === null) {
    return null;
  }
  const isMinutes = m[2].startsWith('m');
  const rawSec = isMinutes ? count * 60 : count;
  return Math.max(5, Math.min(300, rawSec));
}

/**
 * Extracts how many recent saved rides to fetch from SQLite (1..10) when a
 * query references past/recent/last rides.
 */
export function parseRequestedPastRidesLimit(query: string): number | null {
  const q = normalizeQuery(query);
  const numbered = q.match(
    /\b(?:last|past|recent|previous)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+rides?\b/,
  );
  if (numbered) {
    const n = parseCountToken(numbered[1]);
    if (n !== null) {
      return Math.max(1, Math.min(10, n));
    }
  }
  if (/\b(last|previous)\s+ride\b/.test(q)) {
    return 1;
  }
  if (/\b(past|recent|previous|older)\s+rides\b|\bride history\b/.test(q)) {
    return 5;
  }
  return null;
}

export function formatWindowStatsForPrompt(stats: WindowStats): string {
  if (stats.sampleCount === 0) {
    return `[LAST ${stats.windowSeconds}s STATS: no samples recorded in this window]`;
  }
  const parts: string[] = [`samples=${stats.sampleCount}`];
  if (stats.avgRpm !== null) parts.push(`avgRPM=${stats.avgRpm}`);
  if (stats.maxRpm !== null) parts.push(`maxRPM=${stats.maxRpm}`);
  if (stats.avgSpeedKmh !== null) parts.push(`avgSpeed=${stats.avgSpeedKmh}km/h`);
  if (stats.avgKmpl !== null) parts.push(`avgFuelEcon=${stats.avgKmpl}km/L`);
  if (stats.avgFuelLh !== null) parts.push(`avgFuelRate=${stats.avgFuelLh}L/h`);
  if (stats.maxOilTempC !== null) parts.push(`maxOilTemp=${stats.maxOilTempC}C`);
  if (stats.avgStftPct !== null) {
    parts.push(`avgSTFT=${stats.avgStftPct >= 0 ? '+' : ''}${stats.avgStftPct}%`);
  }
  parts.push(
    `states=accel:${stats.stateBreakdownPct.acceleration}%,cruise:${stats.stateBreakdownPct.constant}%,decel:${stats.stateBreakdownPct.deceleration}%,stop:${stats.stateBreakdownPct.stopped}%`,
  );
  return `[LAST ${stats.windowSeconds}s STATS: ${parts.join(' | ')}]`;
}

export function formatRecentRidesSummary(rides: StoredRideRecord[]): string {
  if (rides.length === 0) {
    return 'No saved rides found in the local database yet.';
  }
  const lines = rides.map((r, i) => {
    const durMin =
      r.endedAtMs !== null
        ? Math.max(0, Math.round((r.endedAtMs - r.startedAtMs) / 60000))
        : null;
    const dur = durMin !== null ? `${durMin} min` : 'in progress';
    const kmpl =
      r.avgKmpl !== null ? `, ${r.avgKmpl.toFixed(1)} km/L` : '';
    const oil = r.maxOilTempC !== null ? `, max oil ${r.maxOilTempC}°C` : '';
    const dtc =
      r.milOn === null
        ? ''
        : r.milOn
          ? `, check engine ON (${r.dtcCount ?? 0} DTCs)`
          : ', no faults';
    return `Ride ${i + 1}: ${r.distanceEstKm.toFixed(2)} km in ${dur}${kmpl}${oil}${dtc}.`;
  });
  return lines.join(' ');
}

export function formatRecentRidesForPrompt(
  rides: StoredRideRecord[],
  requested: number,
): string {
  if (rides.length === 0) {
    return `[RECENT SAVED RIDES (0 of ${requested} requested): none saved in SQLite yet. Do NOT invent rides.]`;
  }
  return `[RECENT SAVED RIDES (${rides.length} of ${requested} requested; only mention these exact rides): ${formatRecentRidesSummary(rides)}]`;
}

export function isSimplePastRidesSummaryQuery(query: string): boolean {
  const q = normalizeQuery(query);
  if (/\b(why|compare|trend|analyze|analyse|advice|should|explain|better|worse)\b/.test(q)) {
    return false;
  }
  return (
    parseRequestedPastRidesLimit(q) !== null &&
    /\b(summari[sz]e|summary|list|show|what were|tell me)\b/.test(q)
  );
}

/**
 * Zero-LLM fast-path for high-frequency riding questions.
 * Runs in <1 ms with 0 GPU/Metal power draw so 350M / 1.7B only wake up when
 * conversational reasoning, diagnostics, windowed stats, or ride comparisons
 * are needed.
 */
export function tryDeterministicRideAnswer(
  query: string,
  snap: LiveContextSnapshot,
): DeterministicAnswer | null {
  const q = normalizeQuery(query);
  if (!q || q.length > 96) {
    return null;
  }

  const words = q.split(' ').length;
  const l = snap.latest;

  // Exact active-ride averages (checked before ANALYTICAL_OR_HISTORICAL_RE
  // because that regex blocks generic "average" queries).
  if (
    !parseRequestedWindowSeconds(q) &&
    /\b(avg|average)\b/.test(q) &&
    /\b(rpm|revs?)\b/.test(q) &&
    words <= 10 &&
    !/\b(why|compare|trend|explain|last ride|past)\b/.test(q)
  ) {
    return {
      intent: 'ride_avg_rpm',
      text:
        snap.rideAvgRpm !== null && snap.rideAvgRpm !== undefined
          ? `Your average RPM for this ride is ${Math.round(snap.rideAvgRpm).toLocaleString()}.`
          : 'Not enough RPM samples recorded yet for this ride to compute an average.',
    };
  }

  if (
    !parseRequestedWindowSeconds(q) &&
    /\b(avg|average)\b/.test(q) &&
    /\b(mileage|kmpl|km\/l|fuel economy|efficiency)\b/.test(q) &&
    words <= 10 &&
    !/\b(why|compare|trend|explain|last ride|past)\b/.test(q)
  ) {
    return {
      intent: 'ride_avg_kmpl',
      text:
        snap.rideAvgKmpl !== null
          ? `Your average fuel economy for this ride is ${snap.rideAvgKmpl.toFixed(1)} km/L.`
          : 'Not enough live ride data yet to calculate average fuel economy.',
    };
  }

  // Skip deterministic shortcut for analytical / comparative / windowed queries.
  if (ANALYTICAL_OR_HISTORICAL_RE.test(q)) {
    return null;
  }

  // Current ride summary (avoids 300+ token hallucinated Markdown tables).
  if (
    /\b(summari[sz]e|summary|stats|status)\b/.test(q) &&
    /\b(ride|trip)\b/.test(q) &&
    words <= 10
  ) {
    if (!snap.connected && !snap.riding) {
      return {
        intent: 'ride_summary',
        text: `No active ride recording right now. Estimated fuel remaining is ${snap.remainingFuelL.toFixed(1)} L of ${snap.tankCapacityL.toFixed(0)} L.`,
      };
    }
    const min = Math.max(0, Math.round(snap.rideDurationSec / 60));
    const avgPart =
      snap.rideAvgKmpl !== null
        ? `, averaging ${snap.rideAvgKmpl.toFixed(1)} km/L`
        : '';
    const oilPart =
      l?.oilTempC !== null && l?.oilTempC !== undefined
        ? ` Oil is ${l.oilTempC}°C.`
        : '';
    const fuelPart = ` Fuel remaining is ${snap.remainingFuelL.toFixed(1)} L of ${snap.tankCapacityL.toFixed(0)} L${snap.estRangeKm !== null ? ` (~${snap.estRangeKm} km range)` : ''}.`;
    const milPart =
      snap.milOn === null
        ? ''
        : snap.milOn
          ? ` Check engine light is on (${snap.dtcCount ?? 0} codes).`
          : ' No fault codes.';
    if (snap.riding) {
      return {
        intent: 'ride_summary',
        text: `Ride so far: ${snap.rideDistanceKm.toFixed(2)} km in ${min} min${avgPart}.${oilPart}${fuelPart}${milPart}`,
      };
    }
    const livePart =
      l?.speedKmh !== null &&
      l?.speedKmh !== undefined &&
      l?.rpm !== null &&
      l?.rpm !== undefined
        ? `Currently ${Math.round(l.speedKmh)} km/h at ${Math.round(l.rpm).toLocaleString()} RPM.`
        : 'Connected to OBD2, not currently recording.';
    return {
      intent: 'ride_summary',
      text: `${livePart}${oilPart}${fuelPart}${milPart}`,
    };
  }

  if (
    /^((can you )?(tell me |show me )?(what'?s|what is) (my |the )?(current )?)?(rpm|revs?)$/.test(
      q,
    )
  ) {
    return {
      intent: 'rpm',
      text:
        snap.connected && l?.rpm !== null && l?.rpm !== undefined
          ? `RPM is ${Math.round(l.rpm).toLocaleString()}.`
          : 'OBD2 is disconnected, so I cannot read live RPM.',
    };
  }

  if (
    /^((can you )?(tell me |show me )?(what'?s|what is) (my |the )?(current )?)?(speed|how fast( am i going)?)$/.test(
      q,
    )
  ) {
    return {
      intent: 'speed',
      text:
        snap.connected && l?.speedKmh !== null && l?.speedKmh !== undefined
          ? `Speed is ${Math.round(l.speedKmh)} km/h.`
          : 'OBD2 is disconnected, so I cannot read live speed.',
    };
  }

  if (/\b(throttle|tps)\b/.test(q) && words <= 10) {
    return {
      intent: 'throttle',
      text:
        snap.connected && l?.throttlePct !== null && l?.throttlePct !== undefined
          ? `Throttle position is ${l.throttlePct.toFixed(1)}%.`
          : 'Throttle position is not available right now (check if PID 0111 is enabled).',
    };
  }

  if (
    /\b(oil temp|oil temperature|engine temp|engine temperature|how hot)\b/.test(
      q,
    ) &&
    words <= 10
  ) {
    return {
      intent: 'oil_temp',
      text:
        snap.connected && l?.oilTempC !== null && l?.oilTempC !== undefined
          ? `Engine oil temperature is ${l.oilTempC}°C.`
          : 'Oil temperature is not available right now.',
    };
  }

  if (
    /\b(iat|intake air|intake temp|intake temperature)\b/.test(q) &&
    words <= 10
  ) {
    return {
      intent: 'iat',
      text:
        snap.connected && l?.iatC !== null && l?.iatC !== undefined
          ? `Intake air temperature is ${l.iatC}°C.`
          : 'Intake air temperature is not available right now.',
    };
  }

  if (
    /\b(map|manifold pressure|intake pressure)\b/.test(q) &&
    words <= 10
  ) {
    return {
      intent: 'map',
      text:
        snap.connected && l?.mapKpa !== null && l?.mapKpa !== undefined
          ? `Intake manifold pressure (MAP) is ${Math.round(l.mapKpa)} kPa.`
          : 'MAP reading is not available right now.',
    };
  }

  if (
    /\b(range|fuel left|fuel remaining|tank|how much fuel)\b/.test(q) &&
    words <= 10
  ) {
    const rangePart =
      snap.estRangeKm !== null
        ? ` Estimated safe range is ${snap.estRangeKm} km.`
        : '';
    return {
      intent: 'fuel',
      text: `Estimated fuel remaining is ${snap.remainingFuelL.toFixed(1)} L of ${snap.tankCapacityL.toFixed(0)} L.${rangePart}`,
    };
  }

  if (
    /\b(mileage|kmpl|km\/l|fuel economy|efficiency)\b/.test(q) &&
    words <= 8
  ) {
    const parts: string[] = [];
    if (l?.kmpl !== null && l?.kmpl !== undefined) {
      parts.push(`instant ${l.kmpl.toFixed(1)} km/L`);
    }
    if (snap.rideAvgKmpl !== null) {
      parts.push(`ride average ${snap.rideAvgKmpl.toFixed(1)} km/L`);
    }
    if (parts.length > 0) {
      return {
        intent: 'efficiency',
        text: `Fuel economy (${snap.fuelModel}): ${parts.join(', ')}.`,
      };
    }
    return {
      intent: 'efficiency',
      text: 'Not enough live data yet to calculate fuel economy.',
    };
  }

  if (
    /\b(faults?|codes?|dtcs?|errors?|mil|check engine|diagnostic|diagnostics)\b/.test(
      q,
    ) &&
    words <= 12
  ) {
    if (snap.milOn === null) {
      return {
        intent: 'diagnostics',
        text: 'Health check has not run yet. Connect to the OBD2 adapter first.',
      };
    }
    const status = snap.milOn ? 'Check engine light is ON' : 'No check engine light';
    const dtc = snap.dtcCount ?? 0;
    return {
      intent: 'diagnostics',
      text: `${status}. Stored DTC count: ${dtc}.`,
    };
  }

  return null;
}