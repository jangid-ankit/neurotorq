import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { BleManagerTransport } from './src/bluetooth/BleManagerTransport';
import {
  prefersWriteWithoutResponse,
  selectObdUartEndpoints,
} from './src/bluetooth/gattDiscovery';
import {
  BleAdapterState,
  CharacteristicInfo,
  DiscoveredDevice,
  GattProfile,
  UartEndpoints,
} from './src/bluetooth/types';
import { setKeepScreenAwake } from './src/native/keepAwake';
import { Elm327Client } from './src/obd/elm327Client';
import {
  chunkPids,
  formatMultiPidHex,
  formatPidHex,
  getPidMeta,
  hasKnownByteCount,
} from './src/obd/pids';
import { DecodedPidValue, ElmInitReport, PidMetricSnapshot } from './src/obd/types';
import { RideCsvRow, RideSummary } from './src/telemetry/csvFormat';
import {
  DEFAULT_FUEL_TANK,
  estimateFuelRate,
  FuelTankState,
  integrateDistanceKm,
  integrateFuelUsedL,
} from './src/telemetry/fuelEstimator';
import {
  appendRideRows,
  createRideFile,
  deleteRide,
  loadAppState,
  loadRidesIndex,
  saveAppState,
  SavedAdapterInfo,
  shareRideCsv,
  upsertRideSummary,
} from './src/telemetry/rideStorage';
import {
  computeRollingHz,
  createInitialMetrics,
  sortSupportedPids,
  updateMetricSample,
} from './src/telemetry/telemetryProfiler';
import {
  createDefaultPidModes,
  DEFAULT_INTER_CMD_DELAY_MS,
  estimateSweepHz,
  getSlowIntervalMs,
  HealthCheckSnapshot,
  MAX_PIDS_PER_BATCH,
  parseMonitorStatusHex,
  PidPollMode,
} from './src/telemetry/tieredPoller';
import { RawConsoleScreen } from './src/ui/RawConsoleScreen';
import { LiveRideValues, RideScreen } from './src/ui/RideScreen';
import { ScannerScreen } from './src/ui/ScannerScreen';
import { colors } from './src/ui/theme';

type Tab = 'scanner' | 'ride' | 'console';

const CORE_KNOWN_PIDS = new Set([0x0c, 0x0d, 0x0b, 0x11, 0x06, 0x0f, 0x5c, 0x03]);

const EMPTY_LIVE: LiveRideValues = {
  rpm: null,
  speedKmh: null,
  mapKpa: null,
  throttlePct: null,
  stftB1Pct: null,
  iatC: null,
  oilTempC: null,
  fuelSys: null,
  estFuelLh: null,
  estKmpl: null,
  sweepRateHz: 0,
  cmdRateHz: 0,
  estimatedHz: 0,
  avgLatencyMs: null,
  rowCount: 0,
  errorCount: 0,
  estFuelUsedL: 0,
  distanceEstKm: 0,
  lastError: null,
};

function formatError(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}

function getBackoffSeconds(attempt: number): number {
  return Math.min(10, 2 * attempt);
}

function App(): React.JSX.Element {
  const transportRef = useRef<BleManagerTransport | null>(null);
  if (!transportRef.current) {
    transportRef.current = new BleManagerTransport();
  }

  const [activeTab, setActiveTab] = useState<Tab>('scanner');
  const [bleState, setBleState] = useState<BleAdapterState>('unknown');
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<DiscoveredDevice[]>([]);
  const [connectingDeviceId, setConnectingDeviceId] = useState<string | null>(
    null,
  );
  const [connectedDevice, setConnectedDevice] =
    useState<DiscoveredDevice | null>(null);
  const [gattProfile, setGattProfile] = useState<GattProfile | null>(null);
  const [endpoints, setEndpoints] = useState<UartEndpoints | null>(null);
  const [elmClient, setElmClient] = useState<Elm327Client | null>(null);
  const [initializing, setInitializing] = useState(false);
  const [initReport, setInitReport] = useState<ElmInitReport | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Unified Ride + PID toggle + CSV + fuel + reconnect state
  const [live, setLive] = useState<LiveRideValues>(EMPTY_LIVE);
  const [health, setHealth] = useState<HealthCheckSnapshot | null>(null);
  const [fuelTank, setFuelTank] = useState<FuelTankState>(DEFAULT_FUEL_TANK);
  const [lastAdapter, setLastAdapter] = useState<SavedAdapterInfo | null>(null);
  const [savedRides, setSavedRides] = useState<RideSummary[]>([]);
  const [activeRide, setActiveRide] = useState<RideSummary | null>(null);
  const [loggingActive, setLoggingActive] = useState(false);
  const [loggingPaused, setLoggingPaused] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [reconnectCountdownSec, setReconnectCountdownSec] = useState<
    number | null
  >(null);
  const [keepScreenAwake, setKeepScreenAwakeState] = useState(false);

  // Unified per-PID selection & metrics
  const [supportedPids, setSupportedPids] = useState<number[]>([]);
  const [pidModes, setPidModes] = useState<Record<number, PidPollMode>>({});
  const [pidMetrics, setPidMetrics] = useState<
    Record<number, PidMetricSnapshot>
  >({});
  const [pidRatesHz, setPidRatesHz] = useState<Record<number, number>>({});

  const bleStateRef = useRef<BleAdapterState>('unknown');
  const appStateRef = useRef<string>(AppState.currentState || 'active');
  const keepScreenAwakeRef = useRef<boolean>(false);
  const connectedDeviceRef = useRef<DiscoveredDevice | null>(null);
  const endpointsRef = useRef<UartEndpoints | null>(null);
  const elmClientRef = useRef<Elm327Client | null>(null);
  const activeRideRef = useRef<RideSummary | null>(null);
  const fuelTankRef = useRef<FuelTankState>(DEFAULT_FUEL_TANK);
  const lastAdapterRef = useRef<SavedAdapterInfo | null>(null);
  const supportedPidsRef = useRef<number[]>([]);
  const pidModesRef = useRef<Record<number, PidPollMode>>({});
  const loggingLoopRef = useRef(false);
  const manualDisconnectRef = useRef(false);
  const reconnectingRef = useRef(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRowsRef = useRef<RideCsvRow[]>([]);
  const slowLastPolledRef = useRef<Record<number, number>>({});
  const cachedValuesRef = useRef<{
    stftB1Pct: number | null;
    iatC: number | null;
    oilTempC: number | null;
    fuelSys: string | null;
    extras: Record<number, string>;
  }>({
    stftB1Pct: null,
    iatC: null,
    oilTempC: null,
    fuelSys: null,
    extras: {},
  });
  const prevSampleRef = useRef<{
    ts: number;
    fuelLh: number | null;
    speedKmh: number | null;
  } | null>(null);
  const cycleTimesRef = useRef<number[]>([]);
  const cmdTimesRef = useRef<number[]>([]);
  const perPidTimesRef = useRef<Record<number, number[]>>({});
  const latStatsRef = useRef<{ sum: number; count: number }>({
    sum: 0,
    count: 0,
  });

  useEffect(() => {
    connectedDeviceRef.current = connectedDevice;
  }, [connectedDevice]);
  useEffect(() => {
    endpointsRef.current = endpoints;
  }, [endpoints]);
  useEffect(() => {
    elmClientRef.current = elmClient;
  }, [elmClient]);
  useEffect(() => {
    activeRideRef.current = activeRide;
  }, [activeRide]);
  useEffect(() => {
    fuelTankRef.current = fuelTank;
  }, [fuelTank]);
  useEffect(() => {
    lastAdapterRef.current = lastAdapter;
  }, [lastAdapter]);
  useEffect(() => {
    supportedPidsRef.current = supportedPids;
  }, [supportedPids]);
  useEffect(() => {
    pidModesRef.current = pidModes;
  }, [pidModes]);

  const computeCurrentAvgCmdMs = useCallback(() => {
    return latStatsRef.current.count > 0
      ? Math.round(latStatsRef.current.sum / latStatsRef.current.count)
      : null;
  }, []);

  const refreshEstimatedHz = useCallback(
    (modes: Record<number, PidPollMode>) => {
      const fastCount = Object.values(modes).filter(m => m === 'fast').length;
      const est = estimateSweepHz(
        fastCount,
        computeCurrentAvgCmdMs(),
        DEFAULT_INTER_CMD_DELAY_MS,
      );
      setLive(prev => ({ ...prev, estimatedHz: est }));
    },
    [computeCurrentAvgCmdMs],
  );

  const flushPendingRows = useCallback(async () => {
    const ride = activeRideRef.current;
    const rows = pendingRowsRef.current;
    if (!ride || rows.length === 0) {
      return;
    }
    pendingRowsRef.current = [];
    try {
      await appendRideRows(ride.filePath, rows);
      await upsertRideSummary(ride);
      setSavedRides(prev => {
        const idx = prev.findIndex(r => r.id === ride.id);
        return idx === -1
          ? [ride, ...prev]
          : prev.map((r, i) => (i === idx ? { ...ride } : r));
      });
      await saveAppState({
        fuelTank: fuelTankRef.current,
        lastAdapter: lastAdapterRef.current,
      });
    } catch {
      pendingRowsRef.current = [...rows, ...pendingRowsRef.current];
    }
  }, []);

  const stopRideLoop = useCallback(async () => {
    loggingLoopRef.current = false;
    setLoggingActive(false);
    await flushPendingRows();
  }, [flushPendingRows]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    reconnectingRef.current = false;
    setReconnecting(false);
    setReconnectCountdownSec(null);
  }, []);

  const readOnceOnConnectHealth = useCallback(
    async (client: Elm327Client, discovered: number[]) => {
      const supportedSet = new Set(discovered);
      let milOn: boolean | null = null;
      let dtcCount: number | null = null;
      let milDistanceKm: number | null = null;
      let obdStandard: string | null = null;

      if (supportedSet.has(0x01)) {
        const r = await client.queryPidNumber(0x01, 2500);
        if (r.decoded) {
          const parsed = parseMonitorStatusHex(r.decoded.rawHex);
          if (parsed) {
            milOn = parsed.milOn;
            dtcCount = parsed.dtcCount;
          }
        }
      }
      if (supportedSet.has(0x21)) {
        const r = await client.queryPidNumber(0x21, 2500);
        if (
          r.decoded?.numericValue !== null &&
          r.decoded?.numericValue !== undefined
        ) {
          milDistanceKm = r.decoded.numericValue;
        }
      }
      if (supportedSet.has(0x1c)) {
        const r = await client.queryPidNumber(0x1c, 2500);
        if (r.decoded) {
          obdStandard = r.decoded.formatted;
        }
      }

      const snap: HealthCheckSnapshot = {
        milOn,
        dtcCount,
        milDistanceKm,
        obdStandard,
        checkedAtMs: Date.now(),
      };
      setHealth(snap);
      return snap;
    },
    [],
  );

  const startRidePolling = useCallback(
    async (
      client: Elm327Client,
      report: ElmInitReport,
      healthSnap: HealthCheckSnapshot | null,
      existingRide: RideSummary | null,
    ) => {
      if (loggingLoopRef.current) {
        return;
      }

      let ride = existingRide;
      if (!ride) {
        ride = await createRideFile(Date.now());
        if (healthSnap) {
          ride = {
            ...ride,
            milOn: healthSnap.milOn,
            dtcCount: healthSnap.dtcCount,
            milDistanceKm: healthSnap.milDistanceKm,
          };
          await upsertRideSummary(ride);
        }
        setActiveRide(ride);
        activeRideRef.current = ride;
        setSavedRides(prev => [ride!, ...prev.filter(r => r.id !== ride!.id)]);
        slowLastPolledRef.current = {};
        cachedValuesRef.current = {
          stftB1Pct: null,
          iatC: null,
          oilTempC: null,
          fuelSys: null,
          extras: {},
        };
        prevSampleRef.current = null;
        cycleTimesRef.current = [];
        cmdTimesRef.current = [];
        perPidTimesRef.current = {};
        latStatsRef.current = { sum: 0, count: 0 };
        setPidMetrics(createInitialMetrics(report.supportedPids));
        setPidRatesHz({});
        setLive({
          ...EMPTY_LIVE,
          estimatedHz: estimateSweepHz(
            Object.values(pidModesRef.current).filter(m => m === 'fast').length,
            null,
            DEFAULT_INTER_CMD_DELAY_MS,
          ),
        });
      }

      client.setInterCommandDelayMs(DEFAULT_INTER_CMD_DELAY_MS);
      loggingLoopRef.current = true;
      setLoggingActive(true);
      setLoggingPaused(false);

      while (loggingLoopRef.current) {
        const ordered = sortSupportedPids(supportedPidsRef.current);
        const modes = pidModesRef.current;
        const fastPids = ordered.filter(p => modes[p] === 'fast');
        const slowPids = ordered.filter(p => modes[p] === 'slow');

        if (fastPids.length === 0 && slowPids.length === 0) {
          await new Promise<void>(resolve => setTimeout(() => resolve(), 150));
          continue;
        }

        const sweepStartMs = Date.now();
        const sweepErrors: string[] = [];
        const polledCmds: string[] = [];
        let slowPidPolled = '';
        let rpm: number | null = null;
        let speedKmh: number | null = null;
        let mapKpa: number | null = null;
        let throttlePct: number | null = null;
        let stftB1Pct: number | null = null;
        let lastError: string | null = null;

        const applyDecoded = (decoded: DecodedPidValue) => {
          const pid = decoded.pidNumber;
          if (pid === 0x0c) {
            rpm = decoded.numericValue;
          } else if (pid === 0x0d) {
            speedKmh = decoded.numericValue;
          } else if (pid === 0x0b) {
            mapKpa = decoded.numericValue;
          } else if (pid === 0x11) {
            throttlePct = decoded.numericValue;
          } else if (pid === 0x06) {
            stftB1Pct = decoded.numericValue;
            cachedValuesRef.current.stftB1Pct = decoded.numericValue;
          } else if (pid === 0x0f) {
            cachedValuesRef.current.iatC = decoded.numericValue;
          } else if (pid === 0x5c) {
            cachedValuesRef.current.oilTempC = decoded.numericValue;
          } else if (pid === 0x03) {
            cachedValuesRef.current.fuelSys = decoded.formatted;
          } else {
            cachedValuesRef.current.extras[pid] =
              decoded.numericValue !== null
                ? String(decoded.numericValue)
                : decoded.rawHex.replace(/\s+/g, '');
          }
        };

        const recordSingle = async (pid: number, isSlow: boolean) => {
          const cmd = formatPidHex(pid);
          polledCmds.push(cmd);
          if (isSlow) {
            slowPidPolled = slowPidPolled ? `${slowPidPolled}+${cmd}` : cmd;
          }

          const { decoded, rawResult } = await client.queryPidNumber(pid, 3500);
          if (rawResult.error === 'DISCONNECTED') {
            return false;
          }

          const ts = Date.now();
          cmdTimesRef.current.push(ts);
          cmdTimesRef.current = cmdTimesRef.current.filter(
            t => ts - t <= 4000,
          );

          const pTimes = perPidTimesRef.current[pid] ?? [];
          pTimes.push(ts);
          perPidTimesRef.current[pid] = pTimes.filter(t => ts - t <= 15000);
          const pidHz = computeRollingHz(
            perPidTimesRef.current[pid],
            ts,
            isSlow ? 15000 : 4000,
          );
          setPidRatesHz(prev => ({ ...prev, [pid]: pidHz }));

          if (decoded && rawResult.error === null) {
            latStatsRef.current.sum += rawResult.elapsedMs;
            latStatsRef.current.count += 1;
            applyDecoded(decoded);
          } else {
            const err = rawResult.error ?? 'INVALID_RESPONSE';
            lastError = err;
            sweepErrors.push(`${cmd}:${err}`);
          }

          setPidMetrics(prev => ({
            ...prev,
            [pid]: updateMetricSample(
              prev[pid],
              pid,
              rawResult.elapsedMs,
              decoded,
              rawResult.error,
              rawResult.timestampMs,
            ),
          }));

          return true;
        };

        const recordBatch = async (pids: number[], isSlow: boolean) => {
          const batchable = pids.filter(hasKnownByteCount);
          const singleOnly = pids.filter(p => !hasKnownByteCount(p));

          for (const group of chunkPids(batchable, MAX_PIDS_PER_BATCH)) {
            if (!loggingLoopRef.current) {
              return true;
            }
            if (group.length === 1) {
              const ok = await recordSingle(group[0], isSlow);
              if (!ok) {
                return false;
              }
              continue;
            }

            const cmd = formatMultiPidHex(group);
            polledCmds.push(cmd);
            if (isSlow) {
              slowPidPolled = slowPidPolled ? `${slowPidPolled}+${cmd}` : cmd;
            }

            const { decodedList, rawResult } = await client.queryMultiPids(
              group,
              3500,
            );
            if (rawResult.error === 'DISCONNECTED') {
              return false;
            }

            if (decodedList && rawResult.error === null) {
              const ts = Date.now();
              cmdTimesRef.current.push(ts);
              cmdTimesRef.current = cmdTimesRef.current.filter(
                t => ts - t <= 4000,
              );
              latStatsRef.current.sum += rawResult.elapsedMs;
              latStatsRef.current.count += 1;

              const rateUpdates: Record<number, number> = {};
              for (const decoded of decodedList) {
                const pid = decoded.pidNumber;
                const pTimes = perPidTimesRef.current[pid] ?? [];
                pTimes.push(ts);
                perPidTimesRef.current[pid] = pTimes.filter(
                  t => ts - t <= 15000,
                );
                rateUpdates[pid] = computeRollingHz(
                  perPidTimesRef.current[pid],
                  ts,
                  isSlow ? 15000 : 4000,
                );
                applyDecoded(decoded);
              }
              setPidRatesHz(prev => ({ ...prev, ...rateUpdates }));
              setPidMetrics(prev => {
                const next = { ...prev };
                for (const decoded of decodedList) {
                  next[decoded.pidNumber] = updateMetricSample(
                    next[decoded.pidNumber],
                    decoded.pidNumber,
                    rawResult.elapsedMs,
                    decoded,
                    null,
                    rawResult.timestampMs,
                  );
                }
                return next;
              });
            } else {
              // Transparent fallback to single-PID queries if this batch fails
              const err = rawResult.error ?? 'INVALID_RESPONSE';
              lastError = err;
              sweepErrors.push(`${cmd}:${err}`);
              for (const pid of group) {
                if (!loggingLoopRef.current) {
                  return true;
                }
                const ok = await recordSingle(pid, isSlow);
                if (!ok) {
                  return false;
                }
              }
            }
          }

          for (const pid of singleOnly) {
            if (!loggingLoopRef.current) {
              return true;
            }
            const ok = await recordSingle(pid, isSlow);
            if (!ok) {
              return false;
            }
          }

          return true;
        };

        if (fastPids.length > 0) {
          const ok = await recordBatch(fastPids, false);
          if (!ok) {
            loggingLoopRef.current = false;
            setLoggingActive(false);
            await flushPendingRows();
            return;
          }
        }

        if (!loggingLoopRef.current) {
          break;
        }

        // Batch ALL currently due slow PIDs into a single multi-PID CAN request
        const checkNow = Date.now();
        const dueSlowPids = slowPids.filter(pid => {
          const last = slowLastPolledRef.current[pid] ?? 0;
          return checkNow - last >= getSlowIntervalMs(pid);
        });
        if (dueSlowPids.length > 0) {
          for (const pid of dueSlowPids) {
            slowLastPolledRef.current[pid] = checkNow;
          }
          const ok = await recordBatch(dueSlowPids, true);
          if (!ok) {
            loggingLoopRef.current = false;
            setLoggingActive(false);
            await flushPendingRows();
            return;
          }
        }

        const now = Date.now();
        const sweepMs = now - sweepStartMs;
        const dtMs = prevSampleRef.current
          ? now - prevSampleRef.current.ts
          : null;

        // Clear cached slow values for PIDs the user turned OFF
        const iatC =
          modes[0x0f] && modes[0x0f] !== 'off'
            ? cachedValuesRef.current.iatC
            : null;
        const oilTempC =
          modes[0x5c] && modes[0x5c] !== 'off'
            ? cachedValuesRef.current.oilTempC
            : null;
        const fuelSys =
          modes[0x03] && modes[0x03] !== 'off'
            ? cachedValuesRef.current.fuelSys
            : null;

        // If STFT is polled in slow tier, pull latest cached reading for fuel model
        const stftForFuel =
          stftB1Pct !== null
            ? stftB1Pct
            : modes[0x06] === 'slow'
            ? cachedValuesRef.current.stftB1Pct
            : null;

        const fuel = estimateFuelRate({
          rpm,
          mapKpa,
          speedKmh,
          iatC,
          stftPct: stftForFuel,
        });

        let deltaFuelL = 0;
        let deltaDistKm = 0;
        if (prevSampleRef.current && dtMs !== null) {
          deltaFuelL = integrateFuelUsedL(
            prevSampleRef.current.fuelLh,
            fuel.fuelRateLh,
            dtMs,
          );
          deltaDistKm = integrateDistanceKm(
            prevSampleRef.current.speedKmh,
            speedKmh,
            dtMs,
          );
        }
        prevSampleRef.current = {
          ts: now,
          fuelLh: fuel.fuelRateLh,
          speedKmh,
        };

        cycleTimesRef.current.push(now);
        cycleTimesRef.current = cycleTimesRef.current.filter(
          t => now - t <= 4000,
        );
        const sweepRateHz = computeRollingHz(cycleTimesRef.current, now, 4000);
        const cmdRateHz = computeRollingHz(cmdTimesRef.current, now, 4000);
        const avgLatencyMs = computeCurrentAvgCmdMs();
        const currentFastCount = Object.values(pidModesRef.current).filter(
          m => m === 'fast',
        ).length;
        const estimatedHz = estimateSweepHz(
          currentFastCount,
          avgLatencyMs,
          client.getInterCommandDelayMs(),
        );

        const extraPairs = Object.entries(cachedValuesRef.current.extras)
          .filter(([pidStr]) => {
            const p = Number(pidStr);
            return !CORE_KNOWN_PIDS.has(p) && pidModesRef.current[p] !== 'off';
          })
          .map(([pidStr, val]) => `${getPidMeta(Number(pidStr)).command}:${val}`)
          .join('|');

        const row: RideCsvRow = {
          timestampMs: now,
          dtMs,
          sweepMs,
          rpm,
          speedKmh,
          mapKpa,
          throttlePct,
          stftB1Pct,
          iatC,
          oilTempC,
          fuelSys,
          estFuelLh: fuel.fuelRateLh,
          estKmpl: fuel.kmpl,
          slowPidPolled,
          polledPids: polledCmds.join('+'),
          sweepHz: sweepRateHz,
          cmdRateHz,
          interCmdDelayMs: client.getInterCommandDelayMs(),
          writeNoResp: endpointsRef.current?.writeWithoutResponse ? 1 : 0,
          appState: appStateRef.current,
          screenAwake: keepScreenAwakeRef.current ? 1 : 0,
          extraPids: extraPairs,
          rawErrors: sweepErrors.join('|'),
        };
        pendingRowsRef.current.push(row);

        const currentRide = activeRideRef.current;
        if (currentRide) {
          const updatedRide: RideSummary = {
            ...currentRide,
            rowCount: currentRide.rowCount + 1,
            errorCount: currentRide.errorCount + sweepErrors.length,
            estFuelUsedL: currentRide.estFuelUsedL + deltaFuelL,
            distanceEstKm: currentRide.distanceEstKm + deltaDistKm,
            maxRpm:
              rpm !== null
                ? Math.max(currentRide.maxRpm, Math.round(rpm))
                : currentRide.maxRpm,
            maxSpeedKmh:
              speedKmh !== null
                ? Math.max(currentRide.maxSpeedKmh, Math.round(speedKmh))
                : currentRide.maxSpeedKmh,
            maxOilTempC:
              oilTempC !== null
                ? currentRide.maxOilTempC === null
                  ? oilTempC
                  : Math.max(currentRide.maxOilTempC, oilTempC)
                : currentRide.maxOilTempC,
          };
          activeRideRef.current = updatedRide;
          setActiveRide(updatedRide);
        }

        if (deltaFuelL > 0) {
          const nextTank: FuelTankState = {
            ...fuelTankRef.current,
            remainingL: Math.max(0, fuelTankRef.current.remainingL - deltaFuelL),
          };
          fuelTankRef.current = nextTank;
          setFuelTank(nextTank);
        }

        setLive({
          rpm,
          speedKmh,
          mapKpa,
          throttlePct,
          stftB1Pct: stftForFuel,
          iatC,
          oilTempC,
          fuelSys,
          estFuelLh: fuel.fuelRateLh,
          estKmpl: fuel.kmpl,
          sweepRateHz,
          cmdRateHz,
          estimatedHz,
          avgLatencyMs,
          rowCount: activeRideRef.current?.rowCount ?? 0,
          errorCount: activeRideRef.current?.errorCount ?? 0,
          estFuelUsedL: activeRideRef.current?.estFuelUsedL ?? 0,
          distanceEstKm: activeRideRef.current?.distanceEstKm ?? 0,
          lastError,
        });

        await flushPendingRows();
      }
    },
    [computeCurrentAvgCmdMs, flushPendingRows],
  );

  const attachAndInit = useCallback(
    async (
      device: DiscoveredDevice,
      selectedEndpoints: UartEndpoints,
      autoSwitchTab: boolean,
    ) => {
      const transport = transportRef.current!;
      await elmClientRef.current?.detach();

      const client = new Elm327Client(transport, {
        deviceId: device.id,
        endpoints: selectedEndpoints,
        interCommandDelayMs: DEFAULT_INTER_CMD_DELAY_MS,
      });
      await client.attach();
      setElmClient(client);

      const report = await client.initialize();
      setInitReport(report);

      if (report.ecuConnected) {
        const ordered = sortSupportedPids(report.supportedPids);
        setSupportedPids(ordered);
        supportedPidsRef.current = ordered;

        // Preserve user's toggled modes on reconnect; set smart defaults on first link.
        if (Object.keys(pidModesRef.current).length === 0) {
          const defaults = createDefaultPidModes(ordered);
          setPidModes(defaults);
          pidModesRef.current = defaults;
        }

        const adapterInfo: SavedAdapterInfo = {
          deviceId: device.id,
          name: device.name,
          endpoints: selectedEndpoints,
        };
        lastAdapterRef.current = adapterInfo;
        setLastAdapter(adapterInfo);
        await saveAppState({
          fuelTank: fuelTankRef.current,
          lastAdapter: adapterInfo,
        });

        const healthSnap = await readOnceOnConnectHealth(client, ordered);
        setStatusMessage(
          `ECU linked! ${ordered.length} PIDs discovered. Auto-logging started.`,
        );
        if (autoSwitchTab) {
          setActiveTab('ride');
        }
        startRidePolling(client, report, healthSnap, activeRideRef.current);
      } else {
        setStatusMessage(
          'Adapter attached, but ECU did not reply to 0100. Check ignition/kill switch or try ATSP7 in Console.',
        );
      }
      return report;
    },
    [readOnceOnConnectHealth, startRidePolling],
  );

  const scheduleReconnect = useCallback(
    (attempt: number) => {
      const saved = lastAdapterRef.current;
      if (manualDisconnectRef.current || !saved || bleStateRef.current !== 'on') {
        clearReconnectTimer();
        if (bleStateRef.current !== 'on') {
          setStatusMessage('Bluetooth is OFF — auto-reconnect paused.');
        }
        return;
      }

      const waitSec = getBackoffSeconds(attempt);
      reconnectingRef.current = true;
      setReconnecting(true);
      setReconnectAttempt(attempt);
      setReconnectCountdownSec(waitSec);

      reconnectTimerRef.current = setTimeout(async () => {
        if (
          manualDisconnectRef.current ||
          !lastAdapterRef.current ||
          bleStateRef.current !== 'on'
        ) {
          clearReconnectTimer();
          return;
        }
        const transport = transportRef.current!;
        try {
          setReconnectCountdownSec(0);
          await transport.connect(saved.deviceId);
          const profile = await transport.discoverGatt(saved.deviceId);
          const ep = selectObdUartEndpoints(profile) ?? saved.endpoints;
          const device: DiscoveredDevice = {
            id: saved.deviceId,
            name: saved.name,
            rssi: 0,
            serviceUUIDs: [],
          };
          setConnectedDevice(device);
          setGattProfile(profile);
          setEndpoints(ep);

          const report = await attachAndInit(device, ep, false);
          if (report.ecuConnected) {
            clearReconnectTimer();
            setStatusMessage('Reconnected & resumed ride log.');
          } else {
            scheduleReconnect(attempt + 1);
          }
        } catch {
          scheduleReconnect(attempt + 1);
        }
      }, waitSec * 1000);
    },
    [attachAndInit, clearReconnectTimer],
  );

  useEffect(() => {
    loadAppState().then(state => {
      fuelTankRef.current = state.fuelTank;
      setFuelTank(state.fuelTank);
      lastAdapterRef.current = state.lastAdapter;
      setLastAdapter(state.lastAdapter);
    });
    loadRidesIndex().then(rides => setSavedRides(rides));
  }, []);

  useEffect(() => {
    const appSub = AppState.addEventListener('change', nextState => {
      appStateRef.current = nextState;
      if (nextState === 'background' || nextState === 'inactive') {
        flushPendingRows();
      }
    });
    return () => {
      appSub.remove();
      setKeepScreenAwake(false);
    };
  }, [flushPendingRows]);

  useEffect(() => {
    const transport = transportRef.current!;
    const removeState = transport.onStateChange(async state => {
      bleStateRef.current = state;
      setBleState(state);

      if (state !== 'on') {
        clearReconnectTimer();
        if (loggingLoopRef.current) {
          await stopRideLoop();
        }
        setStatusMessage(
          `Bluetooth is ${state.toUpperCase()} — reconnect paused.`,
        );
        return;
      }

      if (
        !connectedDeviceRef.current &&
        !manualDisconnectRef.current &&
        activeRideRef.current &&
        lastAdapterRef.current &&
        !reconnectingRef.current
      ) {
        setStatusMessage('Bluetooth restored — reconnecting…');
        scheduleReconnect(1);
      }
    });
    const removeDisconnect = transport.onDisconnect(async deviceId => {
      if (connectedDeviceRef.current?.id === deviceId) {
        await stopRideLoop();
        await elmClientRef.current?.detach();
        setElmClient(null);
        setConnectedDevice(null);
        setGattProfile(null);
        setInitReport(null);

        if (
          !manualDisconnectRef.current &&
          lastAdapterRef.current &&
          bleStateRef.current === 'on'
        ) {
          setStatusMessage('BLE link lost — auto-reconnecting…');
          scheduleReconnect(1);
        } else {
          setEndpoints(null);
          setStatusMessage(
            bleStateRef.current !== 'on'
              ? 'Bluetooth turned off — auto-reconnect paused.'
              : `Disconnected from ${deviceId}`,
          );
        }
      }
    });

    transport
      .start()
      .then(() => transport.checkState())
      .then(state => {
        bleStateRef.current = state;
        setBleState(state);
      })
      .catch(err => setStatusMessage(`BLE init error: ${formatError(err)}`));

    return () => {
      removeState();
      removeDisconnect();
      clearReconnectTimer();
      loggingLoopRef.current = false;
      elmClientRef.current?.detach();
    };
  }, [clearReconnectTimer, scheduleReconnect, stopRideLoop]);

  const handleTabChange = async (next: Tab) => {
    // Pause polling while in Console so manual commands (like 010C0D0B) don't collide.
    if (next === 'console' && loggingLoopRef.current) {
      await stopRideLoop();
      setLoggingPaused(true);
    }
    setActiveTab(next);
  };

  const handleScan = async () => {
    const transport = transportRef.current!;
    setStatusMessage(null);
    setDevices([]);
    setScanning(true);
    try {
      await transport.scan(
        8,
        device => {
          setDevices(prev => {
            const idx = prev.findIndex(d => d.id === device.id);
            if (idx === -1) {
              return [...prev, device];
            }
            const next = [...prev];
            next[idx] = {
              ...prev[idx],
              ...device,
              name: device.name ?? prev[idx].name,
              serviceUUIDs:
                device.serviceUUIDs.length > 0
                  ? device.serviceUUIDs
                  : prev[idx].serviceUUIDs,
            };
            return next;
          });
        },
        () => setScanning(false),
      );
    } catch (err) {
      setScanning(false);
      setStatusMessage(`Scan error: ${formatError(err)}`);
    }
  };

  const handleStopScan = async () => {
    await transportRef.current!.stopScan();
    setScanning(false);
  };

  const handleConnect = async (device: DiscoveredDevice) => {
    const transport = transportRef.current!;
    manualDisconnectRef.current = false;
    clearReconnectTimer();
    setStatusMessage(null);
    setConnectingDeviceId(device.id);
    try {
      if (scanning) {
        await transport.stopScan();
        setScanning(false);
      }
      await transport.connect(device.id);
      const profile = await transport.discoverGatt(device.id);
      const detected = selectObdUartEndpoints(profile);

      setConnectedDevice(device);
      setGattProfile(profile);
      setEndpoints(detected);
      setInitReport(null);
      setElmClient(null);
      setStatusMessage(
        detected
          ? `Connected & discovered ${profile.characteristics.length} characteristics.`
          : `Connected (${profile.characteristics.length} chars) — pick RX/TX manually.`,
      );
    } catch (err) {
      setStatusMessage(`Connect failed: ${formatError(err)}`);
    } finally {
      setConnectingDeviceId(null);
    }
  };

  const handleDisconnect = async () => {
    manualDisconnectRef.current = true;
    clearReconnectTimer();
    await stopRideLoop();

    if (activeRideRef.current) {
      const finished: RideSummary = {
        ...activeRideRef.current,
        endedAtMs: Date.now(),
      };
      await upsertRideSummary(finished);
      activeRideRef.current = null;
      pendingRowsRef.current = [];
      setActiveRide(null);
      setSavedRides(await loadRidesIndex());
    }

    const device = connectedDevice;
    try {
      await elmClientRef.current?.detach();
      if (device) {
        await transportRef.current!.disconnect(device.id);
      }
    } catch (err) {
      setStatusMessage(`Disconnect error: ${formatError(err)}`);
    } finally {
      setElmClient(null);
      setConnectedDevice(null);
      setGattProfile(null);
      setEndpoints(null);
      setInitReport(null);
      setLoggingPaused(false);
    }
  };

  const resetClientSession = async () => {
    await stopRideLoop();
    if (elmClientRef.current) {
      await elmClientRef.current.detach();
      setElmClient(null);
      setInitReport(null);
    }
  };

  const handleSelectRx = async (ch: CharacteristicInfo) => {
    await resetClientSession();
    setEndpoints(prev =>
      prev
        ? { ...prev, rx: ch, reason: 'Manual RX override' }
        : {
            rx: ch,
            tx: ch,
            writeWithoutResponse: prefersWriteWithoutResponse(ch),
            reason: 'Manual RX override',
          },
    );
  };

  const handleSelectTx = async (ch: CharacteristicInfo) => {
    await resetClientSession();
    setEndpoints(prev =>
      prev
        ? {
            ...prev,
            tx: ch,
            writeWithoutResponse: prefersWriteWithoutResponse(ch),
            reason: 'Manual TX override',
          }
        : {
            rx: ch,
            tx: ch,
            writeWithoutResponse: prefersWriteWithoutResponse(ch),
            reason: 'Manual TX override',
          },
    );
  };

  const handleToggleWriteWithoutResponse = async (value: boolean) => {
    await resetClientSession();
    setEndpoints(prev =>
      prev ? { ...prev, writeWithoutResponse: value } : prev,
    );
  };

  const handleInitializeElm = async () => {
    if (!connectedDevice || !endpoints) {
      return;
    }
    manualDisconnectRef.current = false;
    clearReconnectTimer();
    setInitializing(true);
    setStatusMessage(null);
    try {
      await attachAndInit(connectedDevice, endpoints, true);
    } catch (err) {
      setStatusMessage(`Init failed: ${formatError(err)}`);
    } finally {
      setInitializing(false);
    }
  };

  const handleTogglePid = (pid: number) => {
    setPidModes(prev => {
      const current = prev[pid] ?? 'off';
      const nextMode: PidPollMode =
        current === 'off' ? 'fast' : 'off';
      const next = { ...prev, [pid]: nextMode };
      pidModesRef.current = next;
      if (nextMode === 'off') {
        delete cachedValuesRef.current.extras[pid];
        setPidRatesHz(r => ({ ...r, [pid]: 0 }));
      }
      refreshEstimatedHz(next);
      return next;
    });
  };

  const handleTogglePidTier = (pid: number) => {
    setPidModes(prev => {
      const current = prev[pid] ?? 'off';
      if (current === 'off') {
        return prev;
      }
      const nextMode: PidPollMode = current === 'fast' ? 'slow' : 'fast';
      const next = { ...prev, [pid]: nextMode };
      pidModesRef.current = next;
      refreshEstimatedHz(next);
      return next;
    });
  };

  const handleApplyPidPreset = (
    preset: 'core3' | 'core4' | 'allFast' | 'none',
  ) => {
    const ordered = supportedPidsRef.current;
    const next: Record<number, PidPollMode> = {};
    for (const pid of ordered) {
      if (preset === 'none') {
        next[pid] = 'off';
      } else if (preset === 'allFast') {
        next[pid] = 'fast';
      } else if (preset === 'core3') {
        next[pid] = createDefaultPidModes([pid])[pid];
      } else {
        // core4: RPM, Speed, MAP, Throttle fast + STFT/FuelSys/Oil/IAT slow
        next[pid] =
          pid === 0x11 ? 'fast' : createDefaultPidModes([pid])[pid];
      }
    }
    pidModesRef.current = next;
    setPidModes(next);
    refreshEstimatedHz(next);
  };

  const handleStartOrResumeLog = () => {
    if (elmClientRef.current && initReport?.ecuConnected) {
      startRidePolling(
        elmClientRef.current,
        initReport,
        health,
        activeRideRef.current,
      );
    }
  };

  const handlePauseLog = async () => {
    await stopRideLoop();
    setLoggingPaused(true);
  };

  const handleStopAndSaveRide = async () => {
    await stopRideLoop();
    setLoggingPaused(false);
    if (activeRideRef.current) {
      const finished: RideSummary = {
        ...activeRideRef.current,
        endedAtMs: Date.now(),
      };
      await upsertRideSummary(finished);
      activeRideRef.current = null;
      pendingRowsRef.current = [];
      setActiveRide(null);
      setSavedRides(await loadRidesIndex());
      setLive(EMPTY_LIVE);
    }
  };

  const handleFullTankReset = async () => {
    const next: FuelTankState = {
      ...fuelTankRef.current,
      remainingL: fuelTankRef.current.capacityL,
      lastRefillAtMs: Date.now(),
    };
    fuelTankRef.current = next;
    setFuelTank(next);
    await saveAppState({
      fuelTank: next,
      lastAdapter: lastAdapterRef.current,
    });
  };

  const handleShareRide = async (ride: RideSummary) => {
    try {
      if (activeRideRef.current?.id === ride.id) {
        await flushPendingRows();
      }
      await shareRideCsv(ride);
    } catch {
      // Cancelled
    }
  };

  const handleDeleteRide = (ride: RideSummary) => {
    Alert.alert('Delete Ride CSV?', ride.fileName, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const next = await deleteRide(ride);
          setSavedRides(next);
        },
      },
    ]);
  };

  const handleToggleKeepScreenAwake = (enabled: boolean) => {
    keepScreenAwakeRef.current = enabled;
    setKeepScreenAwakeState(enabled);
    setKeepScreenAwake(enabled);
  };

  const handleReconnectNow = () => {
    if (bleStateRef.current !== 'on') {
      setStatusMessage('Turn Bluetooth ON first to reconnect.');
      return;
    }
    manualDisconnectRef.current = false;
    clearReconnectTimer();
    scheduleReconnect(1);
  };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <View>
            <Text style={styles.title}>NeuroTorq</Text>
            <Text style={styles.subtitle}>
              {loggingActive && !loggingPaused
                ? `Auto-Logging · ${live.sweepRateHz.toFixed(1)} Hz · ${live.rowCount} rows`
                : reconnecting
                ? `Reconnecting (#${reconnectAttempt})…`
                : 'Honda CB350RS Telemetry'}
            </Text>
          </View>
          <View
            style={[
              styles.stateBadge,
              connectedDevice
                ? styles.badgeSuccess
                : reconnecting
                ? styles.badgeWarn
                : bleState === 'on'
                ? styles.badgeBlue
                : styles.badgeWarn,
            ]}>
            <Text
              style={[
                styles.stateBadgeText,
                connectedDevice
                  ? styles.textSuccess
                  : reconnecting
                  ? styles.textWarn
                  : bleState === 'on'
                  ? styles.textAccent
                  : styles.textWarn,
              ]}>
              {connectedDevice
                ? initReport?.ecuConnected
                  ? 'ECU ON'
                  : 'BLE LINK'
                : reconnecting
                ? 'RETRYING'
                : `BLE ${bleState.toUpperCase()}`}
            </Text>
          </View>
        </View>

        <View style={styles.tabBar}>
          {(
            [
              { key: 'scanner', label: 'Scanner' },
              { key: 'ride', label: 'Ride' },
              { key: 'console', label: 'Console' },
            ] as Array<{ key: Tab; label: string }>
          ).map(tab => (
            <Pressable
              key={tab.key}
              style={[
                styles.tabButton,
                activeTab === tab.key && styles.tabButtonActive,
              ]}
              onPress={() => handleTabChange(tab.key)}>
              <Text
                style={[
                  styles.tabText,
                  activeTab === tab.key && styles.tabTextActive,
                ]}>
                {tab.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.body}>
          {activeTab === 'scanner' ? (
            <ScannerScreen
              bleState={bleState}
              scanning={scanning}
              devices={devices}
              connectingDeviceId={connectingDeviceId}
              connectedDevice={connectedDevice}
              gattProfile={gattProfile}
              endpoints={endpoints}
              initializing={initializing}
              initReport={initReport}
              statusMessage={statusMessage}
              onScan={handleScan}
              onStopScan={handleStopScan}
              onConnect={handleConnect}
              onDisconnect={handleDisconnect}
              onSelectRx={handleSelectRx}
              onSelectTx={handleSelectTx}
              onToggleWriteWithoutResponse={handleToggleWriteWithoutResponse}
              onInitializeElm={handleInitializeElm}
            />
          ) : activeTab === 'ride' ? (
            <RideScreen
              bleState={bleState}
              ecuConnected={Boolean(initReport?.ecuConnected)}
              reconnecting={reconnecting}
              reconnectAttempt={reconnectAttempt}
              reconnectCountdownSec={reconnectCountdownSec}
              loggingActive={loggingActive}
              loggingPaused={loggingPaused}
              activeRide={activeRide}
              live={live}
              health={health}
              fuelTank={fuelTank}
              savedRides={savedRides}
              supportedPids={supportedPids}
              pidModes={pidModes}
              pidMetrics={pidMetrics}
              pidRatesHz={pidRatesHz}
              keepScreenAwake={keepScreenAwake}
              writeWithoutResponse={Boolean(endpoints?.writeWithoutResponse)}
              onToggleKeepScreenAwake={handleToggleKeepScreenAwake}
              onTogglePid={handleTogglePid}
              onTogglePidTier={handleTogglePidTier}
              onApplyPidPreset={handleApplyPidPreset}
              onStartOrResumeLog={handleStartOrResumeLog}
              onPauseLog={handlePauseLog}
              onStopAndSaveRide={handleStopAndSaveRide}
              onFullTankReset={handleFullTankReset}
              onShareRide={handleShareRide}
              onDeleteRide={handleDeleteRide}
              onReconnectNow={handleReconnectNow}
              canManualReconnect={Boolean(lastAdapter && bleState === 'on')}
            />
          ) : (
            <RawConsoleScreen client={elmClient} />
          )}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  header: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  subtitle: { color: colors.textMuted, fontSize: 12 },
  stateBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
  },
  badgeSuccess: {
    backgroundColor: colors.successSoft,
    borderColor: colors.success,
  },
  badgeBlue: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  badgeWarn: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warning,
  },
  stateBadgeText: { fontSize: 11, fontWeight: '800', letterSpacing: 0.4 },
  textSuccess: { color: colors.success },
  textAccent: { color: colors.accent },
  textWarn: { color: colors.warning },
  tabBar: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 4,
    padding: 4,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: 'center',
  },
  tabButtonActive: { backgroundColor: colors.surfaceAlt },
  tabText: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
  tabTextActive: { color: colors.text, fontWeight: '700' },
  body: { flex: 1 },
});

export default App;
