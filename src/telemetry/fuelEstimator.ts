export interface FuelModelConfig {
  /** Engine displacement in liters. Honda CB350RS = 348.36 cc. */
  displacementL: number;
  /** Assumed volumetric efficiency (0–1). Tune later against real tank-to-tank fillups. */
  volumetricEfficiency: number;
  /** Stoichiometric air-fuel ratio (14.7 petrol; ~13.8 for E20). */
  afr: number;
  /** Fuel density in g/L (~745 g/L for petrol). */
  fuelDensityGPerL: number;
  /** Default intake air temp (°C) used until first slow-tier 010F read arrives. */
  defaultIatC: number;
  /** Conservative multiplier applied to estimated remaining range. */
  rangeSafetyFactor: number;
}

export const DEFAULT_CB350RS_FUEL_CONFIG: FuelModelConfig = {
  displacementL: 0.34836,
  volumetricEfficiency: 0.8,
  afr: 14.7,
  fuelDensityGPerL: 745,
  defaultIatC: 30,
  rangeSafetyFactor: 0.85,
};

export interface FuelTankState {
  capacityL: number;
  remainingL: number;
  reserveL: number;
  lastRefillAtMs: number;
}

export const DEFAULT_FUEL_TANK: FuelTankState = {
  capacityL: 15.0,
  remainingL: 15.0,
  reserveL: 2.0,
  lastRefillAtMs: Date.now(),
};

export interface FuelEstimateInput {
  rpm: number | null;
  mapKpa: number | null;
  speedKmh: number | null;
  iatC: number | null;
  stftPct: number | null;
}

export interface FuelEstimateOutput {
  mafEstGs: number | null;
  fuelRateLh: number | null;
  kmpl: number | null;
}

// Specific gas constant for dry air: 0.28705 J/(g·K) = kPa·L/(g·K)
const R_SPECIFIC_AIR = 0.28705;
const MAX_INTEGRATION_DT_MS = 10_000;

/**
 * Estimates instantaneous air flow (g/s), fuel rate (L/h), and km/L
 * via the Speed-Density (ideal gas) formula from MAP, RPM, IAT, and STFT.
 */
export function estimateFuelRate(
  input: FuelEstimateInput,
  config: FuelModelConfig = DEFAULT_CB350RS_FUEL_CONFIG,
): FuelEstimateOutput {
  if (
    input.rpm === null ||
    input.mapKpa === null ||
    input.rpm < 0 ||
    input.mapKpa <= 0
  ) {
    return { mafEstGs: null, fuelRateLh: null, kmpl: null };
  }

  if (input.rpm === 0) {
    return { mafEstGs: 0, fuelRateLh: 0, kmpl: null };
  }

  const iatC = input.iatC ?? config.defaultIatC;
  const iatKelvin = Math.max(200, iatC + 273.15);

  // 4-stroke engine: 1 intake stroke per 2 revolutions -> RPM / 120 intake cycles/sec.
  const mafEstGs =
    (input.mapKpa *
      config.displacementL *
      config.volumetricEfficiency *
      (input.rpm / 120)) /
    (R_SPECIFIC_AIR * iatKelvin);

  // Short-term fuel trim adjustment (clamped conservatively to ±30%).
  const rawTrim = input.stftPct ?? 0;
  const clampedTrim = Math.max(-30, Math.min(30, rawTrim));
  const trimFactor = 1 + clampedTrim / 100;

  const fuelRateLh =
    ((mafEstGs / (config.afr * config.fuelDensityGPerL)) * 3600) * trimFactor;

  const kmpl =
    input.speedKmh !== null && input.speedKmh > 0 && fuelRateLh > 0
      ? Math.min(150, input.speedKmh / fuelRateLh)
      : null;

  return {
    mafEstGs: Math.round(mafEstGs * 100) / 100,
    fuelRateLh: Math.round(fuelRateLh * 1000) / 1000,
    kmpl: kmpl !== null ? Math.round(kmpl * 10) / 10 : null,
  };
}

/**
 * Integrates fuel consumed in liters over deltaMs using average rate (trapezoid).
 * Caps deltaMs to avoid subtracting fake fuel across pauses or BLE disconnects.
 */
export function integrateFuelUsedL(
  prevRateLh: number | null,
  nextRateLh: number | null,
  deltaMs: number,
): number {
  if (
    prevRateLh === null ||
    nextRateLh === null ||
    deltaMs <= 0 ||
    deltaMs > MAX_INTEGRATION_DT_MS
  ) {
    return 0;
  }
  const avgLh = (prevRateLh + nextRateLh) / 2;
  return (avgLh * deltaMs) / 3_600_000;
}

/**
 * Integrates distance in km from speed (km/h) over deltaMs with safe gap capping.
 */
export function integrateDistanceKm(
  prevSpeedKmh: number | null,
  nextSpeedKmh: number | null,
  deltaMs: number,
): number {
  if (
    prevSpeedKmh === null ||
    nextSpeedKmh === null ||
    deltaMs <= 0 ||
    deltaMs > MAX_INTEGRATION_DT_MS
  ) {
    return 0;
  }
  const avgKmh = (prevSpeedKmh + nextSpeedKmh) / 2;
  return (avgKmh * deltaMs) / 3_600_000;
}

export type FuelModelMode = 'speed-density' | 'ols';

export type RidingState = 'acceleration' | 'constant' | 'deceleration' | 'stopped';

export interface OlsFuelConfig {
  /** Fitted intercept (L/h) from ride_signature/instant_fuel_rate_prediction_ols.ipynb */
  interceptLh: number;
  /** Fitted slope for (RPM * MAP_psi) from Honda CB350RS eco_1 OLS fit */
  rpmTimesMapPsiSlope: number;
  /** Conversion factor from kPa to psi */
  kpaToPsi: number;
}

/**
 * Empirical OLS baseline trained on Honda CB350RS (eco_1_2026-07-28):
 *   Fuel Rate (L/h) = 0.0090 + 0.00006722 * (RPM * MAP_psi)
 * Validation: Train R² = 0.722, Test R² = 0.887, Out-of-sample (eco_2) R² = 0.844.
 */
export const DEFAULT_CB350RS_OLS_CONFIG: OlsFuelConfig = {
  interceptLh: 0.009,
  rpmTimesMapPsiSlope: 0.00006722,
  kpaToPsi: 0.1450377377,
};

/**
 * Classifies riding state using the ±1 km/h cruise threshold validated via
 * ANOVA in ride_signature (F=34.91, p=6.89e-12, R²=0.442).
 */
export function classifyRidingState(
  prevSpeedKmh: number | null,
  nextSpeedKmh: number | null,
  thresholdKmh = 1.0,
): RidingState {
  if (nextSpeedKmh !== null && nextSpeedKmh < 2) {
    return 'stopped';
  }
  if (prevSpeedKmh === null || nextSpeedKmh === null) {
    return 'constant';
  }
  const diff = nextSpeedKmh - prevSpeedKmh;
  if (diff > thresholdKmh) {
    return 'acceleration';
  }
  if (diff < -thresholdKmh) {
    return 'deceleration';
  }
  return 'constant';
}

/**
 * Empirical OLS fuel rate estimator using (RPM * MAP_psi).
 */
export function estimateFuelRateOls(
  input: FuelEstimateInput,
  config: OlsFuelConfig = DEFAULT_CB350RS_OLS_CONFIG,
): FuelEstimateOutput {
  if (
    input.rpm === null ||
    input.mapKpa === null ||
    input.rpm < 0 ||
    input.mapKpa <= 0
  ) {
    return {mafEstGs: null, fuelRateLh: null, kmpl: null};
  }
  if (input.rpm === 0) {
    return {mafEstGs: 0, fuelRateLh: 0, kmpl: null};
  }
  const mapPsi = input.mapKpa * config.kpaToPsi;
  const rawLh =
    config.interceptLh + config.rpmTimesMapPsiSlope * (input.rpm * mapPsi);
  const fuelRateLh = Math.max(0, rawLh);
  const kmpl =
    input.speedKmh !== null && input.speedKmh > 0 && fuelRateLh > 0
      ? Math.min(150, input.speedKmh / fuelRateLh)
      : null;
  return {
    mafEstGs: null,
    fuelRateLh: Math.round(fuelRateLh * 1000) / 1000,
    kmpl: kmpl !== null ? Math.round(kmpl * 10) / 10 : null,
  };
}

/**
 * Unified toggleable estimator supporting both physics Speed-Density and
 * empirical Honda CB350RS OLS regression.
 */
export function estimateFuelRateWithMode(
  input: FuelEstimateInput,
  mode: FuelModelMode,
  sdConfig: FuelModelConfig = DEFAULT_CB350RS_FUEL_CONFIG,
  olsConfig: OlsFuelConfig = DEFAULT_CB350RS_OLS_CONFIG,
): FuelEstimateOutput {
  return mode === 'ols'
    ? estimateFuelRateOls(input, olsConfig)
    : estimateFuelRate(input, sdConfig);
}

/**
 * Conservative remaining range estimate (subtracts reserve + safety factor).
 */
export function estimateConservativeRangeKm(
  remainingL: number,
  avgKmpl: number | null,
  reserveL: number,
  safetyFactor: number = DEFAULT_CB350RS_FUEL_CONFIG.rangeSafetyFactor,
): number | null {
  if (avgKmpl === null || avgKmpl <= 0) {
    return null;
  }
  const usableL = Math.max(0, remainingL - reserveL);
  return Math.round(usableL * avgKmpl * safetyFactor);
}
