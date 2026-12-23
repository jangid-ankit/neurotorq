import {NativeModules, Platform} from 'react-native';
import DeviceInfo from 'react-native-device-info';

export type ThermalState = 'nominal' | 'fair' | 'serious' | 'critical';
export type BatteryChargingState =
  | 'unknown'
  | 'unplugged'
  | 'charging'
  | 'full';

export interface PowerStateSnapshot {
  thermalState: ThermalState;
  lowPowerMode: boolean;
  /** 0.0 to 1.0, or -1 if unknown */
  batteryLevel: number;
  batteryState: BatteryChargingState;
  sampledAtMs: number;
}

const DEFAULT_POWER_STATE: PowerStateSnapshot = {
  thermalState: 'nominal',
  lowPowerMode: false,
  batteryLevel: -1,
  batteryState: 'unknown',
  sampledAtMs: 0,
};

export async function getDevicePowerState(): Promise<PowerStateSnapshot> {
  const now = Date.now();
  try {
    if (
      Platform.OS === 'ios' &&
      NativeModules.HardwareInfo &&
      typeof NativeModules.HardwareInfo.getPowerState === 'function'
    ) {
      const res = await NativeModules.HardwareInfo.getPowerState();
      return {
        thermalState: (res?.thermalState ?? 'nominal') as ThermalState,
        lowPowerMode: Boolean(res?.lowPowerMode),
        batteryLevel:
          typeof res?.batteryLevel === 'number' ? res.batteryLevel : -1,
        batteryState: (res?.batteryState ?? 'unknown') as BatteryChargingState,
        sampledAtMs: now,
      };
    }

    const [batteryLevel, powerState] = await Promise.all([
      DeviceInfo.getBatteryLevel().catch(() => -1),
      DeviceInfo.getPowerState().catch(() => null),
    ]);
    return {
      thermalState: 'nominal',
      lowPowerMode: Boolean(powerState?.lowPowerMode),
      batteryLevel,
      batteryState:
        (powerState?.batteryState as BatteryChargingState) ?? 'unknown',
      sampledAtMs: now,
    };
  } catch {
    return {...DEFAULT_POWER_STATE, sampledAtMs: now};
  }
}

export function isThermallyConstrained(state: PowerStateSnapshot): boolean {
  return (
    state.thermalState === 'serious' ||
    state.thermalState === 'critical' ||
    state.lowPowerMode ||
    (state.batteryLevel >= 0 &&
      state.batteryLevel <= 0.15 &&
      state.batteryState !== 'charging' &&
      state.batteryState !== 'full')
  );
}
