import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';
import {
  Button,
  Card,
  Divider,
  List,
  SegmentedButtons,
  Switch,
  Text,
  TextInput,
} from 'react-native-paper';

import {useTheme} from '../../hooks';
import {hondaBTU, type HondaState} from '../../native/hondaBTU';
import {voiceSession} from '../../native/voiceSession';
import {
  asrStore,
  chatSessionStore,
  modelStore,
  palStore,
  ttsStore,
  voiceModeStore,
} from '../../store';
import type {VoiceAudioMode} from '../../store/VoiceModeStore';
import {telemetryStore} from '../../telemetry/TelemetryStore';
import {ROUTES} from '../../utils/navigationConstants';
import {monoFont} from './theme';
import {RawConsoleScreen} from './RawConsoleScreen';
import {ScannerScreen} from './ScannerScreen';

const AUDIO_MODE_BUTTONS: {value: VoiceAudioMode; label: string}[] = [
  {value: 'automatic', label: 'Auto'},
  {value: 'callKitHFP', label: 'CallKit'},
  {value: 'directDocked', label: 'Docked'},
];

export const SetupConfigurationScreen: React.FC = observer(() => {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const [hondaInfo, setHondaInfo] = useState<HondaState>();
  const [bikeDraft, setBikeDraft] = useState(voiceModeStore.bikeDisplayName);
  const [voiceHint, setVoiceHint] = useState('');
  const [scannerExpanded, setScannerExpanded] = useState(false);
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(false);

  useEffect(() => {
    if (!hondaBTU.supported) {
      return;
    }
    return hondaBTU.observe(setHondaInfo);
  }, []);

  const activePal = chatSessionStore.activePalId
    ? palStore.pals.find(p => p.id === chatSessionStore.activePalId)
    : undefined;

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
        <Card.Title
          title="Bike Profile"
          subtitle="Name & Honda handlebar switch pairing"
          left={props => <List.Icon {...props} icon="motorbike" />}
        />
        <Card.Content style={styles.cardBody}>
          <TextInput
            mode="outlined"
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
        <Card.Title
          title="Default OBD2 Adapter"
          subtitle={
            telemetryStore.lastAdapter
              ? `${telemetryStore.lastAdapter.name ?? 'Unnamed'} (${telemetryStore.lastAdapter.deviceId})`
              : 'No default adapter saved yet'
          }
          left={props => <List.Icon {...props} icon="bluetooth" />}
        />
        <Card.Content style={styles.cardBody}>
          <View style={styles.inlineActions}>
            <Button
              mode="contained-tonal"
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
              icon={scannerExpanded ? 'chevron-up' : 'magnify'}
              onPress={() => setScannerExpanded(prev => !prev)}>
              {scannerExpanded ? 'Hide Scanner' : 'Scan / Change'}
            </Button>
          </View>
        </Card.Content>
        {scannerExpanded ? (
          <View style={styles.embeddedScanner}>
            <Divider />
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
          </View>
        ) : null}
      </Card>

      {/* 3. Default AI Stack */}
      <Card mode="outlined" style={styles.card}>
        <Card.Title
          title="Default AI Stack"
          subtitle="LLM, speech recognition, TTS & Ride Voice audio"
          left={props => <List.Icon {...props} icon="brain" />}
        />
        <Card.Content style={styles.cardBody}>
          <List.Section style={styles.listSection}>
            <List.Item
              title="Default LLM"
              description={modelStore.activeModel?.name ?? 'None loaded'}
              left={props => <List.Icon {...props} icon="chip" />}
              right={props => <List.Icon {...props} icon="chevron-right" />}
              onPress={() => navigation.navigate(ROUTES.MODELS)}
            />
            <Divider />
            <List.Item
              title="STT / Whisper Tier"
              description={asrStore.selectedTier ?? 'Default'}
              left={props => <List.Icon {...props} icon="waveform" />}
              right={props => <List.Icon {...props} icon="chevron-right" />}
              onPress={() => navigation.navigate(ROUTES.SETTINGS)}
            />
            <Divider />
            <List.Item
              title="TTS Voice"
              description={ttsStore.currentVoice?.name ?? 'Not selected'}
              left={props => <List.Icon {...props} icon="volume-high" />}
              right={props => <List.Icon {...props} icon="chevron-right" />}
              onPress={() => navigation.navigate(ROUTES.SETTINGS)}
            />
            <Divider />
            <List.Item
              title="Default Assistant"
              description={activePal?.name ?? 'Default chat'}
              left={props => <List.Icon {...props} icon="account-voice" />}
              right={props => <List.Icon {...props} icon="chevron-right" />}
              onPress={() => navigation.navigate(ROUTES.PALS)}
            />
          </List.Section>

          <Divider />

          <Text variant="labelLarge">Ride Voice Audio Mode</Text>
          <SegmentedButtons
            value={voiceModeStore.voiceAudioMode}
            onValueChange={val => {
              const mode = val as VoiceAudioMode;
              voiceModeStore.setVoiceAudioMode(mode);
              if (voiceSession.supported) {
                voiceSession.setAudioMode(mode);
              }
            }}
            buttons={AUDIO_MODE_BUTTONS}
          />
          <Text
            variant="bodySmall"
            style={{color: theme.colors.onSurfaceVariant}}>
            {voiceModeStore.voiceAudioMode === 'callKitHFP'
              ? 'Pocket-safe: uses CallKit + HFP even when iPhone is locked.'
              : voiceModeStore.voiceAudioMode === 'directDocked'
                ? 'Docked only: direct audio session for handlebar-mounted rides with A2DP TTS.'
                : 'Automatic: uses Direct Docked when open and CallKit HFP when locked.'}
          </Text>

          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text variant="bodyLarge">A2DP TTS when docked</Text>
              <Text
                variant="bodySmall"
                style={{color: theme.colors.onSurfaceVariant}}>
                Switch direct docked replies to higher-quality playback route
              </Text>
            </View>
            <Switch
              value={voiceModeStore.useA2DPForDockedTTS}
              onValueChange={v => voiceModeStore.setUseA2DPForDockedTTS(v)}
            />
          </View>
        </Card.Content>
      </Card>

      {/* 4. Diagnostics (collapsed by default) */}
      <Card mode="outlined" style={styles.card}>
        <List.Accordion
          title="Diagnostics"
          description="ELM console, Honda hex packets & voice test"
          expanded={diagnosticsExpanded}
          onPress={() => setDiagnosticsExpanded(prev => !prev)}
          left={props => <List.Icon {...props} icon="console" />}>
          <View style={styles.diagnosticsBody}>
            <View style={styles.diagSection}>
              <Text variant="titleSmall">Voice Test & Session</Text>
              <Text
                variant="bodySmall"
                style={[styles.mono, {color: theme.colors.onSurfaceVariant}]}>
                Coordinator: {voiceModeStore.coordinatorState}
                {voiceModeStore.activeAudioPipeline
                  ? ` · ${voiceModeStore.activeAudioPipeline}`
                  : ''}
              </Text>
              <Button
                mode="outlined"
                icon="microphone-outline"
                disabled={!hondaBTU.supported}
                onPress={() =>
                  setVoiceHint(
                    hondaBTU.testVoice()
                      ? 'Voice request sent to Chat.'
                      : 'Chat is not listening for ENT. Load a model and clear the composer.',
                  )
                }>
                Test voice
              </Button>
              {voiceHint ? (
                <Text
                  variant="bodySmall"
                  style={{color: theme.colors.onSurfaceVariant}}>
                  {voiceHint}
                </Text>
              ) : null}
            </View>

            <Divider />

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
    padding: 12,
    gap: 12,
    paddingBottom: 32,
  },
  card: {
    overflow: 'hidden',
  },
  cardBody: {
    gap: 12,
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
  inlineActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  embeddedScanner: {
    maxHeight: 480,
  },
  listSection: {
    marginVertical: 0,
  },
  diagnosticsBody: {
    paddingHorizontal: 16,
    paddingBottom: 16,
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
