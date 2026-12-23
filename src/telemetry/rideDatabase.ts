import {Q} from '@nozbe/watermelondb';
import {database, Ride, RideBucket} from '../database';
import type {RideSummary} from './csvFormat';
import type {FuelModelMode} from './fuelEstimator';
import type {WindowStats} from './rollingAggregator';

export interface StoredRideRecord {
  rideId: string;
  fileName: string;
  filePath: string;
  startedAtMs: number;
  endedAtMs: number | null;
  rowCount: number;
  errorCount: number;
  estFuelUsedL: number;
  distanceEstKm: number;
  avgKmpl: number | null;
  maxRpm: number;
  maxSpeedKmh: number;
  maxOilTempC: number | null;
  fuelModel: string;
  milOn: boolean | null;
  dtcCount: number | null;
  milDistanceKm: number | null;
}

function toRecord(r: Ride): StoredRideRecord {
  return {
    rideId: r.rideId,
    fileName: r.fileName,
    filePath: r.filePath,
    startedAtMs: r.startedAtMs,
    endedAtMs: r.endedAtMs ?? null,
    rowCount: r.rowCount,
    errorCount: r.errorCount,
    estFuelUsedL: r.estFuelUsedL,
    distanceEstKm: r.distanceEstKm,
    avgKmpl: r.avgKmpl ?? null,
    maxRpm: r.maxRpm,
    maxSpeedKmh: r.maxSpeedKmh,
    maxOilTempC: r.maxOilTempC ?? null,
    fuelModel: r.fuelModel,
    milOn: r.milOn ?? null,
    dtcCount: r.dtcCount ?? null,
    milDistanceKm: r.milDistanceKm ?? null,
  };
}

export async function upsertRideInDb(
  summary: RideSummary,
  fuelModel: FuelModelMode,
): Promise<void> {
  const avgKmpl =
    summary.estFuelUsedL > 0.005
      ? Math.round((summary.distanceEstKm / summary.estFuelUsedL) * 10) / 10
      : undefined;

  await database.write(async () => {
    const col = database.get<Ride>('rides');
    const existing = await col.query(Q.where('ride_id', summary.id)).fetch();
    if (existing.length > 0) {
      await existing[0].update(rec => {
        rec.endedAtMs = summary.endedAtMs ?? undefined;
        rec.rowCount = summary.rowCount;
        rec.errorCount = summary.errorCount;
        rec.estFuelUsedL = summary.estFuelUsedL;
        rec.distanceEstKm = summary.distanceEstKm;
        rec.avgKmpl = avgKmpl;
        rec.maxRpm = summary.maxRpm;
        rec.maxSpeedKmh = summary.maxSpeedKmh;
        rec.maxOilTempC = summary.maxOilTempC ?? undefined;
        rec.fuelModel = fuelModel;
        rec.milOn = summary.milOn ?? undefined;
        rec.dtcCount = summary.dtcCount ?? undefined;
        rec.milDistanceKm = summary.milDistanceKm ?? undefined;
      });
    } else {
      await col.create(rec => {
        rec.rideId = summary.id;
        rec.fileName = summary.fileName;
        rec.filePath = summary.filePath;
        rec.startedAtMs = summary.startedAtMs;
        rec.endedAtMs = summary.endedAtMs ?? undefined;
        rec.rowCount = summary.rowCount;
        rec.errorCount = summary.errorCount;
        rec.estFuelUsedL = summary.estFuelUsedL;
        rec.distanceEstKm = summary.distanceEstKm;
        rec.avgKmpl = avgKmpl;
        rec.maxRpm = summary.maxRpm;
        rec.maxSpeedKmh = summary.maxSpeedKmh;
        rec.maxOilTempC = summary.maxOilTempC ?? undefined;
        rec.fuelModel = fuelModel;
        rec.milOn = summary.milOn ?? undefined;
        rec.dtcCount = summary.dtcCount ?? undefined;
        rec.milDistanceKm = summary.milDistanceKm ?? undefined;
      });
    }
  });
}

export async function insertRideBucketInDb(
  rideId: string,
  bucketStartMs: number,
  stats: WindowStats,
): Promise<void> {
  if (stats.sampleCount === 0) {
    return;
  }
  await database.write(async () => {
    const col = database.get<RideBucket>('ride_buckets');
    await col.create(rec => {
      rec.rideId = rideId;
      rec.bucketStartMs = bucketStartMs;
      rec.durationSec = stats.windowSeconds;
      rec.sampleCount = stats.sampleCount;
      rec.avgRpm = stats.avgRpm ?? undefined;
      rec.maxRpm = stats.maxRpm ?? undefined;
      rec.avgSpeedKmh = stats.avgSpeedKmh ?? undefined;
      rec.maxSpeedKmh = stats.maxSpeedKmh ?? undefined;
      rec.avgMapKpa = stats.avgMapKpa ?? undefined;
      rec.avgFuelLh = stats.avgFuelLh ?? undefined;
      rec.avgKmpl = stats.avgKmpl ?? undefined;
      rec.avgStftPct = stats.avgStftPct ?? undefined;
      rec.maxOilTempC = stats.maxOilTempC ?? undefined;
      rec.accelPct = stats.stateBreakdownPct.acceleration;
      rec.cruisePct = stats.stateBreakdownPct.constant;
      rec.decelPct = stats.stateBreakdownPct.deceleration;
    });
  });
}

export async function queryRecentRidesFromDb(
  limit = 5,
): Promise<StoredRideRecord[]> {
  try {
    const col = database.get<Ride>('rides');
    const rows = await col
      .query(Q.sortBy('started_at_ms', Q.desc), Q.take(limit))
      .fetch();
    return rows.map(toRecord);
  } catch {
    return [];
  }
}

export async function deleteRideFromDb(rideId: string): Promise<void> {
  await database.write(async () => {
    const ridesCol = database.get<Ride>('rides');
    const bucketsCol = database.get<RideBucket>('ride_buckets');
    const rideRows = await ridesCol.query(Q.where('ride_id', rideId)).fetch();
    const bucketRows = await bucketsCol
      .query(Q.where('ride_id', rideId))
      .fetch();
    for (const r of rideRows) {
      await r.destroyPermanently();
    }
    for (const b of bucketRows) {
      await b.destroyPermanently();
    }
  });
}
