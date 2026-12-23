import {Model} from '@nozbe/watermelondb';
import {field, readonly, date} from '@nozbe/watermelondb/decorators';

export default class RideBucket extends Model {
  static table = 'ride_buckets';

  @field('ride_id') rideId!: string;
  @field('bucket_start_ms') bucketStartMs!: number;
  @field('duration_sec') durationSec!: number;
  @field('sample_count') sampleCount!: number;
  @field('avg_rpm') avgRpm?: number;
  @field('max_rpm') maxRpm?: number;
  @field('avg_speed_kmh') avgSpeedKmh?: number;
  @field('max_speed_kmh') maxSpeedKmh?: number;
  @field('avg_map_kpa') avgMapKpa?: number;
  @field('avg_fuel_lh') avgFuelLh?: number;
  @field('avg_kmpl') avgKmpl?: number;
  @field('avg_stft_pct') avgStftPct?: number;
  @field('max_oil_temp_c') maxOilTempC?: number;
  @field('accel_pct') accelPct?: number;
  @field('cruise_pct') cruisePct?: number;
  @field('decel_pct') decelPct?: number;
  @readonly @date('created_at') createdAt!: Date;
}
