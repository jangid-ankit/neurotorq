import React, {useCallback} from 'react';
import {StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {useFocusEffect} from '@react-navigation/native';
import {Button, Text} from 'react-native-paper';

import {Surface} from '../../components/ui';

import {useTheme} from '../../hooks';
import {modelStore} from '../../store';
import {estimateSweepHz} from '../../telemetry/tieredPoller';
import {telemetryStore} from '../../telemetry/TelemetryStore';
import {LiveRideValues, RideScreen} from './RideScreen';
import {monoFont} from './theme';

export const NeuroTorqRideTab: React.FC = observer(() => {
  const theme = useTheme();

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
    <View style={[styles.root, {backgroundColor: theme.colors.background}]}>
      <Surface
        elevation={1}
        style={[
          styles.pillBar,
          {
            backgroundColor: theme.colors.surface,
            borderBottomColor: theme.colors.outlineVariant,
          },
        ]}>
        <Text
          numberOfLines={1}
          variant="bodySmall"
          style={[
            styles.pillText,
            styles.pillFlex,
            {color: theme.colors.onSurfaceVariant},
          ]}>
          LLM:{' '}
          {modelStore.context
            ? (modelStore.activeModel?.name ?? 'loaded')
            : 'none'}
        </Text>
        <Text
          variant="bodySmall"
          style={[styles.pillText, {color: theme.colors.onSurfaceVariant}]}>
          Fuel:{' '}
          {telemetryStore.fuelModelMode === 'ols'
            ? 'OLS (R²=0.84)'
            : 'Speed-Density'}
        </Text>
        <Button
          compact
          mode={telemetryStore.isMockMode ? 'contained' : 'outlined'}
          buttonColor={
            telemetryStore.isMockMode ? theme.colors.error : undefined
          }
          textColor={
            telemetryStore.isMockMode ? theme.colors.onError : undefined
          }
          onPress={handleToggleMockRide}>
          {telemetryStore.isMockMode ? 'Stop Mock' : 'Mock Ride'}
        </Button>
      </Surface>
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
  },
  pillBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pillText: {
    fontFamily: monoFont,
    fontSize: 11,
  },
  pillFlex: {
    flexShrink: 1,
  },
});
