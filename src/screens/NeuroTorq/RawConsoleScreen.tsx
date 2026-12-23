import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Elm327Client } from '../../obd/elm327Client';
import { RawCommandResult } from '../../obd/types';
import { colors, monoFont } from './theme';

interface Props {
  client: Elm327Client | null;
}

const PRESET_COMMANDS = [
  '010C0B', // Multi-PID test: RPM + MAP
  '010C0D0B', // Multi-PID test: RPM + Speed + MAP
  '010C0D0B06', // Multi-PID test: RPM + Speed + MAP + STFT
  'ATAT2', // Aggressive adaptive timing test
  'ATAT1', // Normal adaptive timing
  'ATI',
  'ATRV',
  'ATDP',
  'ATSP0',
  'ATSP7', // CB350RS verified: ISO 15765-4 CAN 29-bit 500k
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

export function RawConsoleScreen({ client }: Props): React.JSX.Element {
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
      const timeoutMs = cmd === 'ATZ' ? 3500 : cmd.startsWith('01') ? 6000 : 2500;
      const result = await client.sendRaw(cmd, timeoutMs);
      setLogs(prev => [result, ...prev.slice(0, 79)]);
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={styles.container}>
      {!client ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyTitle}>No ELM327 session attached</Text>
          <Text style={styles.emptyHint}>
            Connect to your adapter and tap Initialize ELM327 in the Scanner tab
            first.
          </Text>
        </View>
      ) : null}

      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          autoCapitalize="characters"
          autoCorrect={false}
          placeholder="AT or OBD command (e.g. 010C)"
          placeholderTextColor={colors.textMuted}
          returnKeyType="send"
          onSubmitEditing={() => handleSend()}
        />
        <Pressable
          style={[
            styles.sendButton,
            (!client || sending || !input.trim()) && styles.disabled,
          ]}
          disabled={!client || sending || !input.trim()}
          onPress={() => handleSend()}>
          <Text style={styles.sendText}>{sending ? '…' : 'Send'}</Text>
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.presetsScroll}
        contentContainerStyle={styles.presetsRow}>
        {PRESET_COMMANDS.map(cmd => (
          <Pressable
            key={cmd}
            style={[styles.presetChip, (!client || sending) && styles.disabled]}
            disabled={!client || sending}
            onPress={() => {
              setInput(cmd);
              handleSend(cmd);
            }}>
            <Text style={styles.presetText}>{cmd}</Text>
          </Pressable>
        ))}
        {logs.length > 0 ? (
          <Pressable style={styles.clearChip} onPress={() => setLogs([])}>
            <Text style={styles.clearText}>Clear</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <ScrollView
        style={styles.logScroll}
        contentContainerStyle={styles.logContent}>
        {logs.length === 0 ? (
          <Text style={styles.placeholderText}>
            Tap ATI to check adapter firmware, or 0100 to verify ECU link.
          </Text>
        ) : (
          logs.map((entry, idx) => (
            <View
              key={`${entry.timestampMs}-${idx}`}
              style={styles.logCard}>
              <View style={styles.logHeader}>
                <Text style={styles.logCmd}>{`> ${entry.command}`}</Text>
                <Text
                  style={[
                    styles.logMeta,
                    entry.error ? styles.textDanger : styles.textSuccess,
                  ]}>
                  {entry.error ?? 'OK'} · {entry.elapsedMs}ms
                </Text>
              </View>
              <Text style={styles.logCleaned}>
                {entry.cleaned || '(empty)'}
              </Text>
              <Text style={styles.logRaw}>
                RAW: {escapeVisible(entry.raw) || '(none)'}
              </Text>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, gap: 10 },
  emptyCard: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warning,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  emptyTitle: { color: colors.warning, fontSize: 14, fontWeight: '700' },
  emptyHint: { color: colors.text, fontSize: 12 },
  inputRow: { flexDirection: 'row', gap: 8 },
  input: {
    flex: 1,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.text,
    fontFamily: monoFont,
    fontSize: 15,
  },
  sendButton: {
    backgroundColor: colors.accent,
    borderRadius: 10,
    paddingHorizontal: 18,
    justifyContent: 'center',
  },
  sendText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  disabled: { opacity: 0.45 },
  presetsScroll: { maxHeight: 40 },
  presetsRow: { gap: 8, alignItems: 'center' },
  presetChip: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  presetText: { color: colors.text, fontFamily: monoFont, fontSize: 12, fontWeight: '700' },
  clearChip: {
    borderColor: colors.danger,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  clearText: { color: colors.danger, fontSize: 12, fontWeight: '600' },
  logScroll: { flex: 1 },
  logContent: { gap: 8, paddingBottom: 24 },
  placeholderText: { color: colors.textMuted, fontSize: 13, marginTop: 12 },
  logCard: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 4,
  },
  logHeader: { flexDirection: 'row', justifyContent: 'space-between' },
  logCmd: { color: colors.accent, fontFamily: monoFont, fontSize: 13, fontWeight: '700' },
  logMeta: { fontFamily: monoFont, fontSize: 11, fontWeight: '700' },
  textSuccess: { color: colors.success },
  textDanger: { color: colors.danger },
  logCleaned: { color: colors.text, fontFamily: monoFont, fontSize: 13 },
  logRaw: { color: colors.textMuted, fontFamily: monoFont, fontSize: 11 },
});
