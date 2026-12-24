import {observable, runInAction} from 'mobx';

export interface PlusRequest {
  onUnlocked?: () => void;
}

export const plusGate = observable(
  {request: null as PlusRequest | null},
  {request: observable.ref},
);

export const shouldReturnFocusOnClose = (): boolean => false;

export const isPlusAvailable = (): boolean => false;

export const isPlusUnlocked = (): boolean => true;

export const isStoreBuild = (): boolean => false;

export const PLUS_STORE_GATE_MARKER: string | null = null;

export const openPlus = (_opts: PlusRequest = {}): void => {};

export const dismissPlus = (): void => {
  runInAction(() => {
    plusGate.request = null;
  });
};
