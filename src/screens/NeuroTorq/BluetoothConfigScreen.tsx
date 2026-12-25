import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {
  Button,
  Card,
  Divider,
  Icon,
  List,
  Switch,
  Text,
  TextInput,
} from 'react-native-paper';

import {useTheme} from '../../hooks';
import {hondaBTU, type HondaState} from '../../native/hondaBTU';
import {voiceModeStore} from '../../store';
import {telemetryStore} from '../../telemetry/TelemetryStore';
import {monoFont} from './theme';
import {RawConsoleScreen} from './RawConsoleScreen';
import {ScannerScreen} from './ScannerScreen';

function shortDeviceId(deviceId: string): string {
  return deviceId.length > 16 ? `…${deviceId.slice(-8)}` : deviceId;
}

const SectionHeader: React.FC<{
  icon: string;
  title: string;
  subtitle: string;
}> = ({icon, title, subtitle}) => {
  const theme = useTheme();
  return (
    <View style={styles.sectionHeader}>
      <View
        style={[
          styles.sectionIconWrap,
          {backgroundColor: theme.colors.surfaceVariant},
        ]}>
        <Icon source={icon} size={20} color={theme.colors.primary} />
      </View>
      <View style={styles.sectionHeaderText}>
        <Text variant="titleMedium">{title}</Text>
        <Text
          variant="bodySmall"
          numberOfLines={2}
          style={{color: theme.colors.onSurfaceVariant}}>
          {subtitle}
        </Text>
      </View>
    </View>
  );
};

export const BluetoothConfigScreen: React.FC = observer(() => {
  const theme = useTheme();
  const [hondaInfo, setHondaInfo] = useState<HondaState>();
  const [bikeDraft, setBikeDraft] = useState(voiceModeStore.bikeDisplayName);
  const [scannerExpanded, setScannerExpanded] = useState(false);
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(false);

  useEffect(() => {
    if (!hondaBTU.supported) {
      return;
    }
    return hondaBTU.observe(setHondaInfo);
  }, []);

  const connectedDevice = telemetryStore.connectedDeviceId
    ? {
        id: telemetryStore.connectedDeviceId,
        name: telemetryStore.connectedDeviceName,
        rssi: -100,
        serviceUUIDs: [],
      }
    : null;

  const commitBikeName = () => {
    const cleaned = bikeDraft.trim() || 'CB350RS';
    setBikeDraft(cleaned);
    voiceModeStore.setBikeDisplayName(cleaned);
  };

  return (
    <ScrollView
      style={[styles.root, {backgroundColor: theme.colors.background}]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      {/* 1. Bike Profile */}
      <Card mode="outlined" style={styles.card}>
        <Card.Content style={styles.cardContent}>
          <SectionHeader
            icon="motorbike"
            title="Bike Profile"
            subtitle="Name & Honda handlebar switch pairing"
          />

          <TextInput
            mode="outlined"
            dense
            label="Bike display name"
            value={bikeDraft}
            onChangeText={setBikeDraft}
            onBlur={commitBikeName}
            onSubmitEditing={commitBikeName}
            returnKeyType="done"
            placeholder="CB350RS"
          />

          {hondaBTU.supported ? (
            <>
              <View style={styles.row}>
                <View style={styles.rowText}>
                  <Text variant="bodyLarge">Honda BTU</Text>
                  <Text
                    variant="bodySmall"
                    style={{color: theme.colors.onSurfaceVariant}}>
                    {hondaInfo
                      ? `${hondaInfo.device} · ${hondaInfo.state}`
                      : 'Waiting for native status'}
                  </Text>
                </View>
                <Switch
                  accessibilityLabel="Connect Honda handlebar switches"
                  value={Boolean(hondaInfo?.enabled)}
                  onValueChange={hondaBTU.setEnabled}
                />
              </View>

              {hondaInfo?.canRequestMode ? (
                <Button
                  mode="contained-tonal"
                  icon="phone-bluetooth"
                  contentStyle={styles.buttonContent}
                  onPress={hondaBTU.requestPhoneMode}>
                  Request phone mode
                </Button>
              ) : null}

              <View style={styles.row}>
                <View style={styles.rowText}>
                  <Text variant="bodyLarge">Voice on ENT tap</Text>
                  <Text
                    variant="bodySmall"
                    style={{color: theme.colors.onSurfaceVariant}}>
                    Short tap ENT triggers Ride Voice
                  </Text>
                </View>
                <Switch
                  accessibilityLabel="Voice on ENT tap"
                  value={Boolean(hondaInfo?.allowTap)}
                  onValueChange={hondaBTU.setAllowTap}
                />
              </View>

              <View style={styles.row}>
                <View style={styles.rowText}>
                  <Text variant="bodyLarge">Auto-enable Phone mode</Text>
                  <Text
                    variant="bodySmall"
                    style={{color: theme.colors.onSurfaceVariant}}>
                    Route ENT to NeuroTorq after tapping Connect
                  </Text>
                </View>
                <Switch
                  accessibilityLabel="Auto-enable Phone mode"
                  value={voiceModeStore.autoRequestPhoneMode}
                  onValueChange={v => voiceModeStore.setAutoRequestPhoneMode(v)}
                />
              </View>
            </>
          ) : (
            <Text
              variant="bodySmall"
              style={{color: theme.colors.onSurfaceVariant}}>
              Honda BTU controls are available on iOS builds only.
            </Text>
          )}
        </Card.Content>
      </Card>

      {/* 2. Default OBD2 Adapter */}
      <Card mode="outlined" style={styles.card}>
        <Card.Content style={styles.cardContent}>
          <SectionHeader
            icon="bluetooth"
            title="Default OBD2 Adapter"
            subtitle={
              telemetryStore.lastAdapter
                ? `${telemetryStore.lastAdapter.name ?? 'Unnamed'} · ${shortDeviceId(telemetryStore.lastAdapter.deviceId)}`
                : 'No default adapter saved yet'
            }
          />

          <View style={styles.buttonRow}>
            <Button
              mode="contained-tonal"
              style={styles.buttonHalf}
              contentStyle={styles.buttonContent}
              icon={
                telemetryStore.connectedDeviceId
                  ? 'link-off'
                  : 'bluetooth-connect'
              }
              onPress={() => {
                if (telemetryStore.connectedDeviceId) {
                  telemetryStore.disconnect();
                } else {
                  telemetryStore.reconnectLastAdapter();
                }
              }}
              disabled={
                !telemetryStore.connectedDeviceId && !telemetryStore.lastAdapter
              }>
              {telemetryStore.connectedDeviceId ? 'Disconnect' : 'Reconnect'}
            </Button>
            <Button
              mode="outlined"
              style={styles.buttonHalf}
              contentStyle={styles.buttonContent}
              icon={scannerExpanded ? 'chevron-up' : 'magnify'}
              onPress={() => setScannerExpanded(prev => !prev)}>
              {scannerExpanded ? 'Hide Scanner' : 'Scan / Change'}
            </Button>
          </View>
        </Card.Content>

        {scannerExpanded ? (
          <View>
            <Divider />
            <ScannerScreen
              embedded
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
          </View>
        ) : null}
      </Card>

      {/* 3. Diagnostics (collapsed by default) */}
      <Card mode="outlined" style={styles.card}>
        <List.Accordion
          title="Diagnostics"
          description="Honda hex packets & ELM console"
          expanded={diagnosticsExpanded}
          onPress={() => setDiagnosticsExpanded(prev => !prev)}
          style={styles.accordion}
          left={props => (
            <List.Icon {...props} icon="console" style={styles.accordionIcon} />
          )}>
          <Divider />
          <View style={styles.diagnosticsBody}>
            <View style={styles.diagSection}>
              <Text variant="titleSmall">Honda BTU Packet Trace</Text>
              <Text variant="bodySmall" style={styles.mono}>
                Last button (hex): {hondaInfo?.packet ?? '—'}
              </Text>
              <Text variant="bodySmall" style={styles.mono}>
                Last gesture: {hondaInfo?.gesture ?? '—'}
              </Text>
              <Text variant="bodySmall" style={styles.mono}>
                Packets since connect: {hondaInfo?.count ?? 0}
              </Text>
              <Text
                selectable
                variant="bodySmall"
                style={[styles.mono, {color: theme.colors.onSurfaceVariant}]}>
                {hondaInfo?.recent?.join('\n') || 'No packets yet'}
              </Text>
            </View>

            <Divider />

            <View style={styles.diagSection}>
              <Text variant="titleSmall">Raw ELM Console</Text>
              {telemetryStore.elmClient ? (
                <View style={styles.embeddedConsole}>
                  <RawConsoleScreen client={telemetryStore.elmClient} />
                </View>
              ) : (
                <Text
                  variant="bodySmall"
                  style={{color: theme.colors.onSurfaceVariant}}>
                  Connect an OBD2 adapter first to send raw AT/OBD commands.
                </Text>
              )}
            </View>
          </View>
        </List.Accordion>
      </Card>
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 16,
    paddingBottom: 36,
  },
  card: {
    overflow: 'hidden',
  },
  cardContent: {
    paddingHorizontal: 16,
    paddingVertical: 16,
    gap: 14,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  sectionIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHeaderText: {
    flex: 1,
    gap: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  buttonHalf: {
    flex: 1,
  },
  buttonContent: {
    minHeight: 42,
  },
  accordion: {
    paddingVertical: 6,
    paddingHorizontal: 16,
  },
  accordionIcon: {
    marginLeft: 0,
    marginRight: 8,
  },
  diagnosticsBody: {
    paddingHorizontal: 16,
    paddingVertical: 16,
    gap: 14,
  },
  diagSection: {
    gap: 6,
  },
  mono: {
    fontFamily: monoFont,
  },
  embeddedConsole: {
    height: 360,
  },
});
