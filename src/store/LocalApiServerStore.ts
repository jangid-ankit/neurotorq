import {makeAutoObservable} from 'mobx';

// Local TCP API Server (react-native-tcp-socket) stripped in NeuroTorq Phase 2.
export const DEFAULT_LOCAL_API_PORT = 8080;
export const MIN_LOCAL_API_PORT = 1024;
export const MAX_LOCAL_API_PORT = 65535;

export type LocalApiServerStatus =
  | 'stopped'
  | 'starting'
  | 'running'
  | 'failed';

export type LocalApiServerError =
  | 'port_in_use'
  | 'listen_failed'
  | 'stopped_listening'
  | 'key_unavailable';

export const isValidLocalApiPort = (port: number) =>
  Number.isInteger(port) &&
  port >= MIN_LOCAL_API_PORT &&
  port <= MAX_LOCAL_API_PORT;

class LocalApiServerStore {
  enabled = false;
  status: LocalApiServerStatus = 'stopped';
  lastError: LocalApiServerError | undefined = undefined;
  port = DEFAULT_LOCAL_API_PORT;
  lanEnabled = false;
  webAppsEnabled = false;
  hasApiKey = false;
  apiKeyHint: string | undefined = undefined;
  lanAddress: string | undefined = undefined;

  constructor() {
    makeAutoObservable(this);
  }

  get baseUrl(): string | undefined {
    return undefined;
  }

  get servedModelId(): string | undefined {
    return undefined;
  }

  setEnabled(_enabled: boolean): void {}

  setPort(_port: number): boolean {
    return false;
  }

  setLanEnabled(_lanEnabled: boolean): boolean {
    return false;
  }

  setWebAppsEnabled(_webAppsEnabled: boolean): boolean {
    return false;
  }

  async setApiKey(_apiKey: string): Promise<boolean> {
    return false;
  }

  async clearApiKey(): Promise<boolean> {
    return false;
  }

  async start(): Promise<void> {}

  stop(): void {}
}

export const localApiServerStore = new LocalApiServerStore();
