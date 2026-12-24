import {NativeEventEmitter, NativeModules, Platform} from 'react-native';

export type HondaState = {
  enabled: boolean;
  canRequestMode?: boolean;
  device: string;
  state: string;
  packet: string;
  gesture: string;
  allowTap: boolean;
  count: number;
  recent: string[];
};

const nativeModule = Platform.OS === 'ios' && NativeModules.HondaBTUModule;
const emitter = nativeModule ? new NativeEventEmitter(nativeModule) : null;

export const hondaBTU = {
  supported: Boolean(emitter),
  rideSupported: Boolean(
    nativeModule?.startRideVoice && nativeModule?.setRideActive,
  ),
  requestPhoneMode: () => nativeModule.requestPhoneMode(),
  setEnabled: (enabled: boolean) => nativeModule.setEnabled(enabled),
  setAllowTap: (enabled: boolean) => nativeModule.setAllowTap(enabled),
  setRideActive: (active: boolean) => nativeModule.setRideActive(active),
  testVoice(ride = false) {
    if (!emitter?.listenerCount('hondaVoice')) {
      return false;
    }
    if (ride) {
      nativeModule.startRideVoice();
    } else {
      nativeModule.testVoice();
    }
    return true;
  },
  observe(handler: (state: HondaState) => void) {
    const sub = emitter?.addListener('hondaState', event =>
      handler(event as HondaState),
    );
    if (sub) {
      nativeModule.refresh();
    }
    return () => sub?.remove();
  },
  onVoiceRequest(handler: (ride?: boolean) => void) {
    const sub = emitter?.addListener('hondaVoice', event =>
      handler((event as {ride?: boolean} | null)?.ride),
    );
    return () => sub?.remove();
  },
};
