import React, {useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {SegmentedButtons, Text} from 'react-native-paper';

import {useTheme} from '../../hooks';
import {hondaBTU} from '../../native/hondaBTU';
import {telemetryStore} from '../../telemetry/TelemetryStore';
import {HondaPanel} from './HondaPanel';
import {RawConsoleScreen} from './RawConsoleScreen';
import {ScannerScreen} from './ScannerScreen';

export const NeuroTorqScannerTab: React.FC = observer(() => {
  const theme = useTheme();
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

  const buttons = [
    {value: 'scanner', label: 'BLE Scanner'},
    {value: 'console', label: 'ELM Console'},
    ...(hondaBTU.supported ? [{value: 'honda', label: 'Honda BTU'}] : []),
  ];

  return (
    <View style={[styles.root, {backgroundColor: theme.colors.background}]}>
      <View style={styles.segmentWrap}>
        <SegmentedButtons
          value={subTab}
          onValueChange={v => setSubTab(v as 'scanner' | 'console' | 'honda')}
          buttons={buttons}
        />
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
          <Text
            variant="bodyMedium"
            style={{color: theme.colors.onSurfaceVariant}}>
            Connect an OBD2 adapter first.
          </Text>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  segmentWrap: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  emptyConsole: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
