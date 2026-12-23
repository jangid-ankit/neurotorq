import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Elm327Client } from '../../obd/elm327Client';
import { MODE01_PIDS } from '../../obd/pids';
import { ElmInitReport, PidKey, PidReading } from '../../obd/types';
import { colors, monoFont } from './theme';

interface Props {
  client: Elm327Client | null;
  initReport: ElmInitReport | null;
}

const MAX_RPM_SCALE = 8500;
const TRACKED_PIDS: PidKey[] = ['rpm', 'speed', 'map', 'throttle'];

export function LiveRpmScreen({ client, initReport }: Props): React.JSX.Element {
  const [polling, setPolling] = useState(false);
  const [reading, setReading] = useState<PidReading | null>(null);
  const [lastRaw, setLastRaw] = useState<string>('');
  const [lastError, setLastError] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [rateHz, setRateHz] = useState<number>(0);
  const [sampleCount, setSampleCount] = useState<number>(0);
  const [errorCount, setErrorCount] = useState<number>(0);

  const pollingRef = useRef(false);
  const sampleTimesRef = useRef<number[]>([]);

  useEffect(() => {
    // Stop polling automatically if the active client changes/disconnects.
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

  const recordSample = (
    nextReading: PidReading | null,
    elapsedMs: number,
    raw: string,
    err: string | null,
  ) => {
    setLatencyMs(elapsedMs);
    setLastRaw(raw);
    if (nextReading) {
      setReading(nextReading);
      setLastError(null);
      setSampleCount(c => c + 1);

      const now = Date.now();
      sampleTimesRef.current.push(now);
      sampleTimesRef.current = sampleTimesRef.current.filter(t => now - t <= 3000);
      if (sampleTimesRef.current.length >= 2) {
        const span =
          (now - sampleTimesRef.current[0]) / 1000;
        if (span > 0) {
          setRateHz(
            Math.round(((sampleTimesRef.current.length - 1) / span) * 10) / 10,
          );
        }
      }
    } else {
      setLastError(err ?? 'INVALID_RESPONSE');
      setErrorCount(c => c + 1);
    }
  };

  const pollOnce = async () => {
    if (!client) {
      return;
    }
    const { reading: next, rawResult } = await client.queryPid('rpm', 4000);
    recordSample(
      next,
      rawResult.elapsedMs,
      rawResult.cleaned || rawResult.raw,
      rawResult.error,
    );
  };

  const startPolling = async () => {
    if (!client || pollingRef.current) {
      return;
    }
    pollingRef.current = true;
    setPolling(true);
    sampleTimesRef.current = [];
    setRateHz(0);

    while (pollingRef.current && client) {
      const { reading: next, rawResult } = await client.queryPid('rpm', 4000);
      if (!pollingRef.current) {
        break;
      }
      recordSample(
        next,
        rawResult.elapsedMs,
        rawResult.cleaned || rawResult.raw,
        rawResult.error,
      );
      if (rawResult.error === 'DISCONNECTED') {
        pollingRef.current = false;
        setPolling(false);
        break;
      }
    }
  };

  const stopPolling = () => {
    pollingRef.current = false;
    setPolling(false);
  };

  const rpmValue = reading ? Math.round(reading.value) : null;
  const barPercent =
    rpmValue !== null
      ? Math.min(100, Math.max(0, (rpmValue / MAX_RPM_SCALE) * 100))
      : 0;
  const isHighRpm = rpmValue !== null && rpmValue >= 6000;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}>
      {!client ? (
        <View style={styles.warningCard}>
          <Text style={styles.warningTitle}>Not initialized yet</Text>
          <Text style={styles.warningBody}>
            Connect to your ELM327 adapter and run Initialize ELM327 in the
            Scanner tab first.
          </Text>
        </View>
      ) : null}

      <View style={styles.heroCard}>
        <Text style={styles.heroLabel}>ENGINE RPM · PID 010C</Text>
        <Text style={[styles.heroValue, isHighRpm && styles.textDanger]}>
          {rpmValue !== null ? rpmValue.toLocaleString() : '----'}
        </Text>
        <Text style={styles.heroUnit}>rpm</Text>

        <View style={styles.barTrack}>
          <View
            style={[
              styles.barFill,
              { width: `${barPercent}%` },
              isHighRpm && styles.barFillHigh,
            ]}
          />
        </View>
        <View style={styles.scaleRow}>
          <Text style={styles.scaleText}>0</Text>
          <Text style={styles.scaleText}>3000</Text>
          <Text style={styles.scaleText}>6000</Text>
          <Text style={styles.scaleText}>8500</Text>
        </View>
      </View>

      <View style={styles.controlsRow}>
        <Pressable
          style={[
            polling ? styles.stopButton : styles.primaryButton,
            !client && styles.disabled,
          ]}
          disabled={!client}
          onPress={polling ? stopPolling : startPolling}>
          <Text style={styles.primaryButtonText}>
            {polling ? 'Stop RPM Poll' : 'Start RPM Poll'}
          </Text>
        </Pressable>

        <Pressable
          style={[
            styles.secondaryButton,
            (!client || polling) && styles.disabled,
          ]}
          disabled={!client || polling}
          onPress={pollOnce}>
          <Text style={styles.secondaryButtonText}>Read Once</Text>
        </Pressable>
      </View>

      <View style={styles.statsGrid}>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>Rate</Text>
          <Text style={styles.statValue}>{rateHz.toFixed(1)} Hz</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>Latency</Text>
          <Text style={styles.statValue}>
            {latencyMs !== null ? `${latencyMs} ms` : '--'}
          </Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>Samples</Text>
          <Text style={styles.statValue}>{sampleCount}</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>Errors</Text>
          <Text
            style={[
              styles.statValue,
              errorCount > 0 && styles.textDanger,
            ]}>
            {errorCount}
          </Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Last Response</Text>
        {lastError ? (
          <Text style={styles.errorText}>Error: {lastError}</Text>
        ) : null}
        <Text style={styles.monoSmall}>
          Raw: {lastRaw || '(none)'}
        </Text>
        {reading ? (
          <Text style={styles.monoSmall}>
            Data bytes: {reading.rawHex} · Timestamp: {reading.timestampMs}
          </Text>
        ) : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>0100 Supported PID Check</Text>
        {initReport?.supportedPids01To20 ? (
          <View style={styles.pidRow}>
            {TRACKED_PIDS.map(key => {
              const def = MODE01_PIDS[key];
              const supported = initReport.supportedPids01To20!.includes(
                def.pidNumber,
              );
              return (
                <View
                  key={key}
                  style={[
                    styles.pidPill,
                    supported ? styles.pidSupported : styles.pidMissing,
                  ]}>
                  <Text
                    style={[
                      styles.pidPillText,
                      supported ? styles.textSuccess : styles.textWarning,
                    ]}>
                    {def.label} {supported ? '✓' : '—'}
                  </Text>
                </View>
              );
            })}
          </View>
        ) : (
          <Text style={styles.mutedText}>
            Run Initialize ELM327 in Scanner to check which PIDs your Honda
            CB350RS ECU reports.
          </Text>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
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
  heroCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
    gap: 6,
  },
  heroLabel: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  heroValue: {
    color: colors.text,
    fontSize: 64,
    fontWeight: '700',
    fontFamily: monoFont,
    letterSpacing: -1,
    marginTop: 4,
  },
  heroUnit: { color: colors.textMuted, fontSize: 16, marginBottom: 10 },
  barTrack: {
    width: '100%',
    height: 14,
    backgroundColor: colors.bg,
    borderRadius: 7,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    backgroundColor: colors.success,
    borderRadius: 7,
  },
  barFillHigh: { backgroundColor: colors.danger },
  scaleRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  scaleText: { color: colors.textMuted, fontSize: 11, fontFamily: monoFont },
  controlsRow: { flexDirection: 'row', gap: 10 },
  primaryButton: {
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  stopButton: {
    flex: 1,
    backgroundColor: colors.danger,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  secondaryButton: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    alignItems: 'center',
  },
  secondaryButtonText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  disabled: { opacity: 0.45 },
  statsGrid: { flexDirection: 'row', gap: 8 },
  statBox: {
    flex: 1,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    gap: 2,
  },
  statLabel: { color: colors.textMuted, fontSize: 11 },
  statValue: { color: colors.text, fontSize: 14, fontWeight: '700', fontFamily: monoFont },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 6,
  },
  cardTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
  errorText: { color: colors.danger, fontSize: 13, fontWeight: '600' },
  monoSmall: { color: colors.textMuted, fontSize: 12, fontFamily: monoFont },
  mutedText: { color: colors.textMuted, fontSize: 12 },
  pidRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  pidPill: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  pidSupported: { backgroundColor: colors.successSoft },
  pidMissing: { backgroundColor: colors.warningSoft },
  pidPillText: { fontSize: 12, fontWeight: '700' },
  textSuccess: { color: colors.success },
  textWarning: { color: colors.warning },
  textDanger: { color: colors.danger },
});
