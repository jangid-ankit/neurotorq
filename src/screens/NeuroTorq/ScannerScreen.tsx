import React from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {
  ActivityIndicator,
  Button,
  Card,
  Chip,
  Switch,
  Text,
} from 'react-native-paper';

import {Surface} from '../../components/ui';

import {useTheme} from '../../hooks';
import {
  BleAdapterState,
  CharacteristicInfo,
  DiscoveredDevice,
  GattProfile,
  UartEndpoints,
} from '../../bluetooth/types';
import {ElmInitReport} from '../../obd/types';
import {monoFont} from './theme';

const BT_BASE_SUFFIX = '-0000-1000-8000-00805F9B34FB';

function normalizeUuid(uuid: string): string {
  const upper = uuid.trim().toUpperCase();
  if (upper.length === 4 && /^[0-9A-F]{4}$/.test(upper)) {
    return upper;
  }
  if (
    upper.length === 8 &&
    upper.startsWith('0000') &&
    /^[0-9A-F]{8}$/.test(upper)
  ) {
    return upper.slice(4);
  }
  if (upper.startsWith('0000') && upper.endsWith(BT_BASE_SUFFIX)) {
    return upper.slice(4, 8);
  }
  return upper;
}

function uuidsEqual(a: string, b: string): boolean {
  return normalizeUuid(a) === normalizeUuid(b);
}

function isObdCandidateName(name: string | null): boolean {
  if (!name) {
    return false;
  }
  return /obd|elm|vlink|v-link|veepeak|icar|carista|ios-v|ble-obd|konnwei|mucar|anc/i.test(
    name,
  );
}

function isRxCharacteristic(c: CharacteristicInfo): boolean {
  return c.properties.some(p => {
    const lower = p.toLowerCase();
    return lower === 'notify' || lower === 'indicate';
  });
}

function isTxCharacteristic(c: CharacteristicInfo): boolean {
  return c.properties.some(p => {
    const lower = p.toLowerCase();
    return lower === 'write' || lower === 'writewithoutresponse';
  });
}

interface Props {
  bleState: BleAdapterState;
  scanning: boolean;
  devices: DiscoveredDevice[];
  connectingDeviceId: string | null;
  connectedDevice: DiscoveredDevice | null;
  gattProfile: GattProfile | null;
  endpoints: UartEndpoints | null;
  initializing: boolean;
  initReport: ElmInitReport | null;
  statusMessage: string | null;
  onScan: () => void;
  onStopScan: () => void;
  onConnect: (device: DiscoveredDevice) => void;
  onDisconnect: () => void;
  onSelectRx: (ch: CharacteristicInfo) => void;
  onSelectTx: (ch: CharacteristicInfo) => void;
  onToggleWriteWithoutResponse: (value: boolean) => void;
  onInitializeElm: () => void;
  /** When true, renders without an outer ScrollView (safe inside parent ScrollView). */
  embedded?: boolean;
}

export function ScannerScreen({
  bleState,
  scanning,
  devices,
  connectingDeviceId,
  connectedDevice,
  gattProfile,
  endpoints,
  initializing,
  initReport,
  statusMessage,
  onScan,
  onStopScan,
  onConnect,
  onDisconnect,
  onSelectRx,
  onSelectTx,
  onToggleWriteWithoutResponse,
  onInitializeElm,
  embedded = false,
}: Props): React.JSX.Element {
  const theme = useTheme();

  const sortedDevices = [...devices].sort((a, b) => {
    const aCand = isObdCandidateName(a.name) ? 1 : 0;
    const bCand = isObdCandidateName(b.name) ? 1 : 0;
    if (aCand !== bCand) {
      return bCand - aCand;
    }
    return b.rssi - a.rssi;
  });

  const canScan = bleState === 'on' && !connectedDevice;

  const content = (
    <>
      {statusMessage ? (
        <Surface
          elevation={0}
          style={[
            styles.banner,
            {backgroundColor: theme.colors.primaryContainer},
          ]}>
          <Text
            variant="bodySmall"
            style={{color: theme.colors.onPrimaryContainer}}>
            {statusMessage}
          </Text>
        </Surface>
      ) : null}

      {!connectedDevice ? (
        <>
          <Button
            mode="contained"
            icon={scanning ? 'stop' : 'bluetooth-audio'}
            loading={scanning}
            disabled={!canScan && !scanning}
            onPress={scanning ? onStopScan : onScan}
            contentStyle={styles.primaryContent}>
            {scanning ? 'Stop Scan' : 'Scan Nearby BLE (8s)'}
          </Button>

          <Text
            variant="labelMedium"
            style={[
              styles.sectionTitle,
              {color: theme.colors.onSurfaceVariant},
            ]}>
            Discovered Devices ({sortedDevices.length})
          </Text>

          {sortedDevices.length === 0 ? (
            <Card mode="outlined">
              <Card.Content style={styles.emptyCard}>
                <Text variant="titleSmall">
                  {scanning
                    ? 'Scanning for BLE peripherals…'
                    : 'No devices scanned yet'}
                </Text>
                <Text
                  variant="bodySmall"
                  style={{color: theme.colors.onSurfaceVariant}}>
                  Turn bike ignition ON, force-quit CarScanner, then tap Scan.
                  Both named and unnamed BLE devices will appear here.
                </Text>
              </Card.Content>
            </Card>
          ) : (
            sortedDevices.map(device => {
              const isCandidate = isObdCandidateName(device.name);
              const isConnecting = connectingDeviceId === device.id;
              return (
                <Card
                  key={device.id}
                  mode="outlined"
                  onPress={() => onConnect(device)}
                  disabled={connectingDeviceId !== null}
                  style={
                    isCandidate
                      ? {borderColor: theme.colors.primary}
                      : undefined
                  }>
                  <Card.Content style={styles.deviceCard}>
                    <View style={styles.deviceHeader}>
                      <View style={styles.deviceNameRow}>
                        <Text
                          variant="titleSmall"
                          numberOfLines={1}
                          style={[
                            styles.flexShrink,
                            !device.name && {
                              color: theme.colors.onSurfaceVariant,
                              fontStyle: 'italic',
                            },
                          ]}>
                          {device.name ?? '(Unnamed BLE Device)'}
                        </Text>
                        {isCandidate ? <Chip compact>OBD?</Chip> : null}
                      </View>
                      {isConnecting ? (
                        <ActivityIndicator size="small" />
                      ) : (
                        <Text
                          variant="bodySmall"
                          style={[
                            styles.monoSmall,
                            {color: theme.colors.onSurfaceVariant},
                          ]}>
                          {device.rssi} dBm
                        </Text>
                      )}
                    </View>

                    <Text
                      variant="bodySmall"
                      style={[
                        styles.monoSmall,
                        {color: theme.colors.onSurfaceVariant},
                      ]}
                      numberOfLines={1}>
                      ID: {device.id}
                    </Text>
                    {device.serviceUUIDs.length > 0 ? (
                      <Text
                        variant="bodySmall"
                        style={[
                          styles.monoSmall,
                          {color: theme.colors.onSurfaceVariant},
                        ]}
                        numberOfLines={2}>
                        SVC: {device.serviceUUIDs.map(normalizeUuid).join(', ')}
                      </Text>
                    ) : null}
                  </Card.Content>
                </Card>
              );
            })
          )}
        </>
      ) : (
        <>
          <Card mode="outlined">
            <Card.Content style={styles.rowBetween}>
              <View style={styles.flex1}>
                <Text
                  variant="labelSmall"
                  style={{color: theme.colors.primary}}>
                  CONNECTED (BLE)
                </Text>
                <Text variant="titleMedium">
                  {connectedDevice.name ?? '(Unnamed BLE Device)'}
                </Text>
                <Text
                  variant="bodySmall"
                  style={[
                    styles.monoSmall,
                    {color: theme.colors.onSurfaceVariant},
                  ]}>
                  {connectedDevice.id}
                </Text>
              </View>
              <Button
                mode="outlined"
                textColor={theme.colors.error}
                onPress={onDisconnect}>
                Disconnect
              </Button>
            </Card.Content>
          </Card>

          <Card mode="outlined">
            <Card.Content style={styles.cardBody}>
              <Text variant="titleSmall">Selected UART Endpoints</Text>
              {endpoints ? (
                <>
                  <Text
                    variant="bodySmall"
                    style={{color: theme.colors.onSurfaceVariant}}>
                    RX (Notify):{' '}
                    <Text variant="bodySmall" style={styles.monoHighlight}>
                      {normalizeUuid(endpoints.rx.serviceUUID)} /{' '}
                      {normalizeUuid(endpoints.rx.characteristicUUID)}
                    </Text>
                  </Text>
                  <Text
                    variant="bodySmall"
                    style={{color: theme.colors.onSurfaceVariant}}>
                    TX (Write):{' '}
                    <Text variant="bodySmall" style={styles.monoHighlight}>
                      {normalizeUuid(endpoints.tx.serviceUUID)} /{' '}
                      {normalizeUuid(endpoints.tx.characteristicUUID)}
                    </Text>
                  </Text>
                  <Text
                    variant="bodySmall"
                    style={{color: theme.colors.onSurfaceVariant}}>
                    {endpoints.reason}
                  </Text>

                  <View style={styles.rowBetween}>
                    <Text variant="bodyMedium">Write Without Response</Text>
                    <Switch
                      value={endpoints.writeWithoutResponse}
                      onValueChange={onToggleWriteWithoutResponse}
                    />
                  </View>

                  <Button
                    mode="contained"
                    loading={initializing}
                    disabled={initializing}
                    onPress={onInitializeElm}
                    contentStyle={styles.primaryContent}>
                    {initializing
                      ? 'Initializing ELM327…'
                      : 'Initialize ELM327 (AT Init + 0100)'}
                  </Button>
                </>
              ) : (
                <Text variant="bodySmall" style={{color: theme.colors.error}}>
                  No UART pair auto-detected. Tap a Notify/Indicate
                  characteristic below as RX and a Write characteristic as TX.
                </Text>
              )}
            </Card.Content>
          </Card>

          {initReport ? (
            <Card mode="outlined">
              <Card.Content style={styles.cardBody}>
                <View style={styles.rowBetween}>
                  <Text variant="titleSmall">ELM327 Init Report</Text>
                  <Chip
                    compact
                    style={{
                      backgroundColor: initReport.ecuConnected
                        ? theme.colors.primaryContainer
                        : theme.colors.errorContainer,
                    }}
                    textStyle={{
                      color: initReport.ecuConnected
                        ? theme.colors.onPrimaryContainer
                        : theme.colors.onErrorContainer,
                    }}>
                    {initReport.ecuConnected ? 'ECU LINKED' : 'NO ECU LINK'}
                  </Chip>
                </View>

                {initReport.adapterVersion ? (
                  <Text variant="bodySmall">
                    Adapter: {initReport.adapterVersion}
                  </Text>
                ) : null}
                {initReport.protocol ? (
                  <Text variant="bodySmall">
                    Protocol: {initReport.protocol}
                  </Text>
                ) : null}
                {Object.entries(initReport.supportedPidBlocks).map(
                  ([cmd, list]) => (
                    <Text
                      key={cmd}
                      variant="bodySmall"
                      style={[
                        styles.monoSmall,
                        {color: theme.colors.onSurfaceVariant},
                      ]}>
                      {cmd}:{' '}
                      {list
                        .map(p => p.toString(16).toUpperCase().padStart(2, '0'))
                        .join(' ')}
                    </Text>
                  ),
                )}
                {initReport.supportedPids.length > 0 ? (
                  <Text variant="bodySmall">
                    Total pollable PIDs discovered:{' '}
                    {initReport.supportedPids.length}
                  </Text>
                ) : null}

                <View style={styles.stepsList}>
                  {initReport.steps.map(step => (
                    <View key={step.command} style={styles.stepRow}>
                      <Text variant="bodySmall" style={styles.stepCmd}>
                        {step.command}
                      </Text>
                      <Text
                        variant="bodySmall"
                        style={[
                          styles.stepStatus,
                          {
                            color: step.ok
                              ? theme.colors.primary
                              : theme.colors.error,
                          },
                        ]}>
                        {step.ok
                          ? 'OK'
                          : `${step.error ?? 'ERR'}${step.optional ? ' (opt)' : ''}`}
                      </Text>
                      <Text
                        variant="bodySmall"
                        style={[
                          styles.stepRaw,
                          {color: theme.colors.onSurfaceVariant},
                        ]}
                        numberOfLines={1}>
                        {step.raw.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}
                      </Text>
                    </View>
                  ))}
                </View>
              </Card.Content>
            </Card>
          ) : null}

          <Text
            variant="labelMedium"
            style={[
              styles.sectionTitle,
              {color: theme.colors.onSurfaceVariant},
            ]}>
            GATT Characteristics ({gattProfile?.characteristics.length ?? 0})
          </Text>
          <Text
            variant="bodySmall"
            style={{color: theme.colors.onSurfaceVariant}}>
            Tap RX/TX chips to manually override endpoints if needed.
          </Text>

          {gattProfile?.characteristics.map(ch => {
            const isRx =
              endpoints !== null &&
              uuidsEqual(endpoints.rx.serviceUUID, ch.serviceUUID) &&
              uuidsEqual(
                endpoints.rx.characteristicUUID,
                ch.characteristicUUID,
              );
            const isTx =
              endpoints !== null &&
              uuidsEqual(endpoints.tx.serviceUUID, ch.serviceUUID) &&
              uuidsEqual(
                endpoints.tx.characteristicUUID,
                ch.characteristicUUID,
              );
            const canRx = isRxCharacteristic(ch);
            const canTx = isTxCharacteristic(ch);

            return (
              <Card
                key={`${ch.serviceUUID}-${ch.characteristicUUID}`}
                mode="outlined">
                <Card.Content style={styles.deviceCard}>
                  <Text variant="bodySmall" style={styles.monoHighlight}>
                    SVC {normalizeUuid(ch.serviceUUID)} → CHR{' '}
                    {normalizeUuid(ch.characteristicUUID)}
                  </Text>
                  <Text
                    variant="bodySmall"
                    style={[
                      styles.monoSmall,
                      {color: theme.colors.onSurfaceVariant},
                    ]}>
                    {ch.serviceUUID} / {ch.characteristicUUID}
                  </Text>
                  <Text
                    variant="bodySmall"
                    style={{color: theme.colors.primary}}>
                    {ch.properties.length > 0
                      ? ch.properties.join(', ')
                      : '(no properties)'}
                  </Text>
                  <View style={styles.gattButtons}>
                    {canRx ? (
                      <Chip
                        compact
                        selected={isRx}
                        onPress={() => onSelectRx(ch)}>
                        {isRx ? 'RX ✓' : 'Set RX'}
                      </Chip>
                    ) : null}
                    {canTx ? (
                      <Chip
                        compact
                        selected={isTx}
                        onPress={() => onSelectTx(ch)}>
                        {isTx ? 'TX ✓' : 'Set TX'}
                      </Chip>
                    ) : null}
                  </View>
                </Card.Content>
              </Card>
            );
          })}
        </>
      )}
    </>
  );

  if (embedded) {
    return <View style={styles.embeddedContent}>{content}</View>;
  }

  return (
    <ScrollView
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      {content}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  content: {padding: 16, gap: 14, paddingBottom: 36},
  embeddedContent: {padding: 16, gap: 12},
  flex1: {flex: 1},
  flexShrink: {flexShrink: 1},
  banner: {
    borderRadius: 10,
    padding: 12,
  },
  primaryContent: {
    minHeight: 44,
  },
  sectionTitle: {
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 4,
  },
  emptyCard: {paddingHorizontal: 16, paddingVertical: 16, gap: 6},
  deviceCard: {paddingHorizontal: 16, paddingVertical: 14, gap: 4},
  deviceHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  deviceNameRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardBody: {paddingHorizontal: 16, paddingVertical: 16, gap: 10},
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  monoHighlight: {fontFamily: monoFont},
  monoSmall: {fontFamily: monoFont, fontSize: 11},
  stepsList: {marginTop: 4, gap: 4},
  stepRow: {flexDirection: 'row', alignItems: 'center', gap: 8},
  stepCmd: {fontFamily: monoFont, width: 48, fontWeight: '700'},
  stepStatus: {fontFamily: monoFont, width: 100},
  stepRaw: {flex: 1, fontFamily: monoFont, fontSize: 11},
  gattButtons: {flexDirection: 'row', gap: 8, marginTop: 6},
});
