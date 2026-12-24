import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { BleAdapterState } from '../../bluetooth/types';
import { getPidMeta } from '../../obd/pids';
import { PidMetricSnapshot } from '../../obd/types';
import { RideSummary } from '../../telemetry/csvFormat';
import {
  estimateConservativeRangeKm,
  FuelTankState,
} from '../../telemetry/fuelEstimator';
import { sortSupportedPids } from '../../telemetry/telemetryProfiler';
import {
  getSlowIntervalMs,
  HealthCheckSnapshot,
  PidPollMode,
} from '../../telemetry/tieredPoller';
import { colors, monoFont } from './theme';

export interface LiveRideValues {
  rpm: number | null;
  speedKmh: number | null;
  mapKpa: number | null;
  throttlePct: number | null;
  stftB1Pct: number | null;
  iatC: number | null;
  oilTempC: number | null;
  fuelSys: string | null;
  estFuelLh: number | null;
  estKmpl: number | null;
  sweepRateHz: number;
  cmdRateHz: number;
  estimatedHz: number;
  avgLatencyMs: number | null;
  rowCount: number;
  errorCount: number;
  estFuelUsedL: number;
  distanceEstKm: number;
  lastError: string | null;
}

interface Props {
  bleState: BleAdapterState;
  ecuConnected: boolean;
  reconnecting: boolean;
  reconnectAttempt: number;
  reconnectCountdownSec: number | null;
  loggingActive: boolean;
  loggingPaused: boolean;
  activeRide: RideSummary | null;
  live: LiveRideValues;
  health: HealthCheckSnapshot | null;
  fuelTank: FuelTankState;
  savedRides: RideSummary[];
  supportedPids: number[];
  pidModes: Record<number, PidPollMode>;
  pidMetrics: Record<number, PidMetricSnapshot>;
  pidRatesHz: Record<number, number>;
  keepScreenAwake: boolean;
  writeWithoutResponse: boolean;
  fuelModelLabel?: string;
  onToggleKeepScreenAwake: (enabled: boolean) => void;
  onTogglePid: (pid: number) => void;
  onTogglePidTier: (pid: number) => void;
  onApplyPidPreset: (preset: 'core3' | 'core4' | 'allFast' | 'none') => void;
  onStartOrResumeLog: () => void;
  onPauseLog: () => void;
  onStopAndSaveRide: () => void;
  onFullTankReset: () => void;
  onShareRide: (ride: RideSummary) => void;
  onDeleteRide: (ride: RideSummary) => void;
  onReconnectNow: () => void;
  canManualReconnect: boolean;
}

function formatDuration(
  startMs: number,
  endMs: number | null,
  isCurrent: boolean,
): string {
  if (endMs === null && !isCurrent) {
    return 'incomplete';
  }
  const sec = Math.max(0, Math.round(((endMs ?? Date.now()) - startMs) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function formatTimestamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

export function RideScreen({
  bleState,
  ecuConnected,
  reconnecting,
  reconnectAttempt,
  reconnectCountdownSec,
  loggingActive,
  loggingPaused,
  activeRide,
  live,
  health,
  fuelTank,
  savedRides,
  supportedPids,
  pidModes,
  pidMetrics,
  pidRatesHz,
  keepScreenAwake,
  writeWithoutResponse,
  fuelModelLabel = 'SPEED-DENSITY',
  onToggleKeepScreenAwake,
  onTogglePid,
  onTogglePidTier,
  onApplyPidPreset,
  onStartOrResumeLog,
  onPauseLog,
  onStopAndSaveRide,
  onFullTankReset,
  onShareRide,
  onDeleteRide,
  onReconnectNow,
  canManualReconnect,
}: Props): React.JSX.Element {
  const orderedPids = sortSupportedPids(supportedPids);
  const fastCount = orderedPids.filter(p => pidModes[p] === 'fast').length;
  const slowCount = orderedPids.filter(p => pidModes[p] === 'slow').length;

  const avgRideKmpl =
    live.estFuelUsedL > 0.005 && live.distanceEstKm > 0.05
      ? live.distanceEstKm / live.estFuelUsedL
      : live.estKmpl;
  const estRangeKm = estimateConservativeRangeKm(
    fuelTank.remainingL,
    avgRideKmpl,
    fuelTank.reserveL,
  );
  const tankPct = Math.max(
    0,
    Math.min(100, (fuelTank.remainingL / Math.max(1, fuelTank.capacityL)) * 100),
  );

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustsScrollIndicatorInsets={false}
      scrollIndicatorInsets={{right: 1}}>
      {bleState !== 'on' ? (
        <View style={styles.offlineCard}>
          <Text style={styles.offlineTitle}>
            Bluetooth is {bleState.toUpperCase()}
          </Text>
          <Text style={styles.offlineBody}>
            Auto-reconnect is paused while Bluetooth is off. Turn Bluetooth back
            on to connect or resume logging.
          </Text>
        </View>
      ) : reconnecting ? (
        <View style={styles.reconnectBanner}>
          <ActivityIndicator color={colors.warning} size="small" />
          <Text style={styles.reconnectText}>
            Link lost — reconnecting (#{reconnectAttempt}
            {reconnectCountdownSec !== null
              ? ` in ${reconnectCountdownSec}s`
              : ''}
            ). CSV safely flushed to disk.
          </Text>
        </View>
      ) : !ecuConnected ? (
        <View style={styles.offlineCard}>
          <Text style={styles.offlineTitle}>Waiting for ECU link</Text>
          <Text style={styles.offlineBody}>
            Auto-logging starts automatically as soon as your Honda CB350RS ECU
            connects.
          </Text>
          {canManualReconnect ? (
            <Pressable style={styles.primaryButton} onPress={onReconnectNow}>
              <Text style={styles.primaryButtonText}>
                Reconnect Last Adapter
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={styles.statsGrid}>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>Live Hz</Text>
          <Text style={styles.statValue}>{live.sweepRateHz.toFixed(1)}</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>Est. Hz</Text>
          <Text style={[styles.statValue, styles.textAccent]}>
            {live.estimatedHz.toFixed(1)}
          </Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>Cmd/s</Text>
          <Text style={styles.statValue}>{live.cmdRateHz.toFixed(1)}</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statLabel}>Avg ms</Text>
          <Text style={styles.statValue}>{live.avgLatencyMs ?? '--'}</Text>
        </View>
      </View>

      <View style={styles.logBar}>
        <View style={styles.logStatusRow}>
          <View style={styles.logStatusLeft}>
            <View
              style={[
                styles.recDot,
                loggingActive && !loggingPaused
                  ? styles.recDotOn
                  : reconnecting
                  ? styles.recDotWarn
                  : styles.recDotOff,
              ]}
            />
            <View>
              <Text style={styles.logStatusTitle}>
                {loggingActive && !loggingPaused
                  ? `AUTO-LOGGING · ${writeWithoutResponse ? 'W/O RESP' : 'WITH RESP'}`
                  : loggingPaused
                  ? 'PAUSED'
                  : reconnecting
                  ? 'HOLDING RIDE'
                  : 'IDLE'}
              </Text>
              <Text style={styles.monoSmall}>
                {live.rowCount} rows · {fastCount} fast / {slowCount} slow · err{' '}
                {live.errorCount}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.awakeRow}>
          <View style={styles.flex1}>
            <Text style={styles.awakeTitle}>Keep Screen Awake</Text>
            <Text style={styles.awakeHint}>
              Optional for handlebar mounting (0ms already runs fast locked)
            </Text>
          </View>
          <Switch
            value={keepScreenAwake}
            onValueChange={onToggleKeepScreenAwake}
            trackColor={{ false: colors.border, true: colors.accent }}
            thumbColor="#FFFFFF"
          />
        </View>
      </View>

      <View style={styles.controlsRow}>
        {loggingActive && !loggingPaused ? (
          <Pressable style={styles.secondaryButton} onPress={onPauseLog}>
            <Text style={styles.secondaryButtonText}>Pause</Text>
          </Pressable>
        ) : (
          <Pressable
            style={[
              styles.primaryButton,
              (!ecuConnected || fastCount + slowCount === 0) && styles.disabled,
            ]}
            disabled={!ecuConnected || fastCount + slowCount === 0}
            onPress={onStartOrResumeLog}>
            <Text style={styles.primaryButtonText}>
              {activeRide ? 'Resume Log' : 'Start Ride Log'}
            </Text>
          </Pressable>
        )}

        <Pressable
          style={[styles.dangerButton, !activeRide && styles.disabled]}
          disabled={!activeRide}
          onPress={onStopAndSaveRide}>
          <Text style={styles.dangerButtonText}>Stop & Save</Text>
        </Pressable>
      </View>

      {live.lastError ? (
        <Text style={styles.lastErrorText}>Last glitch: {live.lastError}</Text>
      ) : null}

      <View style={styles.grid}>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>RPM</Text>
          <Text style={styles.metricValue}>
            {live.rpm !== null ? Math.round(live.rpm).toLocaleString() : '----'}
          </Text>
          <Text style={styles.metricUnit}>rpm</Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>SPEED</Text>
          <Text style={styles.metricValue}>
            {live.speedKmh !== null ? Math.round(live.speedKmh) : '--'}
          </Text>
          <Text style={styles.metricUnit}>km/h</Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>MAP</Text>
          <Text style={styles.metricValue}>
            {live.mapKpa !== null ? Math.round(live.mapKpa) : '--'}
          </Text>
          <Text style={styles.metricUnit}>kPa</Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>THROTTLE</Text>
          <Text style={styles.metricValue}>
            {live.throttlePct !== null ? live.throttlePct.toFixed(1) : '--'}
          </Text>
          <Text style={styles.metricUnit}>%</Text>
        </View>
      </View>

      <View style={styles.stripCard}>
        <Text style={styles.sectionLabel}>HEALTH & SLOW VALUES</Text>
        <View style={styles.kvRow}>
          <Text style={styles.kvText}>
            STFT:{' '}
            <Text style={styles.kvVal}>
              {live.stftB1Pct !== null
                ? `${live.stftB1Pct >= 0 ? '+' : ''}${live.stftB1Pct.toFixed(1)}%`
                : '--'}
            </Text>
          </Text>
          <Text style={styles.kvText}>
            Oil:{' '}
            <Text style={styles.kvVal}>
              {live.oilTempC !== null ? `${live.oilTempC}°C` : '--'}
            </Text>
          </Text>
          <Text style={styles.kvText}>
            IAT:{' '}
            <Text style={styles.kvVal}>
              {live.iatC !== null ? `${live.iatC}°C` : '--'}
            </Text>
          </Text>
        </View>
        <View style={styles.kvRow}>
          <Text style={styles.kvText}>
            Fuel Sys: <Text style={styles.kvVal}>{live.fuelSys ?? '--'}</Text>
          </Text>
          <Text
            style={[
              styles.kvText,
              health?.milOn ? styles.textDanger : styles.textSuccess,
            ]}>
            {health
              ? `MIL ${health.milOn ? 'ON' : 'OFF'} · ${health.dtcCount ?? '?'} DTC · ${health.milDistanceKm ?? '?'} km`
              : 'Health: pending'}
          </Text>
        </View>
      </View>

      <View style={styles.fuelCard}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionLabel}>
            EST. FUEL ({fuelModelLabel})
          </Text>
          <Pressable style={styles.chipButton} onPress={onFullTankReset}>
            <Text style={styles.chipButtonText}>
              Full Tank ({fuelTank.capacityL.toFixed(0)}L)
            </Text>
          </Pressable>
        </View>

        <View style={styles.fuelRow}>
          <View style={styles.fuelStat}>
            <Text style={styles.fuelValue}>
              {live.estFuelLh !== null ? live.estFuelLh.toFixed(2) : '--'}
            </Text>
            <Text style={styles.metricUnit}>est. L/h</Text>
          </View>
          <View style={styles.fuelStat}>
            <Text style={styles.fuelValue}>
              {live.estKmpl !== null ? live.estKmpl.toFixed(1) : '--'}
            </Text>
            <Text style={styles.metricUnit}>est. km/L</Text>
          </View>
          <View style={styles.fuelStat}>
            <Text style={styles.fuelValue}>
              {live.estFuelUsedL.toFixed(3)}
            </Text>
            <Text style={styles.metricUnit}>ride L</Text>
          </View>
        </View>

        <View style={styles.barTrack}>
          <View
            style={[
              styles.barFill,
              { width: `${tankPct}%` },
              fuelTank.remainingL <= fuelTank.reserveL && styles.barFillLow,
            ]}
          />
        </View>
        <View style={styles.rowBetween}>
          <Text style={styles.monoSmall}>
            Tank: {fuelTank.remainingL.toFixed(2)} /{' '}
            {fuelTank.capacityL.toFixed(1)} L (res {fuelTank.reserveL.toFixed(1)}L)
          </Text>
          <Text style={styles.monoSmall}>
            Est. range: {estRangeKm !== null ? `~${estRangeKm} km` : '--'}
          </Text>
        </View>
      </View>

      <Text style={styles.sectionTitle}>
        Logged PIDs ({fastCount} fast · {slowCount} slow / {orderedPids.length})
      </Text>

      <View style={styles.presetRow}>
        <Pressable
          style={styles.presetChip}
          onPress={() => onApplyPidPreset('core3')}>
          <Text style={styles.presetChipText}>Fast 4 (Batch)</Text>
        </Pressable>
        <Pressable
          style={styles.presetChip}
          onPress={() => onApplyPidPreset('core4')}>
          <Text style={styles.presetChipText}>+ Throttle</Text>
        </Pressable>
        <Pressable
          style={styles.presetChip}
          onPress={() => onApplyPidPreset('allFast')}>
          <Text style={styles.presetChipText}>All Fast</Text>
        </Pressable>
        <Pressable
          style={styles.presetChip}
          onPress={() => onApplyPidPreset('none')}>
          <Text style={styles.presetChipText}>None</Text>
        </Pressable>
      </View>

      {orderedPids.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.mutedText}>
            Initialize ELM327 in Scanner to discover and toggle your bike's
            PIDs. Every toggled PID is saved straight into the active CSV.
          </Text>
        </View>
      ) : (
        orderedPids.map(pid => {
          const meta = getPidMeta(pid);
          const mode = pidModes[pid] ?? 'off';
          const isOn = mode !== 'off';
          const m = pidMetrics[pid];
          const hz = pidRatesHz[pid] ?? 0;

          return (
            <View
              key={pid}
              style={[
                styles.pidRow,
                mode === 'fast'
                  ? styles.pidRowFast
                  : mode === 'slow'
                  ? styles.pidRowSlow
                  : null,
              ]}>
              <View style={styles.pidLeft}>
                <View style={styles.pidTitleLine}>
                  <Text style={styles.pidCode}>{meta.command}</Text>
                  <Text style={styles.pidName} numberOfLines={1}>
                    {meta.shortName}
                  </Text>
                  {isOn ? (
                    <Pressable
                      style={[
                        styles.tierChip,
                        mode === 'fast'
                          ? styles.tierChipFast
                          : styles.tierChipSlow,
                      ]}
                      onPress={() => onTogglePidTier(pid)}>
                      <Text
                        style={[
                          styles.tierChipText,
                          mode === 'fast'
                            ? styles.textSuccess
                            : styles.textWarning,
                        ]}>
                        {mode === 'fast'
                          ? 'FAST'
                          : `SLOW ${Math.round(getSlowIntervalMs(pid) / 1000)}s`}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                <Text
                  style={[
                    styles.pidValue,
                    m?.lastError ? styles.textDanger : null,
                  ]}
                  numberOfLines={1}>
                  {m?.formatted ?? '--'}
                </Text>

                <Text style={styles.pidMeta} numberOfLines={1}>
                  {hz.toFixed(2)} Hz · avg {m?.avgLatencyMs ?? '--'}ms · n=
                  {m?.samples ?? 0}
                  {m && m.errors > 0 ? ` · err=${m.errors}` : ''}
                </Text>
              </View>

              <Switch
                value={isOn}
                onValueChange={() => onTogglePid(pid)}
                trackColor={{ false: colors.border, true: colors.accent }}
                thumbColor="#FFFFFF"
              />
            </View>
          );
        })
      )}

      <Text style={styles.sectionTitle}>
        Saved Ride CSVs ({savedRides.length})
      </Text>

      {savedRides.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.mutedText}>
            No saved rides yet. Connect to your bike to auto-record a CSV.
          </Text>
        </View>
      ) : (
        savedRides.map(ride => {
          const isCurrent = activeRide?.id === ride.id;
          return (
            <View
              key={ride.id}
              style={[styles.rideItem, isCurrent && styles.rideItemActive]}>
              <View style={styles.flex1}>
                <Text style={styles.rideName}>
                  {formatTimestamp(ride.startedAtMs)} ·{' '}
                  {formatDuration(ride.startedAtMs, ride.endedAtMs, isCurrent)}
                  {isCurrent ? ' (live)' : ''}
                </Text>
                <Text style={styles.monoSmall}>
                  {ride.rowCount} rows · {ride.distanceEstKm.toFixed(2)} km ·{' '}
                  {ride.estFuelUsedL.toFixed(3)} L · max {ride.maxRpm} rpm
                  {ride.maxOilTempC !== null ? ` · oil ${ride.maxOilTempC}°C` : ''}
                </Text>
              </View>
              <View style={styles.rideActions}>
                <Pressable
                  style={styles.shareChip}
                  onPress={() => onShareRide(ride)}>
                  <Text style={styles.shareChipText}>CSV</Text>
                </Pressable>
                {!isCurrent ? (
                  <Pressable
                    style={styles.deleteChip}
                    onPress={() => onDeleteRide(ride)}>
                    <Text style={styles.deleteChipText}>Del</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, gap: 10, paddingBottom: 40 },
  flex1: { flex: 1, gap: 3 },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  reconnectBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.warningSoft,
    borderColor: colors.warning,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  reconnectText: { flex: 1, color: colors.warning, fontSize: 12, fontWeight: '600' },
  offlineCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 8,
  },
  offlineTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  offlineBody: { color: colors.textMuted, fontSize: 12 },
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
    fontSize: 17,
    fontWeight: '700',
    fontFamily: monoFont,
  },
  logBar: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  logStatusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  awakeRow: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  awakeTitle: { color: colors.text, fontSize: 13, fontWeight: '600' },
  awakeHint: { color: colors.textMuted, fontSize: 11 },
  logStatusLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  recDot: { width: 10, height: 10, borderRadius: 5 },
  recDotOn: { backgroundColor: colors.danger },
  recDotWarn: { backgroundColor: colors.warning },
  recDotOff: { backgroundColor: colors.textMuted },
  logStatusTitle: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  controlsRow: { flexDirection: 'row', gap: 8 },
  primaryButton: {
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  secondaryButton: {
    flex: 1,
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryButtonText: { color: colors.text, fontSize: 14, fontWeight: '700' },
  dangerButton: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  dangerButtonText: { color: colors.danger, fontSize: 14, fontWeight: '700' },
  disabled: { opacity: 0.4 },
  lastErrorText: { color: colors.warning, fontSize: 11, fontFamily: monoFont },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metricCard: {
    width: '48.7%',
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
    gap: 2,
  },
  metricLabel: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  metricValue: {
    color: colors.text,
    fontSize: 32,
    fontWeight: '700',
    fontFamily: monoFont,
  },
  metricUnit: { color: colors.textMuted, fontSize: 11 },
  stripCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  sectionLabel: {
    color: colors.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  kvText: { color: colors.textMuted, fontSize: 12, fontFamily: monoFont },
  kvVal: { color: colors.text, fontWeight: '700' },
  fuelCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  fuelRow: { flexDirection: 'row', justifyContent: 'space-around' },
  fuelStat: { alignItems: 'center' },
  fuelValue: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '700',
    fontFamily: monoFont,
  },
  barTrack: {
    width: '100%',
    height: 10,
    backgroundColor: colors.bg,
    borderRadius: 5,
    overflow: 'hidden',
  },
  barFill: { height: '100%', backgroundColor: colors.success, borderRadius: 5 },
  barFillLow: { backgroundColor: colors.danger },
  chipButton: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipButtonText: { color: colors.text, fontSize: 11, fontWeight: '700' },
  sectionTitle: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginTop: 6,
  },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  presetChip: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  presetChipText: {
    color: colors.text,
    fontSize: 11,
    fontWeight: '700',
    fontFamily: monoFont,
  },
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
  pidRowFast: {
    borderColor: colors.success,
    backgroundColor: '#0E1F1A',
  },
  pidRowSlow: {
    borderColor: colors.warning,
    backgroundColor: '#1E1A0F',
  },
  pidLeft: { flex: 1, gap: 2 },
  pidTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pidCode: {
    color: colors.accent,
    fontFamily: monoFont,
    fontSize: 12,
    fontWeight: '700',
  },
  pidName: { color: colors.text, fontSize: 14, fontWeight: '600', flexShrink: 1 },
  tierChip: {
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
  },
  tierChipFast: {
    backgroundColor: colors.successSoft,
    borderColor: colors.success,
  },
  tierChipSlow: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warning,
  },
  tierChipText: { fontSize: 9, fontWeight: '800', fontFamily: monoFont },
  pidValue: {
    color: colors.text,
    fontFamily: monoFont,
    fontSize: 17,
    fontWeight: '700',
  },
  pidMeta: { color: colors.textMuted, fontFamily: monoFont, fontSize: 10 },
  emptyCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
  },
  mutedText: { color: colors.textMuted, fontSize: 12 },
  rideItem: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rideItemActive: { borderColor: colors.danger },
  rideName: { color: colors.text, fontSize: 13, fontWeight: '700' },
  monoSmall: { color: colors.textMuted, fontSize: 11, fontFamily: monoFont },
  rideActions: { flexDirection: 'row', gap: 6 },
  shareChip: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  shareChipText: { color: colors.text, fontSize: 11, fontWeight: '700' },
  deleteChip: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  deleteChipText: { color: colors.danger, fontSize: 11, fontWeight: '700' },
  textSuccess: { color: colors.success },
  textWarning: { color: colors.warning },
  textAccent: { color: colors.accent },
  textDanger: { color: colors.danger },
});
