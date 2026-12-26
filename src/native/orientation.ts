import {NativeModules, Platform} from 'react-native';

interface OrientationNative {
  lockLandscape(): void;
  unlockAndPortrait(): void;
}

const native: OrientationNative | undefined =
  Platform.OS === 'ios' ? NativeModules.OrientationModule : undefined;

export function lockLandscape(): void {
  native?.lockLandscape?.();
}

export function unlockAndPortrait(): void {
  native?.unlockAndPortrait?.();
}
