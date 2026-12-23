import {makeAutoObservable, runInAction} from 'mobx';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {initLlama, type LlamaContext} from 'llama.rn';

import {
  getDevicePowerState,
  isThermallyConstrained,
  type PowerStateSnapshot,
} from '../native/powerState';
import {
  formatRecentRidesSummary,
  isSimplePastRidesSummaryQuery,
  parseRequestedPastRidesLimit,
  tryDeterministicRideAnswer,
} from '../telemetry/deterministicIntent';
import {queryRecentRidesFromDb} from '../telemetry/rideDatabase';
import {appendPowerTelemetry} from '../telemetry/powerTelemetryLog';
import {formatLiveSnapshotForPrompt} from '../telemetry/rollingAggregator';
import {telemetryStore} from '../telemetry/TelemetryStore';
import type {Model} from '../utils/types';
import {modelStore} from './ModelStore';

export type RouterStrategy =
  | 'single-swap'
  | 'dual-resident'
  | 'force-350m'
  | 'force-1.7b';

export type ModelTier = 'deterministic' | '350m' | '1.7b' | 'custom';

export type ModelSlotKind = 'fast' | 'smart';

export interface RouteDecision {
  tier: ModelTier;
  model: Model | null;
  reason: string;
  deterministicText?: string;
}

const STORAGE_KEY = 'neurotorq.routerSettings.v1';

/** Parameter-size threshold separating Fast (<= 1B) and Smart (> 1B) slots. */
const FAST_SLOT_MAX_PARAMS = 1_100_000_000;

export function classifyModelSlot(model: Model): ModelSlotKind {
  if (typeof model.params === 'number' && model.params > 0) {
    return model.params <= FAST_SLOT_MAX_PARAMS ? 'fast' : 'smart';
  }
  const haystack = `${model.id} ${model.name} ${model.filename}`.toLowerCase();
  if (/\b(230m|250m|350m|450m|500m|600m|700m|800m|0\.5b|0\.6b|0\.8b|1b)\b/.test(haystack)) {
    return 'fast';
  }
  return 'smart';
}

const HEAVY_REASONING_REGEX =
  /\b(why|explain|compare|trend|analyze|diagnos|cause|problem|weird|stutter|knock|overheat|last ride|past rides|history|over time|recommend|tune|efficiency tip)\b/i;

/**
 * Single source of truth for model slot assignments, dual-resident / swap
 * lifecycle, loading state, and power-balanced routing across BOTH the
 * Models tab and the Chat "Models & Router" sheet.
 */
class ModelSwitcherStore {
  strategy: RouterStrategy = 'single-swap';
  deterministicFastPathEnabled = true;
  thermalAutoDownshift = true;
  injectLiveTelemetrySnapshot = true;

  tinyModelId: string | null = null;
  mainModelId: string | null = null;

  tinyContext: LlamaContext | null = null;
  tinyLoadedModelId: string | null = null;
  isTinyContextLoading = false;
  tinyLoadingModelId: string | null = null;

  lastTier: ModelTier | null = null;
  lastReason = 'Ready';
  lastSwapMs = 0;
  lastPowerState: PowerStateSnapshot | null = null;

  constructor() {
    makeAutoObservable<this, 'tinyContext'>(this, {
      tinyContext: false,
    });
    this.hydrate().catch(() => {});
  }

  private async hydrate(): Promise<void> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw);
      runInAction(() => {
        if (
          parsed.strategy === 'single-swap' ||
          parsed.strategy === 'dual-resident' ||
          parsed.strategy === 'force-350m' ||
          parsed.strategy === 'force-1.7b'
        ) {
          this.strategy = parsed.strategy;
        }
        if (typeof parsed.deterministicFastPathEnabled === 'boolean') {
          this.deterministicFastPathEnabled =
            parsed.deterministicFastPathEnabled;
        }
        if (typeof parsed.thermalAutoDownshift === 'boolean') {
          this.thermalAutoDownshift = parsed.thermalAutoDownshift;
        }
        if (typeof parsed.injectLiveTelemetrySnapshot === 'boolean') {
          this.injectLiveTelemetrySnapshot =
            parsed.injectLiveTelemetrySnapshot;
        }
        if (typeof parsed.tinyModelId === 'string') {
          this.tinyModelId = parsed.tinyModelId;
        }
        if (typeof parsed.mainModelId === 'string') {
          this.mainModelId = parsed.mainModelId;
        }
      });
    } catch {
      // Keep defaults
    }
  }

  private persist(): void {
    AsyncStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        strategy: this.strategy,
        deterministicFastPathEnabled: this.deterministicFastPathEnabled,
        thermalAutoDownshift: this.thermalAutoDownshift,
        injectLiveTelemetrySnapshot: this.injectLiveTelemetrySnapshot,
        tinyModelId: this.tinyModelId,
        mainModelId: this.mainModelId,
      }),
    ).catch(() => {});
  }

  /** Filtered downloaded candidates for Fast (<=1B) slot. */
  get fastCandidates(): Model[] {
    return modelStore.availableModels.filter(
      m => m.isDownloaded && classifyModelSlot(m) === 'fast',
    );
  }

  /** Filtered downloaded candidates for Smart (>1B) slot. */
  get smartCandidates(): Model[] {
    return modelStore.availableModels.filter(
      m => m.isDownloaded && classifyModelSlot(m) === 'smart',
    );
  }

  get resolvedTinyModel(): Model | null {
    const candidates = this.fastCandidates;
    if (this.tinyModelId) {
      const explicit = candidates.find(m => m.id === this.tinyModelId);
      if (explicit) {
        return explicit;
      }
    }
    return candidates[0] ?? null;
  }

  get resolvedMainModel(): Model | null {
    const candidates = this.smartCandidates;
    if (this.mainModelId) {
      const explicit = candidates.find(m => m.id === this.mainModelId);
      if (explicit) {
        return explicit;
      }
    }
    if (
      modelStore.activeModel &&
      classifyModelSlot(modelStore.activeModel) === 'smart'
    ) {
      return modelStore.activeModel;
    }
    return candidates[0] ?? null;
  }

  isTinyLoaded(modelId?: string): boolean {
    if (!this.tinyContext || !this.tinyLoadedModelId) {
      return false;
    }
    return modelId ? this.tinyLoadedModelId === modelId : true;
  }

  isMainLoaded(modelId?: string): boolean {
    if (!modelStore.context || !modelStore.activeModelId) {
      return false;
    }
    return modelId ? modelStore.activeModelId === modelId : true;
  }

  /** True if the model is resident in EITHER tinyContext OR mainContext. */
  isModelLoaded(modelId: string): boolean {
    return this.isTinyLoaded(modelId) || this.isMainLoaded(modelId);
  }

  /** True if the model is actively initializing in EITHER slot. */
  isModelLoading(modelId: string): boolean {
    return (
      (this.isTinyContextLoading && this.tinyLoadingModelId === modelId) ||
      (modelStore.isContextLoading && modelStore.loadingModel?.id === modelId)
    );
  }

  getModelSlotRole(modelId: string): ModelSlotKind | null {
    if (this.resolvedTinyModel?.id === modelId) {
      return 'fast';
    }
    if (this.resolvedMainModel?.id === modelId) {
      return 'smart';
    }
    return null;
  }

  get hasDualModelsDownloaded(): boolean {
    return Boolean(this.resolvedTinyModel && this.resolvedMainModel);
  }

  get liveTelemetrySuffix(): string | null {
    if (!this.injectLiveTelemetrySnapshot) {
      return null;
    }
    return formatLiveSnapshotForPrompt(telemetryStore.liveSnapshot);
  }

  async setStrategy(next: RouterStrategy): Promise<void> {
    this.strategy = next;
    this.persist();

    // Switching to Swap or Force 1.7B always releases resident tinyContext
    // immediately so RAM reflects the selected mode truthfully.
    if (next === 'single-swap' || next === 'force-1.7b') {
      if (this.tinyContext) {
        await this.releaseTinyContext();
      }
      return;
    }

    // Switching to Force 350M keeps only a fast model loaded.
    if (next === 'force-350m') {
      if (this.tinyContext) {
        await this.releaseTinyContext();
      }
      if (
        modelStore.activeModel &&
        classifyModelSlot(modelStore.activeModel) !== 'fast'
      ) {
        await modelStore.releaseContext(true);
      }
    }
  }

  setDeterministicFastPath(enabled: boolean): void {
    this.deterministicFastPathEnabled = enabled;
    this.persist();
  }

  setThermalAutoDownshift(enabled: boolean): void {
    this.thermalAutoDownshift = enabled;
    this.persist();
  }

  setInjectLiveTelemetrySnapshot(enabled: boolean): void {
    this.injectLiveTelemetrySnapshot = enabled;
    this.persist();
  }

  /** Assigns a <=1B model to the Fast slot (loads immediately if desired). */
  async setTinyModelId(modelId: string, loadNow = false): Promise<void> {
    this.tinyModelId = modelId;
    this.persist();
    if (this.tinyContext && this.tinyLoadedModelId !== modelId) {
      await this.releaseTinyContext();
    }
    if (loadNow) {
      if (this.strategy === 'dual-resident') {
        await this.ensureTinyContextLoaded();
      } else {
        const target = modelStore.availableModels.find(m => m.id === modelId);
        if (target) {
          await modelStore.initContext(target);
        }
      }
    }
  }

  /** Assigns a >1B model to the Smart slot (loads immediately if desired). */
  async setMainModelId(modelId: string, loadNow = false): Promise<void> {
    this.mainModelId = modelId;
    this.persist();
    if (loadNow) {
      const target = modelStore.availableModels.find(m => m.id === modelId);
      if (target) {
        await modelStore.initContext(target);
      }
    }
  }

  /**
   * Unified Load button handler shared by ModelsScreen ModelCard AND
   * Chat "Models & Router" sheet so both surfaces stay 100% in sync.
   */
  async loadModelCard(model: Model): Promise<void> {
    const slot = classifyModelSlot(model);
    if (this.strategy === 'dual-resident') {
      if (slot === 'fast') {
        await this.setTinyModelId(model.id, true);
      } else {
        await this.setMainModelId(model.id, true);
      }
      return;
    }

    if (slot === 'fast') {
      this.tinyModelId = model.id;
    } else {
      this.mainModelId = model.id;
    }
    this.persist();
    await modelStore.initContext(model);
  }

  /** Unified Offload handler shared by ModelsScreen and Chat sheet. */
  async unloadModelCard(model: Model): Promise<void> {
    if (this.isTinyLoaded(model.id)) {
      await this.releaseTinyContext();
    }
    if (this.isMainLoaded(model.id)) {
      await modelStore.manualReleaseContext();
    }
  }

  async loadBothDualSlots(): Promise<void> {
    const tiny = this.resolvedTinyModel;
    const main = this.resolvedMainModel;
    if (main && !this.isMainLoaded(main.id)) {
      await modelStore.initContext(main);
    }
    if (tiny && !this.isTinyLoaded(tiny.id)) {
      await this.ensureTinyContextLoaded();
    }
  }

  async refreshPowerState(): Promise<PowerStateSnapshot> {
    const state = await getDevicePowerState();
    runInAction(() => {
      this.lastPowerState = state;
    });
    return state;
  }

  async routeQuery(userText: string): Promise<RouteDecision> {
    const normalized = userText
      .trim()
      .toLowerCase()
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[?.!,;:]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // App-level power mode voice commands (0 LLM power).
    if (
      /\b(turn on|enable|activate|switch to)\s+(low power|eco|battery saver)\s*(mode)?\b/.test(
        normalized,
      ) ||
      /^(low power|eco) mode on$/.test(normalized)
    ) {
      await this.setStrategy('force-350m');
      runInAction(() => {
        this.lastTier = 'deterministic';
        this.lastReason = 'app-control:low-power-on';
        this.lastSwapMs = 0;
      });
      return {
        tier: 'deterministic',
        model: null,
        reason: 'app-control:low-power-on',
        deterministicText: 'Low power mode enabled. Routing queries to the fast model.',
      };
    }

    if (
      /\b(turn off|disable|deactivate|exit)\s+(low power|eco|battery saver)\s*(mode)?\b/.test(
        normalized,
      ) ||
      /^(low power|eco) mode off$/.test(normalized)
    ) {
      await this.setStrategy('single-swap');
      runInAction(() => {
        this.lastTier = 'deterministic';
        this.lastReason = 'app-control:low-power-off';
        this.lastSwapMs = 0;
      });
      return {
        tier: 'deterministic',
        model: null,
        reason: 'app-control:low-power-off',
        deterministicText: 'Low power mode disabled. Automatic model routing is back on.',
      };
    }

    const power = await this.refreshPowerState();
    const constrained =
      this.thermalAutoDownshift && isThermallyConstrained(power);

    if (this.deterministicFastPathEnabled) {
      if (isSimplePastRidesSummaryQuery(userText)) {
        const limit = parseRequestedPastRidesLimit(userText) ?? 5;
        const rides = await queryRecentRidesFromDb(limit);
        runInAction(() => {
          this.lastTier = 'deterministic';
          this.lastReason = `fast-path:past_rides(${rides.length})`;
          this.lastSwapMs = 0;
        });
        return {
          tier: 'deterministic',
          model: null,
          reason: `fast-path:past_rides(${rides.length})`,
          deterministicText: formatRecentRidesSummary(rides),
        };
      }

      const hit = tryDeterministicRideAnswer(
        userText,
        telemetryStore.liveSnapshot,
      );
      if (hit) {
        runInAction(() => {
          this.lastTier = 'deterministic';
          this.lastReason = `fast-path:${hit.intent}`;
          this.lastSwapMs = 0;
        });
        return {
          tier: 'deterministic',
          model: null,
          reason: `fast-path:${hit.intent}`,
          deterministicText: hit.text,
        };
      }
    }

    const tiny = this.resolvedTinyModel;
    const main = this.resolvedMainModel;

    if (this.strategy === 'force-350m' && tiny) {
      return {tier: '350m', model: tiny, reason: 'forced-350m'};
    }
    if (this.strategy === 'force-1.7b' && main) {
      if (constrained && tiny) {
        return {
          tier: '350m',
          model: tiny,
          reason: `thermal-downshift(${power.thermalState})`,
        };
      }
      return {tier: '1.7b', model: main, reason: 'forced-1.7b'};
    }

    if (constrained && tiny) {
      return {
        tier: '350m',
        model: tiny,
        reason: `power-guard(${power.thermalState}${power.lowPowerMode ? '/LPM' : ''})`,
      };
    }

    const needsHeavy =
      userText.length > 90 || HEAVY_REASONING_REGEX.test(userText);

    if (needsHeavy && main) {
      return {tier: '1.7b', model: main, reason: 'reasoning-escalation'};
    }
    if (tiny) {
      return {tier: '350m', model: tiny, reason: 'light-default'};
    }
    return {
      tier: main ? '1.7b' : 'custom',
      model: main ?? modelStore.activeModel ?? null,
      reason: 'fallback-active',
    };
  }

  async prepareModelForDecision(decision: RouteDecision): Promise<{
    swapMs: number;
    useTinyContext: boolean;
  }> {
    if (!decision.model) {
      return {swapMs: 0, useTinyContext: false};
    }
    const t0 = Date.now();
    let useTinyContext = false;

    if (this.strategy === 'dual-resident' && decision.tier === '350m') {
      await this.ensureTinyContextLoaded();
      useTinyContext = Boolean(this.tinyContext);
    } else if (modelStore.activeModelId !== decision.model.id) {
      await modelStore.initContext(decision.model);
    }

    const swapMs = Date.now() - t0;
    runInAction(() => {
      this.lastTier = decision.tier;
      this.lastReason = decision.reason;
      this.lastSwapMs = swapMs;
    });
    return {swapMs, useTinyContext};
  }

  async ensureTinyContextLoaded(): Promise<void> {
    const tiny = this.resolvedTinyModel;
    if (!tiny) {
      return;
    }
    if (
      this.tinyContext &&
      this.tinyLoadedModelId === tiny.id
    ) {
      return;
    }
    if (this.isTinyContextLoading) {
      return;
    }
    if (this.tinyContext) {
      await this.releaseTinyContext();
    }
    runInAction(() => {
      this.isTinyContextLoading = true;
      this.tinyLoadingModelId = tiny.id;
    });
    try {
      const fullPath = await modelStore.getModelFullPath(tiny);
      const ctx = await initLlama({
        model: fullPath,
        n_ctx: 1024,
        n_gpu_layers: 99,
        use_mmap: true,
        use_mlock: false,
      });
      runInAction(() => {
        this.tinyContext = ctx;
        this.tinyLoadedModelId = tiny.id;
      });
    } catch (err) {
      console.warn('[ModelSwitcher] Failed to init resident 350M:', err);
    } finally {
      runInAction(() => {
        this.isTinyContextLoading = false;
        this.tinyLoadingModelId = null;
      });
    }
  }

  async releaseTinyContext(): Promise<void> {
    const ctx = this.tinyContext;
    runInAction(() => {
      this.tinyContext = null;
      this.tinyLoadedModelId = null;
    });
    if (ctx) {
      await ctx.release().catch(() => {});
    }
  }

  async logTurnMetrics(params: {
    tier: ModelTier;
    modelId: string;
    reason: string;
    swapMs: number;
    ttftMs: number | null;
    totalMs: number;
    promptTokens: number | null;
    completionTokens: number | null;
  }): Promise<void> {
    const power = this.lastPowerState ?? (await this.refreshPowerState());
    const tokPerSec =
      params.completionTokens && params.totalMs > 0
        ? Math.round((params.completionTokens / (params.totalMs / 1000)) * 10) /
          10
        : null;
    await appendPowerTelemetry({
      timestampMs: Date.now(),
      routerMode: this.strategy,
      modelId: params.modelId,
      tier: params.tier,
      reason: params.reason,
      swapMs: params.swapMs,
      ttftMs: params.ttftMs,
      totalMs: params.totalMs,
      promptTokens: params.promptTokens,
      completionTokens: params.completionTokens,
      tokPerSec,
      thermalState: power.thermalState,
      lowPowerMode: power.lowPowerMode,
      batteryLevel: power.batteryLevel,
      bleConnected: Boolean(telemetryStore.connectedDeviceId),
      recording: telemetryStore.isRecording,
    });
  }
}

export const modelSwitcherStore = new ModelSwitcherStore();
