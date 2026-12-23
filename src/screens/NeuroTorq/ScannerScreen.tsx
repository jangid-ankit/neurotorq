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
import {
  isObdCandidateName,
  isRxCharacteristic,
  isTxCharacteristic,
  normalizeUuid,
  uuidsEqual,
} from '../../bluetooth/gattDiscovery';
import {
  BleAdapterState,
  CharacteristicInfo,
  DiscoveredDevice,
  GattProfile,
  UartEndpoints,
} from '../../bluetooth/types';
import { ElmInitReport } from '../../obd/types';
import { colors, monoFont } from './theme';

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
}: Props): React.JSX.Element {
  const sortedDevices = [...devices].sort((a, b) => {
    const aCand = isObdCandidateName(a.name) ? 1 : 0;
    const bCand = isObdCandidateName(b.name) ? 1 : 0;
    if (aCand !== bCand) {
      return bCand - aCand;
    }
    return b.rssi - a.rssi;
  });

  const canScan = bleState === 'on' && !connectedDevice;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      {statusMessage ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{statusMessage}</Text>
        </View>
      ) : null}

      {!connectedDevice ? (
        <>
          <View style={styles.actionsRow}>
            <Pressable
              style={[
                styles.primaryButton,
                !canScan && !scanning && styles.buttonDisabled,
              ]}
              disabled={!canScan && !scanning}
              onPress={scanning ? onStopScan : onScan}>
              {scanning ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : null}
              <Text style={styles.primaryButtonText}>
                {scanning ? 'Stop Scan' : 'Scan Nearby BLE (8s)'}
              </Text>
            </Pressable>
          </View>

          <Text style={styles.sectionTitle}>
            Discovered Devices ({sortedDevices.length})
          </Text>

          {sortedDevices.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>
                {scanning
                  ? 'Scanning for BLE peripherals…'
                  : 'No devices scanned yet'}
              </Text>
              <Text style={styles.emptyHint}>
                Turn bike ignition ON, force-quit CarScanner, then tap Scan.
                Both named and unnamed BLE devices will appear here.
              </Text>
            </View>
          ) : (
            sortedDevices.map(device => {
              const isCandidate = isObdCandidateName(device.name);
              const isConnecting = connectingDeviceId === device.id;
              return (
                <Pressable
                  key={device.id}
                  style={[
                    styles.deviceCard,
                    isCandidate && styles.deviceCardHighlight,
                  ]}
                  disabled={connectingDeviceId !== null}
                  onPress={() => onConnect(device)}>
                  <View style={styles.deviceHeader}>
                    <View style={styles.deviceNameRow}>
                      <Text
                        style={[
                          styles.deviceName,
                          !device.name && styles.deviceNameMuted,
                        ]}
                        numberOfLines={1}>
                        {device.name ?? '(Unnamed BLE Device)'}
                      </Text>
                      {isCandidate ? (
                        <View style={styles.badge}>
                          <Text style={styles.badgeText}>OBD?</Text>
                        </View>
                      ) : null}
                    </View>
                    {isConnecting ? (
                      <ActivityIndicator color={colors.accent} size="small" />
                    ) : (
                      <Text style={styles.rssi}>{device.rssi} dBm</Text>
                    )}
                  </View>

                  <Text style={styles.monoSmall} numberOfLines={1}>
                    ID: {device.id}
                  </Text>
                  {device.serviceUUIDs.length > 0 ? (
                    <Text style={styles.monoSmall} numberOfLines={2}>
                      SVC: {device.serviceUUIDs.map(normalizeUuid).join(', ')}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })
          )}
        </>
      ) : (
        <>
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <View style={styles.flex1}>
                <Text style={styles.connectedLabel}>CONNECTED (BLE)</Text>
                <Text style={styles.connectedName}>
                  {connectedDevice.name ?? '(Unnamed BLE Device)'}
                </Text>
                <Text style={styles.monoSmall}>{connectedDevice.id}</Text>
              </View>
              <Pressable style={styles.dangerButton} onPress={onDisconnect}>
                <Text style={styles.dangerButtonText}>Disconnect</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Selected UART Endpoints</Text>
            {endpoints ? (
              <>
                <Text style={styles.endpointLine}>
                  RX (Notify):{' '}
                  <Text style={styles.monoHighlight}>
                    {normalizeUuid(endpoints.rx.serviceUUID)} /{' '}
                    {normalizeUuid(endpoints.rx.characteristicUUID)}
                  </Text>
                </Text>
                <Text style={styles.endpointLine}>
                  TX (Write):{' '}
                  <Text style={styles.monoHighlight}>
                    {normalizeUuid(endpoints.tx.serviceUUID)} /{' '}
                    {normalizeUuid(endpoints.tx.characteristicUUID)}
                  </Text>
                </Text>
                <Text style={styles.hintText}>{endpoints.reason}</Text>

                <View style={styles.switchRow}>
                  <Text style={styles.switchLabel}>Write Without Response</Text>
                  <Switch
                    value={endpoints.writeWithoutResponse}
                    onValueChange={onToggleWriteWithoutResponse}
                    trackColor={{ false: colors.border, true: colors.accent }}
                    thumbColor="#FFFFFF"
                  />
                </View>

                <Pressable
                  style={[
                    styles.primaryButton,
                    styles.initButton,
                    initializing && styles.buttonDisabled,
                  ]}
                  disabled={initializing}
                  onPress={onInitializeElm}>
                  {initializing ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : null}
                  <Text style={styles.primaryButtonText}>
                    {initializing
                      ? 'Initializing ELM327…'
                      : 'Initialize ELM327 (AT Init + 0100)'}
                  </Text>
                </Pressable>
              </>
            ) : (
              <Text style={styles.warningText}>
                No UART pair auto-detected. Tap a Notify/Indicate characteristic
                below as RX and a Write characteristic as TX.
              </Text>
            )}
          </View>

          {initReport ? (
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>ELM327 Init Report</Text>
                <View
                  style={[
                    styles.pill,
                    initReport.ecuConnected
                      ? styles.pillSuccess
                      : styles.pillWarning,
                  ]}>
                  <Text
                    style={[
                      styles.pillText,
                      initReport.ecuConnected
                        ? styles.textSuccess
                        : styles.textWarning,
                    ]}>
                    {initReport.ecuConnected ? 'ECU LINKED' : 'NO ECU LINK'}
                  </Text>
                </View>
              </View>

              {initReport.adapterVersion ? (
                <Text style={styles.metaText}>
                  Adapter: {initReport.adapterVersion}
                </Text>
              ) : null}
              {initReport.protocol ? (
                <Text style={styles.metaText}>
                  Protocol: {initReport.protocol}
                </Text>
              ) : null}
              {Object.entries(initReport.supportedPidBlocks).map(([cmd, list]) => (
                <Text key={cmd} style={styles.monoSmall}>
                  {cmd}:{' '}
                  {list
                    .map(p => p.toString(16).toUpperCase().padStart(2, '0'))
                    .join(' ')}
                </Text>
              ))}
              {initReport.supportedPids.length > 0 ? (
                <Text style={styles.metaText}>
                  Total pollable PIDs discovered: {initReport.supportedPids.length}
                </Text>
              ) : null}

              <View style={styles.stepsList}>
                {initReport.steps.map(step => (
                  <View key={step.command} style={styles.stepRow}>
                    <Text style={styles.stepCmd}>{step.command}</Text>
                    <Text
                      style={[
                        styles.stepStatus,
                        step.ok
                          ? styles.textSuccess
                          : step.optional
                          ? styles.textWarning
                          : styles.textDanger,
                      ]}>
                      {step.ok
                        ? 'OK'
                        : `${step.error ?? 'ERR'}${step.optional ? ' (opt)' : ''}`}
                    </Text>
                    <Text style={styles.stepRaw} numberOfLines={1}>
                      {step.raw.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          <Text style={styles.sectionTitle}>
            GATT Characteristics ({gattProfile?.characteristics.length ?? 0})
          </Text>
          <Text style={styles.hintText}>
            Tap RX/TX pills to manually override endpoints if needed.
          </Text>

          {gattProfile?.characteristics.map(ch => {
            const isRx =
              endpoints !== null &&
              uuidsEqual(endpoints.rx.serviceUUID, ch.serviceUUID) &&
              uuidsEqual(endpoints.rx.characteristicUUID, ch.characteristicUUID);
            const isTx =
              endpoints !== null &&
              uuidsEqual(endpoints.tx.serviceUUID, ch.serviceUUID) &&
              uuidsEqual(endpoints.tx.characteristicUUID, ch.characteristicUUID);
            const canRx = isRxCharacteristic(ch);
            const canTx = isTxCharacteristic(ch);

            return (
              <View
                key={`${ch.serviceUUID}-${ch.characteristicUUID}`}
                style={styles.gattCard}>
                <Text style={styles.monoHighlight}>
                  SVC {normalizeUuid(ch.serviceUUID)} → CHR{' '}
                  {normalizeUuid(ch.characteristicUUID)}
                </Text>
                <Text style={styles.monoSmall}>
                  {ch.serviceUUID} / {ch.characteristicUUID}
                </Text>
                <Text style={styles.propsText}>
                  {ch.properties.length > 0
                    ? ch.properties.join(', ')
                    : '(no properties)'}
                </Text>
                <View style={styles.gattButtons}>
                  {canRx ? (
                    <Pressable
                      style={[
                        styles.chipButton,
                        isRx && styles.chipButtonActive,
                      ]}
                      onPress={() => onSelectRx(ch)}>
                      <Text
                        style={[
                          styles.chipButtonText,
                          isRx && styles.chipButtonTextActive,
                        ]}>
                        {isRx ? 'RX ✓' : 'Set RX'}
                      </Text>
                    </Pressable>
                  ) : null}
                  {canTx ? (
                    <Pressable
                      style={[
                        styles.chipButton,
                        isTx && styles.chipButtonActive,
                      ]}
                      onPress={() => onSelectTx(ch)}>
                      <Text
                        style={[
                          styles.chipButtonText,
                          isTx && styles.chipButtonTextActive,
                        ]}>
                        {isTx ? 'TX ✓' : 'Set TX'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, gap: 12, paddingBottom: 36 },
  flex1: { flex: 1 },
  banner: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  bannerText: { color: colors.text, fontSize: 13 },
  actionsRow: { flexDirection: 'row', gap: 10 },
  primaryButton: {
    flex: 1,
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  initButton: { marginTop: 12 },
  buttonDisabled: { opacity: 0.45 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  dangerButton: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  dangerButtonText: { color: colors.danger, fontSize: 13, fontWeight: '600' },
  sectionTitle: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginTop: 4,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    gap: 8,
  },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '600' },
  emptyHint: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  deviceCard: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 4,
  },
  deviceCardHighlight: {
    borderColor: colors.success,
    backgroundColor: colors.successSoft,
  },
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
  deviceName: { color: colors.text, fontSize: 16, fontWeight: '600', flexShrink: 1 },
  deviceNameMuted: { color: colors.textMuted, fontStyle: 'italic' },
  badge: {
    backgroundColor: colors.success,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  badgeText: { color: '#052E16', fontSize: 10, fontWeight: '800' },
  rssi: { color: colors.textMuted, fontSize: 12, fontFamily: monoFont },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 8,
  },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  connectedLabel: {
    color: colors.success,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  connectedName: { color: colors.text, fontSize: 18, fontWeight: '700' },
  endpointLine: { color: colors.textMuted, fontSize: 13 },
  monoHighlight: { color: colors.text, fontSize: 13, fontFamily: monoFont },
  monoSmall: { color: colors.textMuted, fontSize: 11, fontFamily: monoFont },
  hintText: { color: colors.textMuted, fontSize: 12 },
  warningText: { color: colors.warning, fontSize: 13, lineHeight: 18 },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  switchLabel: { color: colors.text, fontSize: 14 },
  pill: { borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  pillSuccess: { backgroundColor: colors.successSoft },
  pillWarning: { backgroundColor: colors.warningSoft },
  pillText: { fontSize: 11, fontWeight: '700' },
  textSuccess: { color: colors.success },
  textWarning: { color: colors.warning },
  textDanger: { color: colors.danger },
  metaText: { color: colors.text, fontSize: 13 },
  stepsList: { marginTop: 6, gap: 4 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepCmd: {
    color: colors.text,
    fontSize: 12,
    fontFamily: monoFont,
    width: 48,
    fontWeight: '700',
  },
  stepStatus: { fontSize: 12, fontFamily: monoFont, width: 100 },
  stepRaw: {
    flex: 1,
    color: colors.textMuted,
    fontSize: 11,
    fontFamily: monoFont,
  },
  gattCard: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    gap: 4,
  },
  propsText: { color: colors.accent, fontSize: 12, fontWeight: '500' },
  gattButtons: { flexDirection: 'row', gap: 8, marginTop: 6 },
  chipButton: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 10,
    backgroundColor: colors.surfaceAlt,
  },
  chipButtonActive: {
    borderColor: colors.success,
    backgroundColor: colors.successSoft,
  },
  chipButtonText: { color: colors.textMuted, fontSize: 12, fontWeight: '600' },
  chipButtonTextActive: { color: colors.success },
});
