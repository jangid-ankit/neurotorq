import {NativeEventEmitter, NativeModules, Platform} from 'react-native';

export type MediaButtonAction = 'toggle' | 'play' | 'pause';

const nativeModule = NativeModules.MediaButtonModule;
const emitter =
  Platform.OS === 'ios' && nativeModule
    ? new NativeEventEmitter(nativeModule)
    : null;

export function isMediaButtonSupported(): boolean {
  return Platform.OS === 'ios' && Boolean(nativeModule);
}

export async function startMediaButtonListener(): Promise<boolean> {
  if (!isMediaButtonSupported()) {
    return false;
  }
  try {
    return Boolean(await nativeModule.startListening());
  } catch (err) {
    console.warn('[mediaButton] startListening failed:', err);
    return false;
  }
}

export async function stopMediaButtonListener(): Promise<void> {
  if (!isMediaButtonSupported()) {
    return;
  }
  try {
    await nativeModule.stopListening();
  } catch (err) {
    console.warn('[mediaButton] stopListening failed:', err);
  }
}

export function onMediaButtonPress(
  handler: (action: MediaButtonAction) => void,
): () => void {
  if (!emitter) {
    return () => {};
  }
  const sub = emitter.addListener(
    'onMediaButton',
    (event: {action?: MediaButtonAction}) => {
      handler(event?.action ?? 'toggle');
    },
  );
  return () => sub.remove();
}