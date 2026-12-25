import {useCallback, useEffect, useState} from 'react';
import {AppState, type AppStateStatus} from 'react-native';

import {toByteArray} from 'base64-js';
import {comparer, reaction, when} from 'mobx';
import {useFocusEffect} from '@react-navigation/native';
import AudioRecord from '@fugood/react-native-audio-pcm-stream';
import {
  onAudioInterruption,
  type AudioInterruptionProps,
} from '@pocketpalai/react-native-speech';

import {
  ASR_BITS_PER_SAMPLE,
  ASR_CHANNELS,
  ASR_CHUNK_BYTES,
  ASR_SAMPLE_RATE,
  ASR_MAX_SEGMENT_MS,
} from '../services/asr';
import type {AsrTier} from '../services/asr';
import {
  checkNow,
  residentNow,
  withAdded,
  withTtsSwap,
} from '../services/memory';
import {hasVoiceFile} from '../services/tts/voiceFiles';
import {
  Endpointer,
  VOICE_CAPTURE_SETTLE_MS,
  VOICE_MIC_WATCHDOG_MS,
  VOICE_START_TIMEOUT_MS,
  isMicGranted,
  isVoiceModeVoice,
  isVoiceModeVoiceReady,
  toVoiceMemoryFit,
} from '../services/voice';
import type {
  VoiceEngine,
  VoiceMemoryFit,
  VoiceTurn,
  VoiceTurnOutcome,
  VoiceTurnPort,
} from '../services/voice';
import {CascadeVoiceEngine} from '../services/voice/cascadeEngine';
import {
  asrStore,
  chatSessionStore,
  modelStore,
  telemetryStore,
  ttsStore,
  uiStore,
  voiceEntitlement,
  voiceModeStore,
} from '../store';
import type {VoiceError, VoicePhase} from '../store';
import NativeHardwareInfo from '../specs/NativeHardwareInfo';
import {hondaBTU} from '../native/hondaBTU';
import {voiceSession} from '../native/voiceSession';
import {isCpuOnlyContext} from '../utils/contextInitParamsVersions';
import {acquireKeepAwake} from '../utils/keepAwake';
import {ModelOrigin} from '../utils/types';
import {startVoiceTrace, vtrace} from '../utils/voiceTrace';

// PID 0C is normally polled several times a second. An error sample can
// retain the previous numeric value, so check its status and age as well.
function hasRunningEngine(now: number): boolean {
  if (
    !telemetryStore.connectedDeviceId ||
    !telemetryStore.isPolling ||
    telemetryStore.isMockMode
  ) {
    return false;
  }
  const rpm = telemetryStore.metrics[0x0c];
  const at = rpm?.lastTimestampMs;
  return (
    at != null &&
    now >= at &&
    now - at <= 3000 &&
    !rpm.lastError &&
    (rpm.numericValue ?? 0) > 0
  );
}

/** Window after a waiting-state ENT tap to catch a second tap (resume last chat). */
const ENT_DOUBLE_TAP_WINDOW_MS = 1200;

function traceRoute() {
  if (__DEV__ || __E2E__) {
    NativeHardwareInfo.getAudioRoute?.()
      .then(route =>
        vtrace('mic.route', {...route, app: AppState.currentState}),
      )
      .catch(() => vtrace('mic.route.unavailable'));
  }
}

function rideCpuReady() {
  return isCpuOnlyContext(modelStore.context, modelStore.activeContextSettings);
}

export type VoiceModeSheet =
  | {kind: 'teaser'}
  | {kind: 'setup'}
  | {kind: 'memory'; fit: VoiceMemoryFit}
  | null;

/** What the chat hands voice mode for the ways out of entry. */
export interface VoiceEntryActions {
  ride?: boolean;
  freshChat?: boolean;
  openModelPicker: () => void;
  focusInput: () => void;
}

const noop = () => {};

const FAILURES: Partial<Record<VoiceTurnOutcome, VoiceError>> = {
  transcribe_failed: 'transcribe_failed',
  reply_failed: 'reply_failed',
  speech_failed: 'speech_failed',
};

const warn = (message: string) =>
  uiStore.setChatWarning({
    code: 'unknown',
    message,
    context: 'chat',
    recoverable: true,
    severity: 'error',
  });

const withStartTimeout = (loading: Promise<void>): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('voice mode took too long to start')),
      VOICE_START_TIMEOUT_MS,
    );
  });
  return Promise.race([loading, timeout]).finally(() => clearTimeout(timer));
};

const chatModelSettled = () =>
  modelStore.appState === 'active' &&
  ((!modelStore.isContextLoading && modelStore.contextId !== undefined) ||
    !modelStore.activeModelId);

async function isSetupComplete(): Promise<boolean> {
  return (
    asrStore.isSelectedTierReady &&
    (await isVoiceModeVoiceReady(ttsStore.currentVoice)) &&
    (await isMicGranted())
  );
}

/**
 * One voice session at a time: entry checks, the listening loop, turns, and
 * the exits it can detect itself. ChatScreen also ends the session through
 * `exit` when a video Pal takes over. `session` changes on each entry and
 * exit, so a continuation from an earlier session does nothing.
 */
class VoiceModeController {
  port: VoiceTurnPort;
  focused = false;
  private open = false;
  private setupWait = 0;
  private setupPending = false;
  private disposed = false;
  private session = 0;
  private exiting: Promise<void> | null = null;
  private releaseAwake: (() => void) | null = null;
  private turn: VoiceTurn | null = null;
  private readonly endpointer = new Endpointer();
  private listener: {remove(): void} | null = null;
  private captureSettled: Promise<void> = Promise.resolve();
  private micStarting: Promise<void> | null = null;
  private micWatchdog: ReturnType<typeof setTimeout> | null = null;
  private micRetried = false;
  private pausedByInterruption = false;
  private offEnt: (() => void) | null = null;
  private releaseRide: (() => void) | null = null;
  private onDemandRide = false;
  private rideConversationActive = false;
  private resettingForRide = false;
  private nativeCoordinatorState: string = 'idle';
  private nativeIdleWaiters: Array<() => void> = [];
  private pendingEntTimer: ReturnType<typeof setTimeout> | null = null;
  private offSessionState: (() => void) | null = null;
  private offSessionInterruption: (() => void) | null = null;
  private activatingTurn = false;
  private commandDeadline = 0;
  private endpointTimer: ReturnType<typeof setTimeout> | null = null;
  private speechDeadline = 0;
  private lastAudio = 0;
  private actions: VoiceEntryActions = {
    openModelPicker: noop,
    focusInput: noop,
  };
  private sendingToNewChat = false;
  private readonly turnPort: VoiceTurnPort = {
    send: (text, onTurnCreated) => {
      this.sendingToNewChat = chatSessionStore.activeSessionId == null;
      return this.port
        .send(text, turnId => {
          this.sendingToNewChat = false;
          onTurnCreated(turnId);
        })
        .finally(() => {
          this.sendingToNewChat = false;
        });
    },
    stop: () => this.port.stop(),
  };

  constructor(
    private readonly engine: VoiceEngine,
    port: VoiceTurnPort,
    private readonly showSheet: (sheet: VoiceModeSheet) => void,
  ) {
    this.port = port;
  }

  async requestEntry(actions: VoiceEntryActions): Promise<void> {
    if (this.open || this.disposed || this.setupPending) {
      return;
    }
    this.actions = actions;
    if (this.entryBlocked()) {
      return;
    }
    if (!(await isSetupComplete())) {
      this.showSheet({kind: 'setup'});
      return;
    }
    await this.checkMemoryAndEnter();
  }

  async setupDone(): Promise<void> {
    const wait = ++this.setupWait;
    this.setupPending = true;
    this.showSheet(null);
    let timedOut = false;
    try {
      await when(chatModelSettled, {timeout: VOICE_START_TIMEOUT_MS});
    } catch {
      timedOut = true;
    }
    if (wait === this.setupWait) {
      this.setupPending = false;
    }
    if (
      wait !== this.setupWait ||
      !this.focused ||
      this.disposed ||
      this.open
    ) {
      return;
    }
    if (timedOut) {
      warn(uiStore.l10n.voiceMode.startFailed);
      return;
    }
    await this.checkMemoryAndEnter();
  }

  async checkMemoryAndEnter(): Promise<void> {
    await this.exiting;
    if (this.entryBlocked()) {
      return;
    }
    if (this.actions.ride) {
      const model = modelStore.activeModel;
      if (!model || !modelStore.context || modelStore.isStreaming) {
        warn(
          'Load a local model and finish the current reply before starting ride voice.',
        );
        return;
      }
      const chat = chatSessionStore.activeSessionId;
      vtrace('ride.cpu.check', {
        gpu: modelStore.context.gpu,
        layers: modelStore.activeContextSettings?.n_gpu_layers,
        reload: !rideCpuReady(),
      });
      if (!rideCpuReady()) {
        try {
          const context = await modelStore.initContext(model, undefined, true);
          const settings = modelStore.activeContextSettings;
          const current =
            context &&
            context.id === modelStore.context?.id &&
            modelStore.activeModelId === model.id &&
            chat === chatSessionStore.activeSessionId;
          vtrace('ride.cpu.loaded', {
            current: !!current,
            gpu: modelStore.context?.gpu,
            layers: settings?.n_gpu_layers,
            cpu: settings?.devices?.[0] === 'CPU',
            draft: settings?.spec_draft_n_gpu_layers,
          });
          if (!current || !rideCpuReady()) {
            warn('Ride voice needs a CPU model.');
            return;
          }
        } catch {
          vtrace('ride.cpu.failed');
          warn('Could not load the model on CPU for ride voice.');
          return;
        }
      }
    }
    const voice = ttsStore.currentVoice;
    if (!isVoiceModeVoice(voice) || !(await hasVoiceFile(voice))) {
      this.showSheet({kind: 'setup'});
      return;
    }
    const tier = asrStore.selectedTier;
    const memory = await checkNow(
      withTtsSwap(withAdded(residentNow(), {stt: tier}), voice.engine),
      'speech',
    );
    if (memory.kind === 'unavailable') {
      console.error('[voiceMode] memory check failed:', memory.error);
      await this.enter(tier);
      return;
    }
    const fit = toVoiceMemoryFit(memory, tier);
    if (fit.status === 'fits') {
      await this.enter(tier);
    } else {
      this.showSheet({kind: 'memory', fit});
    }
  }

  /** Enters with the tier the memory sheet counted, or re-runs entry if it changed. */
  async continueAnyway(tier: AsrTier): Promise<void> {
    await this.exiting;
    this.showSheet(null);
    if (this.entryBlocked()) {
      return;
    }
    if (asrStore.selectedTier !== tier || !asrStore.isSelectedTierReady) {
      await this.requestEntry(this.actions);
      return;
    }
    await this.enter(tier);
  }

  private entryBlocked(): boolean {
    if (!voiceModeStore.isUnlocked) {
      this.showSheet({kind: 'teaser'});
      return true;
    }
    if (!modelStore.activeModelId) {
      this.actions.openModelPicker();
      return true;
    }
    return modelStore.isContextLoading;
  }

  /**
   * True from a send in a chat that has no session yet until its turn row
   * exists: the session that appears meanwhile is the one this send created.
   */
  get isCreatingChat(): boolean {
    return this.sendingToNewChat;
  }

  /** True while Ride Voice intentionally clears activeSessionId for a new conversation. */
  get isResettingForRide(): boolean {
    return this.resettingForRide;
  }

  private resetSessionForRide(): void {
    this.resettingForRide = true;
    try {
      chatSessionStore.resetActiveSession();
    } finally {
      this.resettingForRide = false;
    }
  }

  getPlus(): void {
    this.showSheet(null);
    const actions = this.actions;
    voiceEntitlement.source.openPaywall({
      onUnlocked: () => this.requestEntry(actions),
    });
  }

  keepTyping(): void {
    this.showSheet(null);
    const {focusInput} = this.actions;
    requestAnimationFrame(() => focusInput());
  }

  chooseSmallerModel(): void {
    this.showSheet(null);
    this.actions.openModelPicker();
  }

  async enter(tier: AsrTier): Promise<void> {
    await this.exiting;
    if (this.open || this.disposed) {
      return;
    }
    if (
      this.actions.ride &&
      (!this.focused || modelStore.appState !== 'active' || !rideCpuReady())
    ) {
      warn('Start ride voice in the foreground with a local CPU model.');
      return;
    }
    this.showSheet(null);
    if (this.actions.freshChat) {
      chatSessionStore.resetActiveSession();
    }
    this.open = true;
    const session = ++this.session;
    startVoiceTrace();
    ttsStore.setVoiceOutputActive(true, {
      holdFirstChunk: modelStore.activeModel?.origin !== ModelOrigin.REMOTE,
    });
    ttsStore.stop('voice_enter').catch(() => {});
    this.releaseAwake = acquireKeepAwake();
    this.setPhase('starting', 'enter');
    voiceModeStore.setPresentation('full');
    // VoiceBar replaces ChatInput during a session. Own ENT here until
    // exit, including while ASR, generation or playback is in progress.
    this.offEnt = hondaBTU.onVoiceRequest(ride => {
      vtrace('ent.rx', {
        ride: Boolean(ride),
        match: this.session === session && this.open,
        phase: voiceModeStore.phase,
        state: voiceModeStore.ride,
        onDemand: this.onDemandRide,
      });
      if (!ride && this.session === session && this.open) {
        this.handleEnt(session);
      }
    });
    try {
      if (this.actions.ride) {
        this.beginRide(session);
        await withStartTimeout(this.engine.prepare(tier, true));
      } else {
        await withStartTimeout(this.engine.prepare(tier));
      }
    } catch (err) {
      console.warn('[voiceMode] prepare failed:', err);
      if (session === this.session) {
        warn(uiStore.l10n.voiceMode.startFailed);
        this.exit('start_failed');
      }
      return;
    }
    if (session !== this.session) {
      return;
    }
    this.setPhase('listening', 'ready');
    if (this.onDemandRide) {
      // Zero idle mic drain: stay in 'waiting' until a short ENT tap activates
      // CallKit (HFP) or Direct AVAudioSession for a single turn.
      voiceModeStore.setRide('waiting');
      voiceModeStore.setCoordinatorState('idle', null);
      vtrace('ride.ondemand.ready', {mode: voiceModeStore.voiceAudioMode});
    } else {
      this.startCapture(session);
    }
  }

  private clearPendingEnt(): void {
    if (this.pendingEntTimer !== null) {
      clearTimeout(this.pendingEntTimer);
      this.pendingEntTimer = null;
    }
  }

  private startRideConversation(session: number, resetSession: boolean): void {
    if (!this.open || !this.releaseRide || !this.isListening(session)) {
      return;
    }
    this.rideConversationActive = true;
    if (this.onDemandRide) {
      this.beginOnDemandTurn(session, resetSession);
    } else {
      if (resetSession) {
        this.resetSessionForRide();
      }
      this.endpointer.reset();
      voiceModeStore.setLastError(null);
      this.commandDeadline = 0;
      voiceModeStore.setRide('command');
      traceRoute();
    }
  }

  private handleEnt(session: number) {
    if (!this.releaseRide) {
      this.exit('ent');
    } else if (this.turn) {
      this.clearPendingEnt();
      this.rideConversationActive = false;
      this.turn.interrupt();
    } else if (this.activatingTurn) {
      this.clearPendingEnt();
      this.rideConversationActive = false;
      this.activatingTurn = false;
      this.endOnDemandSession('ent_cancel_activating');
      voiceModeStore.setRide('waiting');
    } else if (this.isListening(session)) {
      if (voiceModeStore.ride === 'command' || this.rideConversationActive) {
        this.clearPendingEnt();
        this.rideConversationActive = false;
        this.expireCommand('entClose');
      } else if (voiceModeStore.ride === 'waiting') {
        if (this.pendingEntTimer !== null) {
          // Double tap ENT: cancel pending fresh-chat start and resume the last session.
          this.clearPendingEnt();
          vtrace('ent.double', {action: 'resume'});
          this.startRideConversation(session, false);
        } else {
          // Single tap ENT: wait briefly to distinguish from double tap, then start fresh.
          this.pendingEntTimer = setTimeout(() => {
            this.pendingEntTimer = null;
            vtrace('ent.single', {action: 'fresh'});
            this.startRideConversation(session, true);
          }, ENT_DOUBLE_TAP_WINDOW_MS);
        }
      }
    }
  }

  private async beginOnDemandTurn(
    session: number,
    resetSession = true,
  ): Promise<void> {
    if (this.activatingTurn || !this.isListening(session)) {
      return;
    }
    if (resetSession) {
      this.resetSessionForRide();
    }
    this.activatingTurn = true;
    this.endpointer.reset();
    voiceModeStore.setLastError(null);
    voiceModeStore.setCoordinatorState('activating', null);
    vtrace('session.begin.request', {
      mode: voiceModeStore.voiceAudioMode,
      app: AppState.currentState,
      resetSession,
    });
    try {
      // Wait for CallKit async deactivation if the previous conversation is
      // still tearing down (prevents SESSION_BUSY on a quick 3rd ENT press).
      if (this.nativeCoordinatorState === 'ending') {
        await this.waitForNativeIdle(2500);
        if (
          !this.activatingTurn ||
          !this.open ||
          session !== this.session ||
          !this.isListening(session)
        ) {
          this.activatingTurn = false;
          this.rideConversationActive = false;
          voiceModeStore.setCoordinatorState('idle', null);
          return;
        }
      }
      let snapshot;
      try {
        snapshot = await voiceSession.beginTurn(
          voiceModeStore.voiceAudioMode,
          voiceModeStore.useA2DPForDockedTTS,
        );
      } catch (firstErr) {
        const msg =
          firstErr instanceof Error ? firstErr.message : String(firstErr);
        if (msg.includes('SESSION_BUSY') || msg.includes('ending')) {
          vtrace('session.begin.retry', {err: msg});
          await this.waitForNativeIdle(2500);
          if (
            !this.activatingTurn ||
            !this.open ||
            session !== this.session ||
            !this.isListening(session)
          ) {
            this.activatingTurn = false;
            this.rideConversationActive = false;
            voiceModeStore.setCoordinatorState('idle', null);
            return;
          }
          snapshot = await voiceSession.beginTurn(
            voiceModeStore.voiceAudioMode,
            voiceModeStore.useA2DPForDockedTTS,
          );
        } else {
          throw firstErr;
        }
      }
      if (
        !this.activatingTurn ||
        !this.open ||
        session !== this.session ||
        !this.isListening(session)
      ) {
        this.activatingTurn = false;
        voiceSession.endTurn('stale_activation');
        voiceModeStore.setCoordinatorState('idle', null);
        return;
      }
      this.activatingTurn = false;
      voiceModeStore.setCoordinatorState('listening', snapshot.pipeline);
      vtrace('session.begin.ok', {
        pipeline: snapshot.pipeline,
        app: AppState.currentState,
        in: snapshot.inputs.join(','),
        out: snapshot.outputs.join(','),
      });
      this.commandDeadline = 0;
      voiceModeStore.setRide('command');
      await this.startCapture(session);
    } catch (err) {
      this.activatingTurn = false;
      this.rideConversationActive = false;
      const message = err instanceof Error ? err.message : String(err);
      vtrace('session.begin.fail', {err: message});
      voiceModeStore.setCoordinatorState('idle', null);
      if (session === this.session && this.open) {
        voiceModeStore.setRide('waiting');
        warn(`Could not start voice audio session: ${message}`);
      }
    }
  }

  private waitForNativeIdle(timeoutMs: number): Promise<void> {
    if (this.nativeCoordinatorState === 'idle') {
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      let settled = false;
      const done = () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        this.nativeIdleWaiters = this.nativeIdleWaiters.filter(w => w !== done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.nativeIdleWaiters.push(done);
    });
  }

  private endOnDemandSession(reason: string): void {
    if (!this.onDemandRide) {
      return;
    }
    this.activatingTurn = false;
    this.stopCapture();
    voiceSession.endTurn(reason);
    voiceModeStore.setCoordinatorState('idle', null);
  }

  private beginRide(session: number) {
    const reason = 'honda-voice';
    modelStore.disableAutoRelease(reason);
    voiceModeStore.disableAutoRelease(reason);
    voiceModeStore.setRide('warming');
    this.onDemandRide = voiceSession.supported;
    if (!this.onDemandRide) {
      hondaBTU.setRideActive(true);
    } else {
      this.offSessionState = voiceSession.observe(snapshot => {
        this.nativeCoordinatorState = snapshot.state;
        if (snapshot.state === 'idle' && this.nativeIdleWaiters.length > 0) {
          const waiters = this.nativeIdleWaiters.splice(0);
          waiters.forEach(w => w());
        }
        if (this.session === session) {
          voiceModeStore.setCoordinatorState(snapshot.state, snapshot.pipeline);
          vtrace('session.state', {
            state: snapshot.state,
            pipeline: snapshot.pipeline,
            r: snapshot.reason,
            in: snapshot.inputs.join(','),
            out: snapshot.outputs.join(','),
          });
        }
      });
      this.offSessionInterruption = voiceSession.onInterruption(why => {
        if (this.session === session && this.open) {
          vtrace('session.interruption', {why});
          this.handleEntInterruption();
        }
      });
    }
    const offState = hondaBTU.observe(info => {
      if (
        this.session === session &&
        (!info.allowTap || info.state !== 'Ready')
      ) {
        this.exit('bike_disconnected');
      }
    });
    this.releaseRide = () => {
      offState();
      this.offSessionState?.();
      this.offSessionState = null;
      this.offSessionInterruption?.();
      this.offSessionInterruption = null;
      if (this.onDemandRide) {
        voiceSession.endTurn('ride_exit');
      } else {
        hondaBTU.setRideActive(false);
      }
      this.onDemandRide = false;
      this.rideConversationActive = false;
      this.activatingTurn = false;
      this.nativeCoordinatorState = 'idle';
      this.nativeIdleWaiters.splice(0).forEach(w => w());
      voiceModeStore.setCoordinatorState('idle', null);
      modelStore.enableAutoRelease(reason);
      voiceModeStore.enableAutoRelease(reason);
      voiceModeStore.setRide('off');
    };
  }

  private handleEntInterruption(): void {
    this.clearPendingEnt();
    this.clearEndpointTimer();
    this.rideConversationActive = false;
    this.activatingTurn = false;
    this.stopCapture();
    if (this.turn) {
      this.turn.interrupt();
    }
    voiceModeStore.setCoordinatorState('idle', null);
    if (this.open && this.releaseRide) {
      voiceModeStore.setRide('waiting');
    }
  }

  /** The chat screen is mounted: sessions may start. */
  attach(): void {
    this.disposed = false;
  }

  /** The chat screen is gone: end any session and start no other until attached. */
  dispose(): void {
    this.disposed = true;
    this.exit('dispose');
  }

  exit(reason: string): Promise<void> {
    if (!this.open) {
      return this.exiting ?? Promise.resolve();
    }
    this.open = false;
    this.clearPendingEnt();
    this.rideConversationActive = false;
    this.session++;
    this.micRetried = false;
    this.pausedByInterruption = false;
    this.offEnt?.();
    this.offEnt = null;
    this.setPhase('closed', reason);
    this.stopCapture();
    this.releaseRide?.();
    this.releaseRide = null;
    const turn = this.turn;
    this.turn = null;
    this.exiting = (async () => {
      try {
        if (turn) {
          vtrace('interrupt', {src: 'exit'});
          await turn.interrupt();
        }
      } catch (err) {
        console.warn('[voiceMode] interrupt on exit failed:', err);
      }
      ttsStore.setVoiceOutputActive(false);
      try {
        // Freeing the models blocks the JS thread; let a scroll start first.
        await new Promise<void>(resolve =>
          requestIdleCallback(() => resolve()),
        );
        await this.engine.release();
      } catch (err) {
        console.warn('[voiceMode] release failed:', err);
      }
      this.releaseAwake?.();
      this.releaseAwake = null;
    })();
    return this.exiting;
  }

  tapCloud(): void {
    const phase = voiceModeStore.phase;
    vtrace('tap', {phase, speech: this.endpointer.hasSpeech});
    if (this.pausedByInterruption) {
      this.resumeAfterInterruption('tap');
    } else if (phase === 'listening' && this.endpointer.tap()) {
      this.endUtterance(this.session, 'tap');
    } else if (
      phase === 'transcribing' ||
      phase === 'thinking' ||
      phase === 'speaking'
    ) {
      vtrace('interrupt', {src: 'tap', phase, turn: !!this.turn});
      this.turn?.interrupt();
    }
  }

  toggleMute(): void {
    if (this.releaseRide) {
      this.exit('ride_mute');
      return;
    }
    const muted = !voiceModeStore.micMuted;
    voiceModeStore.setMicMuted(muted);
    this.pausedByInterruption = false;
    if (voiceModeStore.phase !== 'listening') {
      return;
    }
    if (muted) {
      this.stopCapture();
    } else {
      this.micRetried = false;
      this.startCapture(this.session);
    }
  }

  onAppStateChange(
    previous: string | null | undefined,
    next: AppStateStatus,
  ): void {
    if (!this.open) {
      return;
    }
    if (this.releaseRide) {
      if (
        !this.onDemandRide &&
        next === 'background' &&
        voiceModeStore.ride === 'warming'
      ) {
        this.exit('ride_not_ready');
      }
      return;
    }
    if (next === 'background') {
      // Keep voice mode alive while locked when voice auto-offload is paused
      // (either user disabled it or BLE polling is active) for pocket riding.
      if (voiceModeStore.isVoiceAutoReleaseEnabled) {
        this.exit('background');
      }
    } else if (next === 'active' && this.pausedByInterruption) {
      this.resumeAfterInterruption('foreground');
    } else if (
      next === 'active' &&
      previous === 'inactive' &&
      voiceModeStore.phase === 'listening'
    ) {
      vtrace('mic.restart', {why: 'foreground'});
      this.stopCapture();
      this.startCapture(this.session);
    }
  }

  /**
   * A call, alarm or Siri took the audio session: stop the mic and any turn,
   * and show the mic as off until `ended`, a cloud tap, the app becoming
   * active, or unmute. `ended` may never come (Android holds focus only while
   * speech plays; iOS skips it after Siri and often after a call), and the
   * session holding it can last minutes, so no watchdog runs meanwhile.
   */
  onAudioInterruption({type}: AudioInterruptionProps): void {
    vtrace('audio.int', {type, open: this.open, phase: voiceModeStore.phase});
    if (!this.open) {
      return;
    }
    if (this.releaseRide) {
      if (type === 'began') {
        if (this.onDemandRide) {
          this.handleEntInterruption();
        } else {
          this.exit('ride_interrupted');
        }
      }
      return;
    }
    if (type === 'began') {
      this.stopCapture();
      if (this.turn) {
        vtrace('interrupt', {src: 'audio_interruption'});
        this.turn.interrupt();
      }
      if (
        (this.turn ||
          voiceModeStore.phase === 'listening' ||
          voiceModeStore.phase === 'starting') &&
        !voiceModeStore.micMuted
      ) {
        this.pausedByInterruption = true;
        voiceModeStore.setMicMuted(true);
      }
      return;
    }
    if (this.pausedByInterruption) {
      this.resumeAfterInterruption('interruption_ended');
    } else if (voiceModeStore.phase === 'listening') {
      vtrace('mic.restart', {why: 'interruption_ended'});
      this.stopCapture();
      this.startCapture(this.session);
    }
  }

  private resumeAfterInterruption(why: string): void {
    vtrace('mic.restart', {why});
    this.pausedByInterruption = false;
    this.micRetried = false;
    voiceModeStore.setMicMuted(false);
    this.stopCapture();
    this.startCapture(this.session);
  }

  private setPhase(phase: VoicePhase, reason: string): void {
    vtrace('phase', {to: phase, from: voiceModeStore.phase, r: reason});
    voiceModeStore.setPhase(phase);
  }

  private isListening(session: number): boolean {
    return (
      session === this.session &&
      voiceModeStore.phase === 'listening' &&
      !voiceModeStore.micMuted
    );
  }

  /** No audio since the mic started: restart it once, then give up. */
  private watchMic(session: number): void {
    this.clearMicWatchdog();
    vtrace('mic.watch');
    this.micWatchdog = setTimeout(() => {
      this.micWatchdog = null;
      if (session !== this.session) {
        return;
      }
      vtrace('mic.watch.fire', {retried: this.micRetried});
      if (this.micRetried) {
        console.warn('[voiceMode] microphone delivered no audio');
        warn(uiStore.l10n.voiceMode.micFailed);
        this.exit('mic_silent');
        return;
      }
      this.micRetried = true;
      this.stopCapture();
      this.startCapture(session);
    }, VOICE_MIC_WATCHDOG_MS);
  }

  private async startCapture(session: number): Promise<void> {
    while (this.micStarting) {
      await this.micStarting;
    }
    const starting = this.openMic(session);
    this.micStarting = starting;
    try {
      await starting;
    } finally {
      if (this.micStarting === starting) {
        this.micStarting = null;
      }
    }
  }

  private async openMic(session: number): Promise<void> {
    if (!this.isListening(session) || this.listener) {
      return;
    }
    await this.captureSettled;
    if (!this.isListening(session) || this.listener) {
      return;
    }
    try {
      await AudioRecord.init({
        sampleRate: ASR_SAMPLE_RATE,
        channels: ASR_CHANNELS,
        bitsPerSample: ASR_BITS_PER_SAMPLE,
        bufferSize: ASR_CHUNK_BYTES,
        wavFile: '',
      });
      if (!this.isListening(session) || this.listener) {
        return;
      }
      this.endpointer.reset();
      let first = true;
      const listener = AudioRecord.on('data', (chunk: string) => {
        if (this.listener !== listener || !chunk) {
          return;
        }
        if (first) {
          first = false;
          traceRoute();
        }
        this.clearMicWatchdog();
        this.micRetried = false;
        if (this.releaseRide) {
          // Keep the foreground audio queue running. Drop standby and reply
          // audio before decoding, buffering or handing it to Whisper.
          if (voiceModeStore.ride === 'warming') {
            voiceModeStore.setRide('waiting');
          }
          if (!this.isListening(session) || voiceModeStore.ride !== 'command') {
            return;
          }
          if (
            this.commandDeadline > 0 &&
            Date.now() >= this.commandDeadline &&
            !this.endpointer.hasSpeech
          ) {
            this.expireCommand();
            return;
          }
        }
        this.lastAudio = Date.now();
        if (
          this.endpointer.push(
            toByteArray(chunk),
            hasRunningEngine(this.lastAudio),
          ) === 'endpoint'
        ) {
          this.endUtterance(session, 'auto');
        } else if (this.endpointer.hasSpeech && !this.speechDeadline) {
          this.clearEndpointTimer();
          this.speechDeadline = this.lastAudio + ASR_MAX_SEGMENT_MS;
          this.watchEndpoint(session);
        }
      });
      this.listener = listener;
      AudioRecord.start();
      vtrace('mic.open');
      this.watchMic(session);
    } catch (err) {
      console.warn('[voiceMode] microphone failed:', err);
      vtrace('mic.fail', {err: String(err)});
      if (session === this.session) {
        warn(uiStore.l10n.voiceMode.micFailed);
        this.exit('mic_failed');
      }
    }
  }

  private clearEndpointTimer() {
    if (this.endpointTimer !== null) {
      clearTimeout(this.endpointTimer);
      this.endpointTimer = null;
    }
    this.speechDeadline = 0;
  }

  private expireCommand(reason = 'noSpeech') {
    this.clearEndpointTimer();
    this.endpointer.trace(reason);
    this.endpointer.reset();
    if (this.onDemandRide) {
      this.endOnDemandSession(reason);
    }
    voiceModeStore.setRide('waiting');
  }

  // The audio cap cannot advance when callbacks stop. Recheck the last
  // arrival on wake instead of scheduling a timer for every PCM frame.
  private watchEndpoint(session: number) {
    const deadline = this.speechDeadline
      ? Math.min(this.speechDeadline, this.lastAudio + VOICE_MIC_WATCHDOG_MS)
      : this.commandDeadline;
    this.endpointTimer = setTimeout(
      () => {
        this.endpointTimer = null;
        if (!this.isListening(session)) {
          return;
        }
        if (!this.endpointer.hasSpeech) {
          this.expireCommand();
        } else if (Date.now() >= this.speechDeadline) {
          this.endUtterance(session, 'wall');
        } else if (Date.now() - this.lastAudio >= VOICE_MIC_WATCHDOG_MS) {
          this.endUtterance(session, 'stall');
        } else {
          this.watchEndpoint(session);
        }
      },
      Math.max(0, deadline - Date.now()),
    );
  }

  private clearMicWatchdog(): void {
    if (this.micWatchdog) {
      vtrace('mic.watch.clear');
      clearTimeout(this.micWatchdog);
      this.micWatchdog = null;
    }
  }

  private stopCapture(): void {
    this.clearEndpointTimer();
    this.endpointer.trace('stop');
    this.clearMicWatchdog();
    this.endpointer.reset();
    if (!this.listener) {
      return;
    }
    this.listener.remove();
    this.listener = null;
    vtrace('mic.close');
    Promise.resolve(AudioRecord.stop()).catch(() => {});
    this.holdMic(VOICE_CAPTURE_SETTLE_MS);
  }

  /** The next mic start waits at least `ms` from now. */
  private holdMic(ms: number): void {
    const held = new Promise<void>(resolve => setTimeout(resolve, ms));
    this.captureSettled = Promise.all([this.captureSettled, held]).then(
      () => {},
    );
  }

  private endUtterance(
    session: number,
    by: 'auto' | 'tap' | 'stall' | 'wall',
  ): void {
    this.clearEndpointTimer();
    if (by !== 'auto') {
      this.endpointer.trace(by);
    }
    vtrace('utt.end', {by, voicedMs: this.endpointer.voicedMs});
    const utterance = this.endpointer.take();
    if (this.releaseRide && !this.onDemandRide) {
      voiceModeStore.setRide('waiting');
    } else {
      this.stopCapture();
    }
    this.setPhase('transcribing', by);
    if (this.onDemandRide) {
      voiceSession.setPhase('thinking');
    }
    const current = () => session === this.session;
    const turn = this.engine.runTurn(utterance, this.turnPort, {
      transcribed: () => current() && this.setPhase('thinking', 'transcribed'),
      beforeSpeak: this.onDemandRide
        ? async () => {
            if (current()) {
              await voiceSession.prepareForTTS();
            }
          }
        : undefined,
      speechStarted: () => {
        if (current()) {
          this.setPhase('speaking', 'speech_started');
          if (this.onDemandRide) {
            voiceSession.setPhase('speaking');
          }
        }
      },
    });
    this.turn = turn;
    turn.done
      .catch((): VoiceTurnOutcome => 'reply_failed')
      .then(outcome => {
        vtrace('turn.done', {outcome, current: current()});
        if (!current()) {
          return;
        }
        this.turn = null;
        this.setPhase('listening', outcome);
        const error = FAILURES[outcome];
        if (error) {
          voiceModeStore.setLastError(error);
        }
        if (this.releaseRide) {
          if (this.rideConversationActive) {
            // Continuous multi-turn Ride Voice: stay in the same conversation
            // and keep listening until the rider presses ENT again.
            this.endpointer.reset();
            this.commandDeadline = 0;
            if (this.onDemandRide) {
              const needsReopenForMic =
                voiceModeStore.activeAudioPipeline === 'directDocked' &&
                voiceModeStore.useA2DPForDockedTTS;
              if (needsReopenForMic) {
                voiceSession.endTurn('next_turn');
                this.beginOnDemandTurn(session, false);
              } else {
                voiceModeStore.setRide('command');
                voiceModeStore.setCoordinatorState(
                  'listening',
                  voiceModeStore.activeAudioPipeline,
                );
                voiceSession.setPhase('listening');
                this.startCapture(session);
              }
            } else {
              voiceModeStore.setRide('command');
            }
          } else {
            if (this.onDemandRide) {
              this.endOnDemandSession(outcome);
            }
            voiceModeStore.setRide('waiting');
          }
        } else {
          this.startCapture(session);
        }
      });
  }
}

/**
 * The single controller of a hands-free voice session in chat, mounted once
 * per chat screen. It alone writes the session phase, mute and error.
 */
export function useVoiceMode({
  port,
  engine,
}: {
  port: VoiceTurnPort;
  engine?: VoiceEngine;
}) {
  const [sheet, setSheet] = useState<VoiceModeSheet>(null);
  const [controller] = useState(
    () =>
      new VoiceModeController(
        engine ?? new CascadeVoiceEngine(),
        port,
        setSheet,
      ),
  );
  controller.port = port;

  useEffect(() => {
    controller.attach();
    const interruptions = onAudioInterruption(event =>
      controller.onAudioInterruption(event),
    );
    let appState = AppState.currentState;
    const subscription = AppState.addEventListener(
      'change',
      (next: AppStateStatus) => {
        const previous = appState;
        appState = next;
        vtrace('app', {from: previous, to: next});
        controller.onAppStateChange(previous, next);
      },
    );
    const disposeChatWatch = reaction(
      () => [
        chatSessionStore.activeSessionId,
        modelStore.activeModelId,
        modelStore.contextId,
      ],
      (
        [sessionId, modelId, contextId],
        [prevSessionId, prevModelId, prevContextId],
      ) => {
        const sessionCreatedBySend =
          prevSessionId == null &&
          sessionId != null &&
          modelId === prevModelId &&
          contextId === prevContextId &&
          controller.isCreatingChat;
        const resetByRide =
          sessionId == null &&
          modelId === prevModelId &&
          contextId === prevContextId &&
          controller.isResettingForRide;
        if (!sessionCreatedBySend && !resetByRide) {
          controller.exit('chat_changed');
        }
      },
      {equals: comparer.structural},
    );
    return () => {
      interruptions.remove();
      subscription.remove();
      disposeChatWatch();
      controller.dispose();
    };
  }, [controller]);

  useFocusEffect(
    useCallback(() => {
      controller.focused = true;
      return () => {
        controller.focused = false;
        setSheet(current => (current?.kind === 'teaser' ? null : current));
        controller.exit('blur');
      };
    }, [controller]),
  );

  const continueAnyway = useCallback(async () => {
    if (sheet?.kind === 'memory' && sheet.fit.status === 'tight') {
      await controller.continueAnyway(sheet.fit.sttTier);
    }
  }, [controller, sheet]);

  return {
    requestEntry: useCallback(
      (actions: VoiceEntryActions) => controller.requestEntry(actions),
      [controller],
    ),
    getPlus: useCallback(() => controller.getPlus(), [controller]),
    keepTyping: useCallback(() => controller.keepTyping(), [controller]),
    sheet,
    setupDone: useCallback(() => controller.setupDone(), [controller]),
    continueAnyway,
    chooseSmallerModel: useCallback(
      () => controller.chooseSmallerModel(),
      [controller],
    ),
    dismissSheet: useCallback(
      (kind: NonNullable<VoiceModeSheet>['kind']) =>
        setSheet(current => (current?.kind === kind ? null : current)),
      [],
    ),
    tapCloud: useCallback(() => controller.tapCloud(), [controller]),
    toggleMute: useCallback(() => controller.toggleMute(), [controller]),
    end: useCallback(() => controller.exit('end'), [controller]),
  };
}
