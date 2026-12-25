import React, {useEffect, useState} from 'react';
import {Button, ScrollView, StyleSheet, Switch, Text, View} from 'react-native';
import {observer} from 'mobx-react';

import {hondaBTU, type HondaState} from '../../native/hondaBTU';
import {voiceSession} from '../../native/voiceSession';
import {voiceModeStore, type VoiceAudioMode} from '../../store/VoiceModeStore';
import {colors, monoFont} from './theme';

const AUDIO_MODES: {value: VoiceAudioMode; label: string}[] = [
  {value: 'automatic', label: 'Automatic'},
  {value: 'callKitHFP', label: 'CallKit'},
  {value: 'directDocked', label: 'Docked'},
];

export const HondaPanel = observer(function HondaPanelView() {
  const [info, setInfo] = useState<HondaState>();
  const [voiceHint, setVoiceHint] = useState('');
  useEffect(() => hondaBTU.observe(setInfo), []);
  if (!info) {
    return null;
  }
  if (!info.recent || !hondaBTU.rideSupported) {
    return (
      <Text style={styles.hint}>
        Rebuild the iOS app for the updated Honda controls.
      </Text>
    );
  }
  return (
    <ScrollView contentContainerStyle={styles.panel}>
      <View style={styles.row}>
        <Text style={styles.title}>{info.device}</Text>
        <Switch
          accessibilityLabel="Connect Honda handlebar switches"
          value={info.enabled}
          onValueChange={hondaBTU.setEnabled}
        />
      </View>
      <Text style={styles.state}>{info.state}</Text>
      {!info.enabled && (
        <Text style={styles.hint}>
          Turn on the switch above while parked. Opening Neurotorq leaves the
          bike alone. Your saved pairing is kept.
        </Text>
      )}
      {info.canRequestMode && (
        <>
          <Text style={styles.hint}>
            The bike is connected. If ENT already works, a short tap will
            confirm it. Otherwise, request phone mode to route ENT to Neurotorq.
          </Text>
          <Button
            title="Request phone mode"
            onPress={hondaBTU.requestPhoneMode}
          />
        </>
      )}
      <Text style={styles.hint}>
        Tap ENT briefly. Holding ENT can change the bike’s Bluetooth mode. Back
        and the arrow keys stay under dash control.
      </Text>
      <View style={styles.row}>
        <Text style={styles.label}>Voice on ENT tap</Text>
        <Switch
          accessibilityLabel="Voice on ENT tap"
          value={info.allowTap}
          onValueChange={hondaBTU.setAllowTap}
        />
      </View>
      <Button
        title="Test voice"
        onPress={() =>
          setVoiceHint(
            hondaBTU.testVoice()
              ? 'Voice request sent to Chat.'
              : 'Chat is not listening for ENT. Load a model, clear the composer and check that the voice mode button is visible.',
          )
        }
      />
      <Text style={styles.hint}>
        {voiceSession.supported
          ? 'On-demand Ride Voice keeps the microphone off while waiting. A short ENT tap activates the selected audio pipeline for one turn and releases it afterward.'
          : 'Ride voice keeps the microphone on in the background. Audio is discarded until you tap ENT for one question. Wait for “ENT ready” before going Home. Close voice mode to stop. Uses CPU and more battery.'}
      </Text>
      {voiceSession.supported && (
        <View style={styles.modeGroup}>
          <Text style={styles.label}>Audio mode</Text>
          <View style={styles.modeRow}>
            {AUDIO_MODES.map(option => {
              const selected = voiceModeStore.voiceAudioMode === option.value;
              return (
                <Button
                  key={option.value}
                  title={selected ? `• ${option.label}` : option.label}
                  color={selected ? colors.accent : colors.textMuted}
                  onPress={() => {
                    voiceModeStore.setVoiceAudioMode(option.value);
                    voiceSession.setAudioMode(option.value);
                  }}
                />
              );
            })}
          </View>
          <Text style={styles.value}>
            Session {voiceModeStore.coordinatorState}
            {voiceModeStore.activeAudioPipeline
              ? ` · ${voiceModeStore.activeAudioPipeline}`
              : ''}
          </Text>
        </View>
      )}
      <Button
        title="Start ride voice"
        disabled={!info.allowTap || info.state !== 'Ready'}
        onPress={() =>
          setVoiceHint(
            hondaBTU.testVoice(true)
              ? 'Starting ride voice in Chat…'
              : 'Load a local model and clear the Chat composer first.',
          )
        }
      />
      {voiceHint ? <Text style={styles.hint}>{voiceHint}</Text> : null}
      <Text style={styles.value}>Last button (hex) {info.packet}</Text>
      <Text style={styles.value}>Last gesture {info.gesture}</Text>
      <Text style={styles.label}>
        Button packets since connection · {info.count}
      </Text>
      <Text style={styles.hint}>
        Newest first · hex and time since previous packet
      </Text>
      <Text selectable style={styles.value}>
        {info.recent.join('\n') || 'No packets yet'}
      </Text>
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  panel: {padding: 20, gap: 18},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modeGroup: {gap: 8},
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: {fontSize: 16, color: colors.text},
  title: {fontSize: 18, fontWeight: '600', color: colors.text},
  state: {fontSize: 16, color: colors.accent},
  hint: {color: colors.textMuted, lineHeight: 21},
  value: {fontFamily: monoFont, color: colors.text},
});
