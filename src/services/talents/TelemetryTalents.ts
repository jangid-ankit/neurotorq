import {telemetryStore} from '../../telemetry/TelemetryStore';
import {queryRecentRidesFromDb} from '../../telemetry/rideDatabase';
import type {
  SystemPromptContext,
  TalentEngine,
  TalentResult,
  ToolDefinition,
} from './types';

/**
 * 1) Live rolling window stats directly from the 5 Hz in-memory ring buffer.
 * Zero disk I/O.
 */
export class GetLiveWindowTalent implements TalentEngine {
  readonly name = 'get_live_window';
  readonly recommendedContextTokens = 1024;

  toToolDefinition(): ToolDefinition {
    return {
      type: 'function',
      function: {
        name: this.name,
        description:
          'Get aggregated Honda CB350RS OBD2 telemetry over the last N seconds (max 300s): avg/max RPM, speed, MAP, fuel rate, km/L, oil temp, STFT, and riding state breakdown.',
        parameters: {
          type: 'object',
          properties: {
            seconds: {
              type: 'number',
              description: 'Window size in seconds (e.g. 30, 60, 180, 300).',
            },
          },
          required: [],
        },
      },
    };
  }

  async execute(args: Record<string, any>): Promise<TalentResult> {
    const raw = Number(args?.seconds ?? 60);
    const seconds = Number.isFinite(raw) ? Math.max(5, Math.min(300, raw)) : 60;
    const stats = telemetryStore.ringBuffer.computeWindowStats(seconds);
    return {
      type: 'text',
      summary: JSON.stringify(stats),
    };
  }
}

/**
 * 2) Current active ride summary (distance, fuel used, avg km/L, peaks).
 */
export class GetCurrentRideSummaryTalent implements TalentEngine {
  readonly name = 'get_current_ride_summary';
  readonly recommendedContextTokens = 1024;

  toToolDefinition(): ToolDefinition {
    return {
      type: 'function',
      function: {
        name: this.name,
        description:
          'Get summary stats for the currently recording ride, plus fuel tank remaining and safe estimated range.',
        parameters: {type: 'object', properties: {}},
      },
    };
  }

  async execute(): Promise<TalentResult> {
    const snap = telemetryStore.liveSnapshot;
    const ride = telemetryStore.activeRide;
    const summary = {
      recording: snap.riding,
      connected: snap.connected,
      fuelModel: snap.fuelModel,
      tankRemainingL: Number(snap.remainingFuelL.toFixed(2)),
      tankCapacityL: snap.tankCapacityL,
      estRangeKm: snap.estRangeKm,
      currentRide: ride
        ? {
            id: ride.id,
            durationMin: Math.round(snap.rideDurationSec / 60),
            distanceKm: Number(ride.distanceEstKm.toFixed(2)),
            fuelUsedL: Number(ride.estFuelUsedL.toFixed(3)),
            avgKmpl: snap.rideAvgKmpl,
            avgRpm: snap.rideAvgRpm ?? null,
            maxRpm: ride.maxRpm,
            maxSpeedKmh: ride.maxSpeedKmh,
            maxOilTempC: ride.maxOilTempC,
            rows: ride.rowCount,
          }
        : null,
    };
    return {type: 'text', summary: JSON.stringify(summary)};
  }
}

/**
 * 3) Past rides queried from WatermelonDB SQLite (no CSV parsing required).
 */
export class GetPastRidesTalent implements TalentEngine {
  readonly name = 'get_past_rides';
  readonly recommendedContextTokens = 1536;

  toToolDefinition(): ToolDefinition {
    return {
      type: 'function',
      function: {
        name: this.name,
        description:
          'Fetch recent saved ride summaries from the local SQLite database (distance, fuel used, avg km/L, max RPM/speed/oil temp, DTC status).',
        parameters: {
          type: 'object',
          properties: {
            limit: {
              type: 'number',
              description: 'Number of recent rides to return (1-10).',
            },
          },
          required: [],
        },
      },
    };
  }

  async execute(args: Record<string, any>): Promise<TalentResult> {
    const raw = Number(args?.limit ?? 5);
    const limit = Number.isFinite(raw) ? Math.max(1, Math.min(10, raw)) : 5;
    const rides = await queryRecentRidesFromDb(limit);
    const compact = rides.map(r => ({
      date: new Date(r.startedAtMs).toISOString().slice(0, 16),
      durationMin:
        r.endedAtMs !== null
          ? Math.round((r.endedAtMs - r.startedAtMs) / 60000)
          : null,
      distanceKm: Number(r.distanceEstKm.toFixed(2)),
      fuelUsedL: Number(r.estFuelUsedL.toFixed(3)),
      avgKmpl: r.avgKmpl,
      maxRpm: r.maxRpm,
      maxSpeedKmh: r.maxSpeedKmh,
      maxOilTempC: r.maxOilTempC,
      fuelModel: r.fuelModel,
      milOn: r.milOn,
      dtcCount: r.dtcCount,
    }));
    return {type: 'text', summary: JSON.stringify({rides: compact})};
  }
}

/**
 * 4) OBD2 health & diagnostics snapshot (MIL, DTC count, MIL distance, STFT).
 */
export class GetHealthDiagnosticsTalent implements TalentEngine {
  readonly name = 'get_health_diagnostics';
  readonly recommendedContextTokens = 1024;

  toToolDefinition(): ToolDefinition {
    return {
      type: 'function',
      function: {
        name: this.name,
        description:
          'Get Honda CB350RS health status: check engine light (MIL), stored DTC count, distance driven with MIL on, OBD standard, and recent STFT average.',
        parameters: {type: 'object', properties: {}},
      },
    };
  }

  systemPromptFragment(_ctx: SystemPromptContext): string {
    return 'You are NeuroTorq, an concise on-device riding assistant for a Honda CB350RS (348cc single, BS6/OBD2). Use OBD2 talents only when you need historical or windowed stats.';
  }

  async execute(): Promise<TalentResult> {
    const h = telemetryStore.healthCheck;
    const win = telemetryStore.ringBuffer.computeWindowStats(60);
    return {
      type: 'text',
      summary: JSON.stringify({
        connected: Boolean(telemetryStore.connectedDeviceId),
        milOn: h.milOn,
        dtcCount: h.dtcCount,
        milDistanceKm: h.milDistanceKm,
        obdStandard: h.obdStandard,
        lastCheckedIso: h.checkedAtMs
          ? new Date(h.checkedAtMs).toISOString()
          : null,
        avgStftLast60sPct: win.avgStftPct,
        latestOilTempC: win.latestOilTempC,
      }),
    };
  }
}
