import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {observer} from 'mobx-react';

import {hondaBTU} from '../../native/hondaBTU';
import {telemetryStore} from '../../telemetry/TelemetryStore';
import {HondaPanel} from './HondaPanel';
import {RawConsoleScreen} from './RawConsoleScreen';
import {ScannerScreen} from './ScannerScreen';
import {colors} from './theme';

export const NeuroTorqScannerTab: React.FC = observer(() => {
  const [subTab, setSubTab] = useState<'scanner' | 'console' | 'honda'>(
    'scanner',
  );

  const connectedDevice = telemetryStore.connectedDeviceId
    ? {
        id: telemetryStore.connectedDeviceId,
        name: telemetryStore.connectedDeviceName,
        rssi: -100,
        serviceUUIDs: [],
      }
    : null;

  return (
    <View style={styles.root}>
      <View style={styles.segment}>
        <Pressable
          style={[styles.segBtn, subTab === 'scanner' && styles.segBtnActive]}
          onPress={() => setSubTab('scanner')}>
          <Text
            style={[
              styles.segText,
              subTab === 'scanner' && styles.segTextActive,
            ]}>
            BLE Scanner
          </Text>
        </Pressable>
        <Pressable
          style={[styles.segBtn, subTab === 'console' && styles.segBtnActive]}
          onPress={() => setSubTab('console')}>
          <Text
            style={[
              styles.segText,
              subTab === 'console' && styles.segTextActive,
            ]}>
            Raw ELM Console
          </Text>
        </Pressable>
        {hondaBTU.supported && (
          <Pressable
            style={[styles.segBtn, subTab === 'honda' && styles.segBtnActive]}
            onPress={() => setSubTab('honda')}>
            <Text
              style={[
                styles.segText,
                subTab === 'honda' && styles.segTextActive,
              ]}>
              Honda BTU
            </Text>
          </Pressable>
        )}
      </View>

      {subTab === 'scanner' ? (
        <ScannerScreen
          bleState={telemetryStore.bleState}
          scanning={telemetryStore.isScanning}
          devices={telemetryStore.devices}
          connectingDeviceId={telemetryStore.connectingDeviceId}
          connectedDevice={connectedDevice}
          gattProfile={telemetryStore.gattProfile}
          endpoints={telemetryStore.selectedEndpoints}
          initializing={Boolean(telemetryStore.connectingDeviceId)}
          initReport={telemetryStore.initReport}
          statusMessage={
            telemetryStore.errorMessage ?? telemetryStore.statusMessage
          }
          onScan={() => telemetryStore.startScan()}
          onStopScan={() => telemetryStore.stopScan()}
          onConnect={device => telemetryStore.connectDevice(device)}
          onDisconnect={() => telemetryStore.disconnect()}
          onSelectRx={() => {}}
          onSelectTx={() => {}}
          onToggleWriteWithoutResponse={() => {}}
          onInitializeElm={() => {
            if (telemetryStore.connectedDeviceId) {
              telemetryStore.startPolling();
            }
          }}
        />
      ) : subTab === 'honda' ? (
        <HondaPanel />
      ) : telemetryStore.elmClient ? (
        <RawConsoleScreen client={telemetryStore.elmClient} />
      ) : (
        <View style={styles.emptyConsole}>
          <Text style={styles.segText}>Connect an OBD2 adapter first.</Text>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  segment: {
    flexDirection: 'row',
    margin: 12,
    borderRadius: 10,
    backgroundColor: colors.surface,
    padding: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
  },
  segBtnActive: {
    backgroundColor: colors.accent,
  },
  segText: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  segTextActive: {
    color: '#0B0F19',
  },
  emptyConsole: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
