import {NativeEventEmitter, NativeModules, Platform} from 'react-native';

export type HondaState = {
  enabled: boolean;
  device: string;
  state: string;
  packet: string;
  gesture: string;
  threshold: number;
};

const nativeModule = Platform.OS === 'ios' && NativeModules.HondaBTUModule;
const emitter = nativeModule ? new NativeEventEmitter(nativeModule) : null;

export const hondaBTU = {
  supported: Boolean(emitter),
  setEnabled: (enabled: boolean) => nativeModule.setEnabled(enabled),
  setThreshold: (ms: number) => nativeModule.setThreshold(ms),
  observe(handler: (state: HondaState) => void) {
    const sub = emitter?.addListener('hondaState', event =>
      handler(event as HondaState),
    );
    if (sub) {
      nativeModule.refresh();
    }
    return () => sub?.remove();
  },
  onLongPress(handler: () => void) {
    const sub = emitter?.addListener('hondaVoice', handler);
    return () => sub?.remove();
  },
};
