import React, {useCallback} from 'react';
import {Alert, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {useFocusEffect} from '@react-navigation/native';

import {useTheme} from '../../hooks';
import {
  estimateSweepHz,
  FAST_TIER_PIDS,
  SLOW_TIER_PIDS,
} from '../../telemetry/tieredPoller';
import {telemetryStore} from '../../telemetry/TelemetryStore';
import {LiveRideValues, RideScreen} from './RideScreen';

export const NeuroTorqRideTab: React.FC = observer(() => {
  const theme = useTheme();

  // Only push 5 Hz UI ticks while this screen is actually visible!
  useFocusEffect(
    useCallback(() => {
      telemetryStore.setRideScreenVisible(true, 'ride-log');
      return () => {
        telemetryStore.setRideScreenVisible(false, 'ride-log');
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
    stftB1Pct: latest?.stftB1Pct ?? null,
    fuelSys: telemetryStore.metrics[0x03]?.formatted ?? null,
    estKmpl: latest?.kmpl ?? null,
    cmdRateHz: telemetryStore.cmdRateHz,
    estimatedHz: estimateSweepHz(
      fastCount,
      telemetryStore.avgLatencyMs,
      telemetryStore.interCmdDelayMs,
    ),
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
    const fastSet = new Set<number>(FAST_TIER_PIDS);
    const slowSet = new Set<number>(SLOW_TIER_PIDS);
    for (const pid of telemetryStore.supportedPids) {
      if (preset === 'none') {
        telemetryStore.setPidMode(pid, 'off');
      } else if (preset === 'allFast') {
        telemetryStore.setPidMode(pid, 'fast');
      } else if (preset === 'core3') {
        telemetryStore.setPidMode(pid, fastSet.has(pid) ? 'fast' : 'off');
      } else {
        telemetryStore.setPidMode(
          pid,
          fastSet.has(pid) ? 'fast' : slowSet.has(pid) ? 'slow' : 'off',
        );
      }
    }
  };

  return (
    <View style={[styles.root, {backgroundColor: theme.colors.background}]}>
      <RideScreen
        bleState={telemetryStore.bleState}
        ecuConnected={Boolean(telemetryStore.connectedDeviceId)}
        isConnecting={Boolean(telemetryStore.connectingDeviceId)}
        connectionStatus={telemetryStore.statusMessage}
        reconnecting={telemetryStore.reconnecting}
        reconnectAttempt={telemetryStore.reconnectAttempt}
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
        writeWithoutResponse={telemetryStore.writeWithoutResponse}
        fuelModelLabel={
          telemetryStore.fuelModelMode === 'ols'
            ? 'OLS · R²=0.84'
            : 'SPEED-DENSITY'
        }
        onTogglePid={handleTogglePid}
        onTogglePidTier={handleTogglePidTier}
        onApplyPidPreset={handleApplyPreset}
        onStartOrResumeLog={() => telemetryStore.startRideRecording()}
        onPauseLog={() => telemetryStore.stopRideRecording()}
        onStopAndSaveRide={() => telemetryStore.stopRideRecording()}
        onFullTankReset={() => telemetryStore.refillTank()}
        onShareRide={r => {
          telemetryStore.shareRide(r).catch(err => {
            Alert.alert(
              'Unable to share CSV',
              err instanceof Error
                ? err.message
                : 'Could not open the share sheet.',
            );
          });
        }}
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
});
