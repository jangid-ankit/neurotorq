import {Model} from '@nozbe/watermelondb';
import {field, readonly, date} from '@nozbe/watermelondb/decorators';

export default class Ride extends Model {
  static table = 'rides';

  @field('ride_id') rideId!: string;
  @field('file_name') fileName!: string;
  @field('file_path') filePath!: string;
  @field('started_at_ms') startedAtMs!: number;
  @field('ended_at_ms') endedAtMs?: number;
  @field('row_count') rowCount!: number;
  @field('error_count') errorCount!: number;
  @field('est_fuel_used_l') estFuelUsedL!: number;
  @field('distance_est_km') distanceEstKm!: number;
  @field('avg_kmpl') avgKmpl?: number;
  @field('max_rpm') maxRpm!: number;
  @field('max_speed_kmh') maxSpeedKmh!: number;
  @field('max_oil_temp_c') maxOilTempC?: number;
  @field('fuel_model') fuelModel!: string;
  @field('mil_on') milOn?: boolean;
  @field('dtc_count') dtcCount?: number;
  @field('mil_distance_km') milDistanceKm?: number;
  @readonly @date('created_at') createdAt!: Date;
  @readonly @date('updated_at') updatedAt!: Date;
}
