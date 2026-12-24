import React, {useEffect, useState} from 'react';
import {Button, ScrollView, StyleSheet, Switch, Text, View} from 'react-native';

import {hondaBTU, type HondaState} from '../../native/hondaBTU';
import {colors, monoFont} from './theme';

export function HondaPanel() {
  const [info, setInfo] = useState<HondaState>();
  const [voiceHint, setVoiceHint] = useState('');
  useEffect(() => hondaBTU.observe(setInfo), []);
  if (!info) {
    return null;
  }
  if (!info.recent) {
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
      <Text style={styles.hint}>
        Leave voice mode off and Chat empty. Hold ENT in phone mode to start
        voice. If a hold sends only one 04, enable tap control below.
      </Text>
      <View style={styles.row}>
        <Button
          title="− 100"
          disabled={info.threshold <= 300}
          onPress={() => hondaBTU.setThreshold(info.threshold - 100)}
        />
        <Text style={styles.value}>Hold ≥ {info.threshold} ms</Text>
        <Button
          title="+ 100"
          disabled={info.threshold >= 3000}
          onPress={() => hondaBTU.setThreshold(info.threshold + 100)}
        />
      </View>
      <View style={styles.row}>
        <Text style={styles.label}>Also trigger on tap</Text>
        <Switch
          accessibilityLabel="Also trigger on tap"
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
}

const styles = StyleSheet.create({
  panel: {padding: 20, gap: 18},
  row: {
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
