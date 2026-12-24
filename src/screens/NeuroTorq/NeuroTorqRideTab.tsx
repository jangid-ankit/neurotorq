import React, {useCallback} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {observer} from 'mobx-react';
import {useFocusEffect} from '@react-navigation/native';

import {modelStore} from '../../store';
import {estimateSweepHz} from '../../telemetry/tieredPoller';
import {telemetryStore} from '../../telemetry/TelemetryStore';
import {LiveRideValues, RideScreen} from './RideScreen';
import {colors, monoFont} from './theme';

export const NeuroTorqRideTab: React.FC = observer(() => {
  // Only push 5 Hz UI ticks while this tab is actually visible!
  useFocusEffect(
    useCallback(() => {
      telemetryStore.setRideScreenVisible(true);
      return () => {
        telemetryStore.setRideScreenVisible(false);
      };
    }, []),
  );

  // Subscribe to throttled tick
  void telemetryStore.uiTick;

  const latest = telemetryStore.ringBuffer.getLatest();
  const fastCount = telemetryStore.supportedPids.filter(
    p => telemetryStore.pidModes[p] === 'fast',
  ).length;
  const ride = telemetryStore.activeRide;
  const live: LiveRideValues = {
    rpm: latest?.rpm ?? null,
    speedKmh: latest?.speedKmh ?? null,
    mapKpa: latest?.mapKpa ?? null,
    throttlePct: latest?.throttlePct ?? null,
    stftB1Pct: latest?.stftB1Pct ?? null,
    iatC: latest?.iatC ?? null,
    oilTempC: latest?.oilTempC ?? null,
    fuelSys: telemetryStore.metrics[0x03]?.formatted ?? null,
    estFuelLh: latest?.fuelRateLh ?? null,
    estKmpl: latest?.kmpl ?? null,
    sweepRateHz: telemetryStore.sweepHz,
    cmdRateHz: telemetryStore.cmdRateHz,
    estimatedHz: estimateSweepHz(
      fastCount,
      telemetryStore.avgLatencyMs,
      telemetryStore.interCmdDelayMs,
    ),
    avgLatencyMs: telemetryStore.avgLatencyMs,
    rowCount: ride?.rowCount ?? 0,
    errorCount: ride?.errorCount ?? 0,
    estFuelUsedL: ride?.estFuelUsedL ?? 0,
    distanceEstKm: ride?.distanceEstKm ?? 0,
    lastError: telemetryStore.errorMessage,
  };

  const handleTogglePid = (pid: number) => {
    const cur = telemetryStore.pidModes[pid] ?? 'off';
    telemetryStore.setPidMode(pid, cur === 'off' ? 'fast' : 'off');
  };

  const handleTogglePidTier = (pid: number) => {
    const cur = telemetryStore.pidModes[pid] ?? 'off';
    telemetryStore.setPidMode(pid, cur === 'fast' ? 'slow' : 'fast');
  };

  const handleApplyPreset = (
    preset: 'core3' | 'core4' | 'allFast' | 'none',
  ) => {
    for (const pid of telemetryStore.supportedPids) {
      if (preset === 'none') {
        telemetryStore.setPidMode(pid, 'off');
      } else if (preset === 'allFast') {
        telemetryStore.setPidMode(pid, 'fast');
      } else if (preset === 'core3') {
        telemetryStore.setPidMode(
          pid,
          [0x0c, 0x0d, 0x0b].includes(pid) ? 'fast' : 'off',
        );
      } else {
        telemetryStore.setPidMode(
          pid,
          [0x0c, 0x0d, 0x0b, 0x06].includes(pid) ? 'fast' : 'off',
        );
      }
    }
  };

  const handleToggleMockRide = useCallback(async () => {
    if (telemetryStore.isMockMode) {
      await telemetryStore.stopMockSession();
      return;
    }
    const ok = await telemetryStore.startMockSession();
    if (ok) {
      await telemetryStore.startRideRecording();
    }
  }, []);

  return (
    <View style={styles.root}>
      <View style={styles.pillBar}>
        <Text numberOfLines={1} style={[styles.pillText, styles.pillFlex]}>
          LLM:{' '}
          {modelStore.context
            ? (modelStore.activeModel?.name ?? 'loaded')
            : 'none'}
        </Text>
        <Text style={styles.pillText}>
          Fuel:{' '}
          {telemetryStore.fuelModelMode === 'ols'
            ? 'OLS (R²=0.84)'
            : 'Speed-Density'}
        </Text>
        <Pressable
          onPress={handleToggleMockRide}
          style={[
            styles.mockBtn,
            telemetryStore.isMockMode && styles.mockBtnActive,
          ]}>
          <Text style={styles.mockBtnText}>
            {telemetryStore.isMockMode ? 'Stop Mock' : 'Mock Ride'}
          </Text>
        </Pressable>
      </View>
      <RideScreen
        bleState={telemetryStore.bleState}
        ecuConnected={Boolean(telemetryStore.connectedDeviceId)}
        reconnecting={false}
        reconnectAttempt={0}
        reconnectCountdownSec={null}
        loggingActive={telemetryStore.isRecording}
        loggingPaused={false}
        activeRide={telemetryStore.activeRide}
        live={live}
        health={
          telemetryStore.healthCheck.checkedAtMs > 0
            ? telemetryStore.healthCheck
            : null
        }
        fuelTank={telemetryStore.fuelTank}
        savedRides={telemetryStore.rides}
        supportedPids={telemetryStore.supportedPids}
        pidModes={telemetryStore.pidModes}
        pidMetrics={telemetryStore.metrics}
        pidRatesHz={{}}
        keepScreenAwake={telemetryStore.keepScreenAwake}
        writeWithoutResponse={telemetryStore.writeWithoutResponse}
        fuelModelLabel={
          telemetryStore.fuelModelMode === 'ols'
            ? 'OLS · R²=0.84'
            : 'SPEED-DENSITY'
        }
        onToggleKeepScreenAwake={v => telemetryStore.setKeepAwake(v)}
        onTogglePid={handleTogglePid}
        onTogglePidTier={handleTogglePidTier}
        onApplyPidPreset={handleApplyPreset}
        onStartOrResumeLog={() => telemetryStore.startRideRecording()}
        onPauseLog={() => telemetryStore.stopRideRecording()}
        onStopAndSaveRide={() => telemetryStore.stopRideRecording()}
        onFullTankReset={() => telemetryStore.refillTank()}
        onShareRide={r => telemetryStore.shareRide(r)}
        onDeleteRide={r => telemetryStore.removeRide(r)}
        onReconnectNow={() => telemetryStore.reconnectLastAdapter()}
        canManualReconnect={Boolean(telemetryStore.lastAdapter)}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  pillBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pillText: {
    color: colors.textMuted,
    fontSize: 11,
    fontFamily: monoFont,
  },
  pillFlex: {
    flexShrink: 1,
  },
  mockBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.accent,
  },
  mockBtnActive: {
    backgroundColor: colors.danger,
    borderColor: colors.danger,
  },
  mockBtnText: {
    color: colors.text,
    fontSize: 11,
    fontFamily: monoFont,
  },
});
