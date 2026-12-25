import React, {useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';
import {
  Button,
  Card,
  Divider,
  Icon,
  List,
  SegmentedButtons,
  Switch,
  Text,
} from 'react-native-paper';

import {useTheme} from '../../hooks';
import {hondaBTU} from '../../native/hondaBTU';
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
import {ROUTES} from '../../utils/navigationConstants';
import {monoFont} from './theme';

const AUDIO_MODE_BUTTONS: {value: VoiceAudioMode; label: string}[] = [
  {value: 'automatic', label: 'Auto'},
  {value: 'callKitHFP', label: 'Pocket'},
  {value: 'directDocked', label: 'Mounted'},
];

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

export const AIStackScreen: React.FC = observer(() => {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const [voiceHint, setVoiceHint] = useState('');

  const activePal = chatSessionStore.activePalId
    ? palStore.pals.find(p => p.id === chatSessionStore.activePalId)
    : undefined;

  return (
    <ScrollView
      style={[styles.root, {backgroundColor: theme.colors.background}]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      {/* 1. Models & Assistant */}
      <Card mode="outlined" style={styles.card}>
        <Card.Content style={styles.cardContent}>
          <SectionHeader
            icon="brain"
            title="Models & Assistant"
            subtitle="LLM, speech recognition, TTS & persona"
          />

          <List.Section style={styles.listSection}>
            <List.Item
              title="Default LLM"
              description={modelStore.activeModel?.name ?? 'None loaded'}
              style={styles.listItem}
              left={props => (
                <List.Icon {...props} icon="chip" style={styles.listIcon} />
              )}
              right={props => (
                <List.Icon
                  {...props}
                  icon="chevron-right"
                  style={styles.listChevron}
                />
              )}
              onPress={() => navigation.navigate(ROUTES.MODELS)}
            />
            <Divider />
            <List.Item
              title="STT / Whisper Tier"
              description={asrStore.selectedTier ?? 'Default'}
              style={styles.listItem}
              left={props => (
                <List.Icon {...props} icon="waveform" style={styles.listIcon} />
              )}
              right={props => (
                <List.Icon
                  {...props}
                  icon="chevron-right"
                  style={styles.listChevron}
                />
              )}
              onPress={() => navigation.navigate(ROUTES.SETTINGS)}
            />
            <Divider />
            <List.Item
              title="TTS Voice"
              description={ttsStore.currentVoice?.name ?? 'Not selected'}
              style={styles.listItem}
              left={props => (
                <List.Icon
                  {...props}
                  icon="volume-high"
                  style={styles.listIcon}
                />
              )}
              right={props => (
                <List.Icon
                  {...props}
                  icon="chevron-right"
                  style={styles.listChevron}
                />
              )}
              onPress={() => navigation.navigate(ROUTES.SETTINGS)}
            />
            <Divider />
            <List.Item
              title="Default Assistant"
              description={activePal?.name ?? 'Default chat'}
              style={styles.listItem}
              left={props => (
                <List.Icon
                  {...props}
                  icon="account-voice"
                  style={styles.listIcon}
                />
              )}
              right={props => (
                <List.Icon
                  {...props}
                  icon="chevron-right"
                  style={styles.listChevron}
                />
              )}
              onPress={() => navigation.navigate(ROUTES.PALS)}
            />
          </List.Section>
        </Card.Content>
      </Card>

      {/* 2. Active Ride Audio */}
      <Card mode="outlined" style={styles.card}>
        <Card.Content style={styles.cardContent}>
          <SectionHeader
            icon="headphones"
            title="Active Ride Audio"
            subtitle="Audio route while riding with ENT"
          />

          <View style={styles.audioModeBlock}>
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
                ? 'Works locked in pocket via CallKit + HFP.'
                : voiceModeStore.voiceAudioMode === 'directDocked'
                  ? 'Best for handlebar-mounted rides (app open).'
                  : 'Auto switches by screen state. Pocket works locked.'}
            </Text>
          </View>

          <Divider />

          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text variant="bodyLarge">Use A2DP for mounted replies</Text>
              <Text
                variant="bodySmall"
                style={{color: theme.colors.onSurfaceVariant}}>
                Higher-quality playback for replies when mounted.
              </Text>
            </View>
            <Switch
              testID="a2dp-docked-tts-switch"
              value={voiceModeStore.useA2DPForDockedTTS}
              onValueChange={v => voiceModeStore.setUseA2DPForDockedTTS(v)}
            />
          </View>
        </Card.Content>
      </Card>

      {/* 3. Voice Test & Session */}
      <Card mode="outlined" style={styles.card}>
        <Card.Content style={styles.cardContent}>
          <SectionHeader
            icon="microphone-settings"
            title="Voice Session"
            subtitle="Live coordinator state & test trigger"
          />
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
            contentStyle={styles.buttonContent}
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
        </Card.Content>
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
  listSection: {
    marginVertical: 0,
  },
  listItem: {
    paddingHorizontal: 0,
    paddingVertical: 4,
  },
  listIcon: {
    marginLeft: 0,
    marginRight: 8,
    alignSelf: 'center',
  },
  listChevron: {
    marginRight: 0,
    alignSelf: 'center',
  },
  audioModeBlock: {
    gap: 10,
  },
  buttonContent: {
    minHeight: 42,
  },
  mono: {
    fontFamily: monoFont,
  },
});
