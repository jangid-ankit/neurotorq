import React, {useEffect} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import {observer} from 'mobx-react';

import {
  modelSwitcherStore,
  type RouterStrategy,
} from '../../store/ModelSwitcherStore';
import {getPowerTelemetryLogPath} from '../../telemetry/powerTelemetryLog';
import {telemetryStore} from '../../telemetry/TelemetryStore';
import {colors, monoFont} from './theme';

const STRATEGIES: Array<{key: RouterStrategy; title: string; desc: string}> = [
  {
    key: 'single-swap',
    title: 'Single-Swap (Lowest Idle RAM)',
    desc: 'One model loaded at a time. Swaps LFM2.5-350M ↔ LFM3-1.7B on demand.',
  },
  {
    key: 'dual-resident',
    title: 'Dual-Resident (Fastest Switch)',
    desc: 'Keeps LFM2.5-350M resident (~229 MB) beside 1.7B for instant routing.',
  },
  {
    key: 'force-350m',
    title: 'Force LFM2.5-350M (Baseline)',
    desc: 'Always use 350M to benchmark minimum battery & thermal draw.',
  },
  {
    key: 'force-1.7b',
    title: 'Force LFM3-1.7B (Baseline)',
    desc: 'Always use 1.7B (respects thermal downshift if enabled).',
  },
];

export const PowerLabScreen: React.FC = observer(() => {
  useEffect(() => {
    modelSwitcherStore.refreshPowerState().catch(() => {});
  }, []);

  const power = modelSwitcherStore.lastPowerState;
  const tiny = modelSwitcherStore.resolvedTinyModel;
  const main = modelSwitcherStore.resolvedMainModel;

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.sectionTitle}>Model Router & Power Balancing</Text>
      {STRATEGIES.map(item => {
        const active = modelSwitcherStore.strategy === item.key;
        return (
          <Pressable
            key={item.key}
            style={[styles.card, active && styles.cardActive]}
            onPress={() => modelSwitcherStore.setStrategy(item.key)}>
            <Text style={styles.cardTitle}>
              {active ? '● ' : '○ '}
              {item.title}
            </Text>
            <Text style={styles.cardDesc}>{item.desc}</Text>
          </Pressable>
        );
      })}

      <Text style={styles.sectionTitle}>Efficiency Guardrails</Text>
      <View style={styles.toggleRow}>
        <View style={styles.toggleInfo}>
          <Text style={styles.cardTitle}>Deterministic Zero-LLM Fast-Path</Text>
          <Text style={styles.cardDesc}>
            Answer RPM, speed, oil temp, fuel range & DTCs instantly with 0 GPU power.
          </Text>
        </View>
        <Switch
          value={modelSwitcherStore.deterministicFastPathEnabled}
          onValueChange={v => modelSwitcherStore.setDeterministicFastPath(v)}
        />
      </View>

      <View style={styles.toggleRow}>
        <View style={styles.toggleInfo}>
          <Text style={styles.cardTitle}>Thermal & Low-Power Auto-Downshift</Text>
          <Text style={styles.cardDesc}>
            Cap to 350M when iOS reports serious/critical heat, LPM, or ≤15% battery.
          </Text>
        </View>
        <Switch
          value={modelSwitcherStore.thermalAutoDownshift}
          onValueChange={v => modelSwitcherStore.setThermalAutoDownshift(v)}
        />
      </View>

      <View style={styles.toggleRow}>
        <View style={styles.toggleInfo}>
          <Text style={styles.cardTitle}>Inject Compact Live Bike Snapshot</Text>
          <Text style={styles.cardDesc}>
            Appends ~100-token live OBD2 summary at prompt end (KV-cache friendly).
          </Text>
        </View>
        <Switch
          value={modelSwitcherStore.injectLiveTelemetrySnapshot}
          onValueChange={v => modelSwitcherStore.setInjectLiveTelemetrySnapshot(v)}
        />
      </View>

      <Text style={styles.sectionTitle}>Fuel Estimation Model (Honda CB350RS)</Text>
      <View style={styles.fuelRow}>
        <Pressable
          style={[
            styles.fuelBtn,
            telemetryStore.fuelModelMode === 'ols' && styles.cardActive,
          ]}
          onPress={() => telemetryStore.setFuelModelMode('ols')}>
          <Text style={styles.cardTitle}>OLS Regression</Text>
          <Text style={styles.cardDesc}>
            0.009 + 6.722e-5 × (RPM × MAP_psi){'\n'}Test R²=0.887 · Out-of-sample 0.844
          </Text>
        </Pressable>
        <Pressable
          style={[
            styles.fuelBtn,
            telemetryStore.fuelModelMode === 'speed-density' &&
              styles.cardActive,
          ]}
          onPress={() => telemetryStore.setFuelModelMode('speed-density')}>
          <Text style={styles.cardTitle}>Speed-Density</Text>
          <Text style={styles.cardDesc}>
            Ideal gas law physics (348.36cc, VE 0.80, IAT & STFT compensated)
          </Text>
        </Pressable>
      </View>

      <Text style={styles.sectionTitle}>Live Diagnostics</Text>
      <View style={styles.card}>
        <Text style={styles.mono}>
          350M slot: {tiny ? tiny.name : 'Not downloaded'}
          {'\n'}1.7B slot: {main ? main.name : 'Not downloaded'}
          {'\n'}Resident 350M ctx:{' '}
          {modelSwitcherStore.tinyContext ? 'LOADED' : 'unloaded'}
          {'\n'}Last route: {modelSwitcherStore.lastTier ?? '--'} (
          {modelSwitcherStore.lastReason}, swap {modelSwitcherStore.lastSwapMs}ms)
          {'\n'}Thermal: {power?.thermalState ?? '--'} | LPM:{' '}
          {power?.lowPowerMode ? 'ON' : 'OFF'} | Batt:{' '}
          {power && power.batteryLevel >= 0
            ? `${Math.round(power.batteryLevel * 100)}% (${power.batteryState})`
            : '--'}
          {'\n'}Log: {getPowerTelemetryLogPath()}
        </Text>
        <Pressable
          style={styles.refreshBtn}
          onPress={() => modelSwitcherStore.refreshPowerState()}>
          <Text style={styles.refreshText}>Refresh Power State</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: colors.bg},
  content: {padding: 14, paddingBottom: 40, gap: 10},
  sectionTitle: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginTop: 8,
  },
  card: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardActive: {
    borderColor: colors.accent,
    backgroundColor: colors.surface,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  cardDesc: {
    color: colors.textMuted,
    fontSize: 12,
    marginTop: 3,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surfaceAlt,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  toggleInfo: {flex: 1},
  fuelRow: {flexDirection: 'row', gap: 10},
  fuelBtn: {
    flex: 1,
    backgroundColor: colors.surfaceAlt,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  mono: {
    color: colors.text,
    fontSize: 11,
    fontFamily: monoFont,
    lineHeight: 18,
  },
  refreshBtn: {
    marginTop: 10,
    backgroundColor: colors.accent,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  refreshText: {
    color: '#0B0F19',
    fontWeight: '700',
    fontSize: 12,
  },
});
