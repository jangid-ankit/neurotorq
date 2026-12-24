import React, {useEffect, useState} from 'react';
import {Button, ScrollView, StyleSheet, Switch, Text, View} from 'react-native';

import {hondaBTU, type HondaState} from '../../native/hondaBTU';
import {colors, monoFont} from './theme';

export function HondaPanel() {
  const [info, setInfo] = useState<HondaState>();
  useEffect(() => hondaBTU.observe(setInfo), []);
  if (!info) {
    return null;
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
        Enable to pair and reconnect automatically. Hold ENT in phone mode to
        open NeuroTorq voice mode. Set up voice in Chat before riding.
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
      <Text style={styles.value}>Last button (hex) {info.packet}</Text>
      <Text style={styles.value}>Last gesture {info.gesture}</Text>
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
  title: {fontSize: 18, fontWeight: '600', color: colors.text},
  state: {fontSize: 16, color: colors.accent},
  hint: {color: colors.textMuted, lineHeight: 21},
  value: {fontFamily: monoFont, color: colors.text},
});
