import React, {useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {Button, Card, Chip, Text, TextInput} from 'react-native-paper';

import {useTheme} from '../../hooks';
import type {RawConsoleClient} from '../../telemetry/TelemetryStore';
import {RawCommandResult} from '../../obd/types';
import {monoFont} from './theme';

interface Props {
  client: RawConsoleClient | null;
}

const PRESET_COMMANDS = [
  '010C0B',
  '010C0D0B',
  '010C0D0B06',
  'ATAT2',
  'ATAT1',
  'ATI',
  'ATRV',
  'ATDP',
  'ATSP0',
  'ATSP7',
  '0100',
  '0120',
  '0140',
  '010C',
  '010D',
  '010B',
  '0111',
  'ATZ',
];

function escapeVisible(raw: string): string {
  return raw.replace(/\r/g, '\\r').replace(/\n/g, '\\n');
}

export function RawConsoleScreen({client}: Props): React.JSX.Element {
  const theme = useTheme();
  const [input, setInput] = useState('ATI');
  const [sending, setSending] = useState(false);
  const [logs, setLogs] = useState<RawCommandResult[]>([]);

  const handleSend = async (cmdOverride?: string) => {
    const cmd = (cmdOverride ?? input).trim().toUpperCase();
    if (!cmd || !client || sending) {
      return;
    }
    setSending(true);
    try {
      const timeoutMs =
        cmd === 'ATZ' ? 3500 : cmd.startsWith('01') ? 6000 : 2500;
      const result = await client.sendRaw(cmd, timeoutMs);
      setLogs(prev => [result, ...prev.slice(0, 79)]);
    } finally {
      setSending(false);
    }
  };

  return (
    <View
      style={[styles.container, {backgroundColor: theme.colors.background}]}>
      {!client ? (
        <Card
          mode="outlined"
          style={{
            backgroundColor: theme.colors.errorContainer,
            borderColor: theme.colors.error,
          }}>
          <Card.Content style={styles.emptyCard}>
            <Text
              variant="titleSmall"
              style={{color: theme.colors.onErrorContainer}}>
              No ELM327 session attached
            </Text>
            <Text
              variant="bodySmall"
              style={{color: theme.colors.onErrorContainer}}>
              Connect to your adapter and tap Initialize ELM327 in the Scanner
              tab first.
            </Text>
          </Card.Content>
        </Card>
      ) : null}

      <View style={styles.inputRow}>
        <TextInput
          mode="outlined"
          dense
          style={styles.input}
          value={input}
          onChangeText={setInput}
          autoCapitalize="characters"
          autoCorrect={false}
          placeholder="AT or OBD command (e.g. 010C)"
          returnKeyType="send"
          onSubmitEditing={() => handleSend()}
        />
        <Button
          mode="contained"
          loading={sending}
          disabled={!client || sending || !input.trim()}
          onPress={() => handleSend()}
          contentStyle={styles.sendContent}>
          Send
        </Button>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.presetsScroll}
        contentContainerStyle={styles.presetsRow}>
        {PRESET_COMMANDS.map(cmd => (
          <Chip
            key={cmd}
            compact
            disabled={!client || sending}
            onPress={() => {
              setInput(cmd);
              handleSend(cmd);
            }}
            textStyle={styles.monoText}>
            {cmd}
          </Chip>
        ))}
        {logs.length > 0 ? (
          <Chip
            compact
            mode="outlined"
            onPress={() => setLogs([])}
            textStyle={{color: theme.colors.error}}>
            Clear
          </Chip>
        ) : null}
      </ScrollView>

      <ScrollView
        style={styles.logScroll}
        contentContainerStyle={styles.logContent}>
        {logs.length === 0 ? (
          <Text
            variant="bodySmall"
            style={[
              styles.placeholderText,
              {color: theme.colors.onSurfaceVariant},
            ]}>
            Tap ATI to check adapter firmware, or 0100 to verify ECU link.
          </Text>
        ) : (
          logs.map((entry, idx) => (
            <Card key={`${entry.timestampMs}-${idx}`} mode="outlined">
              <Card.Content style={styles.logCard}>
                <View style={styles.logHeader}>
                  <Text
                    variant="labelLarge"
                    style={[styles.monoText, {color: theme.colors.primary}]}>
                    {`> ${entry.command}`}
                  </Text>
                  <Text
                    variant="labelSmall"
                    style={[
                      styles.monoText,
                      {
                        color: entry.error
                          ? theme.colors.error
                          : theme.colors.primary,
                      },
                    ]}>
                    {entry.error ?? 'OK'} · {entry.elapsedMs}ms
                  </Text>
                </View>
                <Text variant="bodyMedium" style={styles.monoText}>
                  {entry.cleaned || '(empty)'}
                </Text>
                <Text
                  variant="bodySmall"
                  style={[
                    styles.monoText,
                    {color: theme.colors.onSurfaceVariant},
                  ]}>
                  RAW: {escapeVisible(entry.raw) || '(none)'}
                </Text>
              </Card.Content>
            </Card>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1, padding: 16, gap: 12},
  emptyCard: {gap: 4},
  inputRow: {flexDirection: 'row', alignItems: 'center', gap: 10},
  input: {flex: 1, fontFamily: monoFont},
  sendContent: {minHeight: 42},
  presetsScroll: {maxHeight: 40},
  presetsRow: {gap: 8, alignItems: 'center'},
  monoText: {fontFamily: monoFont},
  logScroll: {flex: 1},
  logContent: {gap: 10, paddingBottom: 28},
  placeholderText: {marginTop: 12},
  logCard: {paddingHorizontal: 14, paddingVertical: 12, gap: 4},
  logHeader: {flexDirection: 'row', justifyContent: 'space-between'},
});
