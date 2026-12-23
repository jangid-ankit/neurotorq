import { NativeModules, Platform } from 'react-native';

interface KeepAwakeNative {
  activate(): void;
  deactivate(): void;
}

const native: KeepAwakeNative | undefined =
  Platform.OS === 'ios' ? NativeModules.KeepAwakeModule : undefined;

export function setKeepScreenAwake(enabled: boolean): void {
  if (!native) {
    return;
  }
  if (enabled) {
    native.activate();
  } else {
    native.deactivate();
  }
}
