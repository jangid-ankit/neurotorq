import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { Elm327Client } from '../../obd/elm327Client';
import { CORE_PID_NUMBERS, getPidMeta } from '../../obd/pids';
import { ElmInitReport, PidMetricSnapshot } from '../../obd/types';
import {
  computeRollingHz,
  createInitialMetrics,
  formatBenchmarkReport,
  sortSupportedPids,
  updateMetricSample,
} from '../../telemetry/telemetryProfiler';
import { colors, monoFont } from './theme';

interface Props {
  client: Elm327Client | null;
  initReport: ElmInitReport | null;
}

const DELAY_PRESETS_MS = [0, 15, 30, 60];

export function TelemetryScreen({
  client,
  initReport,
}: Props): React.JSX.Element {
  const supportedPids = useMemo(() => {
    const list = initReport?.supportedPids ?? [];
    return sortSupportedPids(list);
  }, [initReport]);

  const [enabledList, setEnabledList] = useState<number[]>([]);
  const [delayMs, setDelayMs] = useState<number>(30);
  const [polling, setPolling] = useState<boolean>(false);
  const [metrics, setMetrics] = useState<Record<number, PidMetricSnapshot>>({});
  const [totalCommands, setTotalCommands] = useState<number>(0);
  const [totalErrors, setTotalErrors] = useState<number>(0);
  const [totalCycles, setTotalCycles] = useState<number>(0);
  const [avgLatencyMs, setAvgLatencyMs] = useState<number | null>(null);
  const [minLatencyMs, setMinLatencyMs] = useState<number | null>(null);
  const [maxLatencyMs, setMaxLatencyMs] = useState<number | null>(null);
  const [cmdRateHz, setCmdRateHz] = useState<number>(0);
  const [sweepRateHz, setSweepRateHz] = useState<number>(0);

  const pollingRef = useRef(false);
  const enabledRef = useRef<number[]>([]);
  const cmdTimesRef = useRef<number[]>([]);
  const cycleTimesRef = useRef<number[]>([]);
  const latStatsRef = useRef<{ sum: number; count: number; min: number; max: number }>({
    sum: 0,
    count: 0,
    min: Number.POSITIVE_INFINITY,
    max: 0,
  });

  // Reset metrics & default-enable Core 4 whenever a new init report arrives.
  useEffect(() => {
    const defaults = supportedPids.filter(p => CORE_PID_NUMBERS.includes(p));
    const initialEnabled =
      defaults.length > 0 ? defaults : supportedPids.slice(0, 4);
    setEnabledList(initialEnabled);
    enabledRef.current = initialEnabled;
    setMetrics(createInitialMetrics(supportedPids));
    resetStats();
  }, [supportedPids]);

  useEffect(() => {
    enabledRef.current = enabledList;
  }, [enabledList]);

  useEffect(() => {
    client?.setInterCommandDelayMs(delayMs);
  }, [client, delayMs]);

  useEffect(() => {
    return () => {
      pollingRef.current = false;
    };
  }, [client]);

  useEffect(() => {
    if (!client && polling) {
      pollingRef.current = false;
      setPolling(false);
    }
  }, [client, polling]);

  const resetStats = () => {
    cmdTimesRef.current = [];
    cycleTimesRef.current = [];
    latStatsRef.current = {
      sum: 0,
      count: 0,
      min: Number.POSITIVE_INFINITY,
      max: 0,
    };
    setTotalCommands(0);
    setTotalErrors(0);
    setTotalCycles(0);
    setAvgLatencyMs(null);
    setMinLatencyMs(null);
    setMaxLatencyMs(null);
    setCmdRateHz(0);
    setSweepRateHz(0);
  };

  const togglePid = (pid: number) => {
    setEnabledList(prev => {
      const next = prev.includes(pid)
        ? prev.filter(p => p !== pid)
        : sortSupportedPids([...prev, pid]);
      enabledRef.current = next;
      return next;
    });
  };

  const setPresetSelection = (mode: 'core' | 'all' | 'none') => {
    let next: number[] = [];
    if (mode === 'core') {
      next = supportedPids.filter(p => CORE_PID_NUMBERS.includes(p));
    } else if (mode === 'all') {
      next = [...supportedPids];
    }
    setEnabledList(next);
    enabledRef.current = next;
  };

  const runSingleSweep = async () => {
    if (!client) {
      return false;
    }
    const targets = [...enabledRef.current];
    if (targets.length === 0) {
      await new Promise<void>(resolve => setTimeout(() => resolve(), 150));
      return true;
    }

    for (const pid of targets) {
      if (!pollingRef.current) {
        return false;
      }
      const { decoded, rawResult } = await client.queryPidNumber(pid, 3500);
      const now = Date.now();

      cmdTimesRef.current.push(now);
      cmdTimesRef.current = cmdTimesRef.current.filter(t => now - t <= 4000);
      setCmdRateHz(computeRollingHz(cmdTimesRef.current, now, 4000));
      setTotalCommands(c => c + 1);

      if (decoded && rawResult.error === null) {
        const s = latStatsRef.current;
        s.sum += rawResult.elapsedMs;
        s.count += 1;
        s.min = Math.min(s.min, rawResult.elapsedMs);
        s.max = Math.max(s.max, rawResult.elapsedMs);
        setAvgLatencyMs(Math.round(s.sum / s.count));
        setMinLatencyMs(s.min);
        setMaxLatencyMs(s.max);
      } else {
        setTotalErrors(e => e + 1);
      }

      setMetrics(prev => ({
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

      if (rawResult.error === 'DISCONNECTED' || !pollingRef.current) {
        return false;
      }
    }

    const cycleDoneAt = Date.now();
    cycleTimesRef.current.push(cycleDoneAt);
    cycleTimesRef.current = cycleTimesRef.current.filter(
      t => cycleDoneAt - t <= 4000,
    );
    setSweepRateHz(computeRollingHz(cycleTimesRef.current, cycleDoneAt, 4000));
    setTotalCycles(c => c + 1);
    return true;
  };

  const handleStartPolling = async () => {
    if (!client || pollingRef.current || enabledRef.current.length === 0) {
      return;
    }
    client.setInterCommandDelayMs(delayMs);
    pollingRef.current = true;
    setPolling(true);
    cmdTimesRef.current = [];
    cycleTimesRef.current = [];

    while (pollingRef.current) {
      const ok = await runSingleSweep();
      if (!ok) {
        pollingRef.current = false;
        setPolling(false);
        break;
      }
    }
  };

  const handleStopPolling = () => {
    pollingRef.current = false;
    setPolling(false);
  };

  const handleReadOnce = async () => {
    if (!client || pollingRef.current || enabledRef.current.length === 0) {
      return;
    }
    client.setInterCommandDelayMs(delayMs);
    pollingRef.current = true;
    try {
      await runSingleSweep();
    } finally {
      pollingRef.current = false;
    }
  };

  const handleResetStats = () => {
    resetStats();
    setMetrics(createInitialMetrics(supportedPids));
  };

  const handleShare = async () => {
    const report = formatBenchmarkReport({
      initReport,
      delayMs,
      enabledPids: enabledList,
      metrics,
      supportedPids,
      cmdRateHz,
      sweepRateHz,
      avgLatencyMs,
      minLatencyMs,
      maxLatencyMs,
      totalCommands,
      totalErrors,
    });
    await Share.share({ message: report, title: 'NeuroTorq PID Benchmark' });
  };

  const blocks = Object.entries(initReport?.supportedPidBlocks ?? {});

  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}>
        {!client ? (
          <View style={styles.warningCard}>
            <Text style={styles.warningTitle}>Not initialized yet</Text>
            <Text style={styles.warningBody}>
              Connect to your ELM327 adapter and run Initialize ELM327 in the
              Scanner tab to discover all supported PIDs (0100–0160).
            </Text>
          </View>
        ) : null}

        <View style={styles.statsGrid}>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Sweep Hz</Text>
            <Text style={styles.statValue}>{sweepRateHz.toFixed(1)}</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Cmd / sec</Text>
            <Text style={styles.statValue}>{cmdRateHz.toFixed(1)}</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Avg Lat</Text>
            <Text style={styles.statValue}>
              {avgLatencyMs !== null ? `${avgLatencyMs}ms` : '--'}
            </Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>Errors</Text>
            <Text
              style={[
                styles.statValue,
                totalErrors > 0 && styles.textDanger,
              ]}>
              {totalErrors}
            </Text>
          </View>
        </View>

        <View style={styles.subStatsRow}>
          <Text style={styles.subStatText}>
            Min/Max: {minLatencyMs ?? '--'}/{maxLatencyMs ?? '--'} ms
          </Text>
          <Text style={styles.subStatText}>
            Cycles: {totalCycles} · Cmds: {totalCommands}
          </Text>
        </View>

        <View style={styles.controlsRow}>
          <Pressable
            style={[
              polling ? styles.stopButton : styles.primaryButton,
              (!client || (!polling && enabledList.length === 0)) &&
                styles.disabled,
            ]}
            disabled={!client || (!polling && enabledList.length === 0)}
            onPress={polling ? handleStopPolling : handleStartPolling}>
            <Text style={styles.primaryButtonText}>
              {polling
                ? 'Stop Polling'
                : `Start Poll (${enabledList.length})`}
            </Text>
          </Pressable>

          <Pressable
            style={[
              styles.secondaryButton,
              (!client || polling || enabledList.length === 0) &&
                styles.disabled,
            ]}
            disabled={!client || polling || enabledList.length === 0}
            onPress={handleReadOnce}>
            <Text style={styles.secondaryButtonText}>Sweep</Text>
          </Pressable>

          <Pressable
            style={[
              styles.secondaryButton,
              supportedPids.length === 0 && styles.disabled,
            ]}
            disabled={supportedPids.length === 0}
            onPress={handleShare}>
            <Text style={styles.secondaryButtonText}>Share</Text>
          </Pressable>
        </View>

        <View style={styles.toolbarCard}>
          <View style={styles.toolbarRow}>
            <Text style={styles.toolbarLabel}>Delay:</Text>
            <View style={styles.chipsRow}>
              {DELAY_PRESETS_MS.map(ms => (
                <Pressable
                  key={ms}
                  style={[
                    styles.chip,
                    delayMs === ms && styles.chipActive,
                  ]}
                  onPress={() => setDelayMs(ms)}>
                  <Text
                    style={[
                      styles.chipText,
                      delayMs === ms && styles.chipTextActive,
                    ]}>
                    {ms}ms
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.toolbarRow}>
            <Text style={styles.toolbarLabel}>Select:</Text>
            <View style={styles.chipsRow}>
              <Pressable
                style={styles.chip}
                onPress={() => setPresetSelection('core')}>
                <Text style={styles.chipText}>Core 4</Text>
              </Pressable>
              <Pressable
                style={styles.chip}
                onPress={() => setPresetSelection('all')}>
                <Text style={styles.chipText}>All ({supportedPids.length})</Text>
              </Pressable>
              <Pressable
                style={styles.chip}
                onPress={() => setPresetSelection('none')}>
                <Text style={styles.chipText}>None</Text>
              </Pressable>
              <Pressable style={styles.chip} onPress={handleResetStats}>
                <Text style={styles.chipText}>Reset Stats</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {blocks.length > 0 ? (
          <View style={styles.blocksCard}>
            <Text style={styles.blocksTitle}>
              Discovered Bitmap Blocks ({supportedPids.length} pollable PIDs)
            </Text>
            {blocks.map(([cmd, list]) => (
              <Text key={cmd} style={styles.monoSmall}>
                {cmd}:{' '}
                {list
                  .map(p => p.toString(16).toUpperCase().padStart(2, '0'))
                  .join(' ')}
              </Text>
            ))}
          </View>
        ) : null}

        <Text style={styles.sectionTitle}>
          Toggle PIDs ({enabledList.length}/{supportedPids.length} active)
        </Text>

        {supportedPids.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.mutedText}>
              No supported PIDs discovered yet. Run Initialize ELM327 in the
              Scanner tab first.
            </Text>
          </View>
        ) : (
          supportedPids.map(pid => {
            const meta = getPidMeta(pid);
            const m = metrics[pid];
            const isEnabled = enabledList.includes(pid);
            const hasErr = Boolean(m?.lastError);

            return (
              <View
                key={pid}
                style={[
                  styles.pidRow,
                  isEnabled && styles.pidRowActive,
                ]}>
                <View style={styles.pidLeft}>
                  <View style={styles.pidTitleLine}>
                    <Text style={styles.pidCode}>{meta.command}</Text>
                    <Text style={styles.pidName} numberOfLines={1}>
                      {meta.name}
                    </Text>
                    {meta.core ? (
                      <View style={styles.coreTag}>
                        <Text style={styles.coreTagText}>CORE</Text>
                      </View>
                    ) : null}
                  </View>

                  <Text
                    style={[
                      styles.pidValue,
                      hasErr && styles.textDanger,
                    ]}
                    numberOfLines={1}>
                    {m?.formatted ?? '--'}
                  </Text>

                  <Text style={styles.pidMeta} numberOfLines={1}>
                    {m?.rawHex ? `${m.rawHex} · ` : ''}
                    avg {m?.avgLatencyMs ?? '--'}ms · last{' '}
                    {m?.lastLatencyMs ?? '--'}ms · n={m?.samples ?? 0}
                    {m && m.errors > 0
                      ? ` · err=${m.errors}${m.lastError ? ` (${m.lastError})` : ''}`
                      : ''}
                  </Text>
                </View>

                <Switch
                  value={isEnabled}
                  onValueChange={() => togglePid(pid)}
                  trackColor={{ false: colors.border, true: colors.accent }}
                  thumbColor="#FFFFFF"
                />
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { flex: 1 },
  content: { padding: 16, gap: 10, paddingBottom: 36 },
  warningCard: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warning,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  warningTitle: { color: colors.warning, fontSize: 14, fontWeight: '700' },
  warningBody: { color: colors.text, fontSize: 12 },
  statsGrid: { flexDirection: 'row', gap: 8 },
  statBox: {
    flex: 1,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    gap: 2,
  },
  statLabel: { color: colors.textMuted, fontSize: 10, fontWeight: '600' },
  statValue: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
    fontFamily: monoFont,
  },
  subStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  subStatText: { color: colors.textMuted, fontSize: 11, fontFamily: monoFont },
  controlsRow: { flexDirection: 'row', gap: 8 },
  primaryButton: {
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  stopButton: {
    flex: 1,
    backgroundColor: colors.danger,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  secondaryButton: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  secondaryButtonText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  disabled: { opacity: 0.45 },
  toolbarCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    gap: 8,
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toolbarLabel: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    width: 46,
  },
  chipsRow: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  chipActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  chipText: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
    fontFamily: monoFont,
  },
  chipTextActive: { color: colors.text },
  blocksCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    gap: 4,
  },
  blocksTitle: { color: colors.text, fontSize: 12, fontWeight: '700' },
  monoSmall: { color: colors.textMuted, fontSize: 11, fontFamily: monoFont },
  sectionTitle: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginTop: 2,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
  },
  mutedText: { color: colors.textMuted, fontSize: 13 },
  pidRow: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  pidRowActive: {
    borderColor: colors.accent,
    backgroundColor: '#131C2B',
  },
  pidLeft: { flex: 1, gap: 3 },
  pidTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pidCode: {
    color: colors.accent,
    fontFamily: monoFont,
    fontSize: 12,
    fontWeight: '700',
  },
  pidName: { color: colors.text, fontSize: 14, fontWeight: '600', flexShrink: 1 },
  coreTag: {
    backgroundColor: colors.successSoft,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  coreTagText: { color: colors.success, fontSize: 9, fontWeight: '800' },
  pidValue: {
    color: colors.text,
    fontFamily: monoFont,
    fontSize: 18,
    fontWeight: '700',
  },
  pidMeta: { color: colors.textMuted, fontFamily: monoFont, fontSize: 10 },
  textDanger: { color: colors.danger },
});
