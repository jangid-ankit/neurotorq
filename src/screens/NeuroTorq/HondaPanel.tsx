import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {
  Button,
  Card,
  Divider,
  SegmentedButtons,
  Switch,
  Text,
} from 'react-native-paper';

import {useTheme} from '../../hooks';
import {hondaBTU, type HondaState} from '../../native/hondaBTU';
import {voiceSession} from '../../native/voiceSession';
import {voiceModeStore, type VoiceAudioMode} from '../../store/VoiceModeStore';
import {monoFont} from './theme';

const AUDIO_MODES: {value: VoiceAudioMode; label: string}[] = [
  {value: 'automatic', label: 'Automatic'},
  {value: 'callKitHFP', label: 'CallKit'},
  {value: 'directDocked', label: 'Docked'},
];

export const HondaPanel = observer(function HondaPanelView() {
  const theme = useTheme();
  const [info, setInfo] = useState<HondaState>();
  const [voiceHint, setVoiceHint] = useState('');
  useEffect(() => hondaBTU.observe(setInfo), []);
  if (!info) {
    return null;
  }
  if (!info.recent || !hondaBTU.rideSupported) {
    return (
      <Text
        variant="bodyMedium"
        style={[styles.fallback, {color: theme.colors.onSurfaceVariant}]}>
        Rebuild the iOS app for the updated Honda controls.
      </Text>
    );
  }
  return (
    <ScrollView
      style={{backgroundColor: theme.colors.background}}
      contentContainerStyle={styles.panel}>
      <Card mode="outlined">
        <Card.Content style={styles.cardBody}>
          <View style={styles.row}>
            <Text variant="titleMedium">{info.device}</Text>
            <Switch
              accessibilityLabel="Connect Honda handlebar switches"
              value={info.enabled}
              onValueChange={hondaBTU.setEnabled}
            />
          </View>
          <Text variant="titleSmall" style={{color: theme.colors.primary}}>
            {info.state}
          </Text>
          {!info.enabled && (
            <Text
              variant="bodySmall"
              style={{color: theme.colors.onSurfaceVariant}}>
              Turn on the switch above while parked. Opening Neurotorq leaves
              the bike alone. Your saved pairing is kept.
            </Text>
          )}
          {info.canRequestMode && (
            <>
              <Text
                variant="bodySmall"
                style={{color: theme.colors.onSurfaceVariant}}>
                The bike is connected. If ENT already works, a short tap will
                confirm it. Otherwise, request phone mode to route ENT to
                Neurotorq.
              </Text>
              <Button
                mode="contained-tonal"
                onPress={hondaBTU.requestPhoneMode}>
                Request phone mode
              </Button>
            </>
          )}
          <Divider />
          <Text
            variant="bodySmall"
            style={{color: theme.colors.onSurfaceVariant}}>
            Tap ENT briefly. Holding ENT can change the bike’s Bluetooth mode.
            Back and the arrow keys stay under dash control.
          </Text>
          <View style={styles.row}>
            <Text variant="bodyLarge">Voice on ENT tap</Text>
            <Switch
              accessibilityLabel="Voice on ENT tap"
              value={info.allowTap}
              onValueChange={hondaBTU.setAllowTap}
            />
          </View>
          <Button
            mode="outlined"
            onPress={() =>
              setVoiceHint(
                hondaBTU.testVoice()
                  ? 'Voice request sent to Chat.'
                  : 'Chat is not listening for ENT. Load a model, clear the composer and check that the voice mode button is visible.',
              )
            }>
            Test voice
          </Button>
          <Text
            variant="bodySmall"
            style={{color: theme.colors.onSurfaceVariant}}>
            {voiceSession.supported
              ? 'On-demand Ride Voice keeps the microphone off while waiting. A short ENT tap activates the selected audio pipeline for one turn and releases it afterward.'
              : 'Ride voice keeps the microphone on in the background. Audio is discarded until you tap ENT for one question. Wait for “ENT ready” before going Home. Close voice mode to stop. Uses CPU and more battery.'}
          </Text>
          {voiceSession.supported && (
            <View style={styles.modeGroup}>
              <Text variant="labelLarge">Audio mode</Text>
              <SegmentedButtons
                value={voiceModeStore.voiceAudioMode}
                onValueChange={val => {
                  const mode = val as VoiceAudioMode;
                  voiceModeStore.setVoiceAudioMode(mode);
                  voiceSession.setAudioMode(mode);
                }}
                buttons={AUDIO_MODES}
              />
              <Text variant="bodySmall" style={styles.value}>
                Session {voiceModeStore.coordinatorState}
                {voiceModeStore.activeAudioPipeline
                  ? ` · ${voiceModeStore.activeAudioPipeline}`
                  : ''}
              </Text>
            </View>
          )}
          <Button
            mode="contained"
            disabled={!info.allowTap || info.state !== 'Ready'}
            onPress={() =>
              setVoiceHint(
                hondaBTU.testVoice(true)
                  ? 'Starting ride voice in Chat…'
                  : 'Load a local model and clear the Chat composer first.',
              )
            }>
            Start ride voice
          </Button>
          {voiceHint ? (
            <Text
              variant="bodySmall"
              style={{color: theme.colors.onSurfaceVariant}}>
              {voiceHint}
            </Text>
          ) : null}
        </Card.Content>
      </Card>

      <Card mode="outlined">
        <Card.Content style={styles.cardBody}>
          <Text variant="bodySmall" style={styles.value}>
            Last button (hex) {info.packet}
          </Text>
          <Text variant="bodySmall" style={styles.value}>
            Last gesture {info.gesture}
          </Text>
          <Text variant="labelLarge">
            Button packets since connection · {info.count}
          </Text>
          <Text
            variant="bodySmall"
            style={{color: theme.colors.onSurfaceVariant}}>
            Newest first · hex and time since previous packet
          </Text>
          <Text selectable variant="bodySmall" style={styles.value}>
            {info.recent.join('\n') || 'No packets yet'}
          </Text>
        </Card.Content>
      </Card>
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  fallback: {padding: 16},
  panel: {padding: 16, gap: 16, paddingBottom: 36},
  cardBody: {paddingHorizontal: 16, paddingVertical: 16, gap: 14},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  modeGroup: {gap: 8},
  value: {fontFamily: monoFont},
});
