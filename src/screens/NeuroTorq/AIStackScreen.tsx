import React, {useContext, useState} from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';
import {
  ActivityIndicator,
  Button,
  Card,
  Divider,
  Icon,
  IconButton,
  List,
  SegmentedButtons,
  Switch,
  Text,
} from 'react-native-paper';

import {useTheme} from '../../hooks';
import {hondaBTU} from '../../native/hondaBTU';
import {voiceSession} from '../../native/voiceSession';
import {
  ASR_DISK_HEADROOM_FACTOR,
  ASR_INSUFFICIENT_STORAGE,
  ASR_TIERS,
  ASR_TIER_ORDER,
  type AsrTier,
} from '../../services/asr';
import {
  asrStore,
  chatSessionStore,
  modelStore,
  palStore,
  ttsStore,
  voiceModeStore,
} from '../../store';
import type {VoiceAudioMode} from '../../store/VoiceModeStore';
import {type AvailableLanguage, languageDisplayNames, t} from '../../locales';
import {L10nContext} from '../../utils';
import {asrTierHint, asrTierLabel} from '../../utils/asrTierLabel';
import {ROUTES} from '../../utils/navigationConstants';
import {monoFont} from './theme';

type ExpandedSection = 'llm' | 'stt' | 'tts' | 'assistant' | null;

const AUDIO_MODE_BUTTONS: {value: VoiceAudioMode; label: string}[] = [
  {value: 'automatic', label: 'Auto'},
  {value: 'callKitHFP', label: 'Pocket'},
  {value: 'directDocked', label: 'Mounted'},
];

const languageName = (code: string): string =>
  code in languageDisplayNames
    ? languageDisplayNames[code as AvailableLanguage]
    : code.toUpperCase();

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
  const l10n = useContext(L10nContext);
  const navigation = useNavigation<any>();
  const [expanded, setExpanded] = useState<ExpandedSection>(null);
  const [voiceHint, setVoiceHint] = useState('');

  const toggleSection = (key: Exclude<ExpandedSection, null>) => {
    setExpanded(prev => (prev === key ? null : key));
  };

  const downloadedModels = modelStore.models.filter(m => m.isDownloaded);
  const activePal = chatSessionStore.activePalId
    ? palStore.pals.find(p => p.id === chatSessionStore.activePalId)
    : undefined;
  const ttsEnabled = ttsStore.userTTSOverride ?? ttsStore.deviceMeetsMemory;
  const asrEnabled = asrStore.userASROverride ?? asrStore.deviceSupported;

  return (
    <ScrollView
      style={[styles.root, {backgroundColor: theme.colors.background}]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      {/* 1. Models & Assistant (inline nested pickers) */}
      <Card mode="outlined" style={styles.card}>
        <View style={styles.cardHeaderPad}>
          <SectionHeader
            icon="brain"
            title="Models & Assistant"
            subtitle="Configure LLM, speech, TTS & persona right here"
          />
        </View>
        <Divider />

        {/* Default LLM */}
        <List.Accordion
          title="Default LLM"
          description={modelStore.activeModel?.name ?? 'None loaded'}
          expanded={expanded === 'llm'}
          onPress={() => toggleSection('llm')}
          style={styles.accordion}
          left={props => (
            <List.Icon {...props} icon="chip" style={styles.accordionIcon} />
          )}>
          <Divider />
          <View style={styles.nestedBody}>
            {downloadedModels.length === 0 ? (
              <Text
                variant="bodySmall"
                style={{color: theme.colors.onSurfaceVariant}}>
                No downloaded models yet. Browse Models to download one.
              </Text>
            ) : (
              downloadedModels.map(model => {
                const isActive = modelStore.activeModelId === model.id;
                const isLoading = modelStore.isContextLoading && isActive;
                return (
                  <View key={model.id} style={styles.optionRow}>
                    <View style={styles.rowText}>
                      <Text variant="bodyMedium" numberOfLines={1}>
                        {model.name}
                      </Text>
                      <Text
                        variant="bodySmall"
                        style={{
                          color: isActive
                            ? theme.colors.primary
                            : theme.colors.onSurfaceVariant,
                        }}>
                        {isLoading
                          ? 'Loading…'
                          : isActive
                            ? 'Loaded'
                            : model.origin}
                      </Text>
                    </View>
                    {isLoading ? (
                      <ActivityIndicator size="small" />
                    ) : isActive ? (
                      <IconButton
                        mode="outlined"
                        icon="eject"
                        size={18}
                        iconColor={theme.colors.onSurface}
                        containerColor="transparent"
                        style={[
                          styles.iconAction,
                          {borderColor: theme.colors.outline},
                        ]}
                        accessibilityLabel="Unload model"
                        onPress={() => modelStore.releaseContext()}
                      />
                    ) : (
                      <IconButton
                        mode="outlined"
                        icon="play-circle-outline"
                        size={18}
                        iconColor={theme.colors.onSurface}
                        containerColor="transparent"
                        style={[
                          styles.iconAction,
                          {borderColor: theme.colors.outline},
                        ]}
                        disabled={modelStore.isContextLoading}
                        accessibilityLabel="Load model"
                        onPress={() => modelStore.selectModel(model)}
                      />
                    )}
                  </View>
                );
              })
            )}
            <Button
              mode="text"
              icon="download-outline"
              contentStyle={styles.footerButtonContent}
              onPress={() => navigation.navigate(ROUTES.MODELS)}>
              Browse / Download Models
            </Button>
          </View>
        </List.Accordion>
        <Divider />

        {/* STT / Whisper Tier */}
        <List.Accordion
          title="STT / Whisper Tier"
          description={`${asrTierLabel(asrStore.selectedTier, l10n)}${asrStore.isSelectedTierReady ? ' · Ready' : ''}`}
          expanded={expanded === 'stt'}
          onPress={() => toggleSection('stt')}
          style={styles.accordion}
          left={props => (
            <List.Icon
              {...props}
              icon="waveform"
              style={styles.accordionIcon}
            />
          )}>
          <Divider />
          <View style={styles.nestedBody}>
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text variant="bodyMedium">{l10n.voiceInput.settingTitle}</Text>
                <Text
                  variant="bodySmall"
                  style={{color: theme.colors.onSurfaceVariant}}>
                  {asrStore.deviceSupported
                    ? 'On-device speech-to-text'
                    : l10n.voiceInput.unsupportedDeviceHelper}
                </Text>
              </View>
              <Switch
                value={asrEnabled}
                onValueChange={v => asrStore.setUserASROverride(v)}
              />
            </View>

            {asrStore.asrAvailable ? (
              <View style={styles.row}>
                <View style={styles.rowText}>
                  <Text variant="bodyMedium">
                    {l10n.voiceInput.spokenLanguageLabel}
                  </Text>
                  <Text
                    variant="bodySmall"
                    style={{color: theme.colors.onSurfaceVariant}}>
                    {asrStore.spokenLanguage
                      ? t(l10n.voiceInput.spokenLanguageDetected, {
                          language: languageName(asrStore.spokenLanguage),
                        })
                      : l10n.voiceInput.spokenLanguageAuto}
                  </Text>
                </View>
                {asrStore.spokenLanguage ? (
                  <IconButton
                    mode="outlined"
                    icon="refresh"
                    size={18}
                    iconColor={theme.colors.onSurface}
                    containerColor="transparent"
                    style={[
                      styles.iconAction,
                      {borderColor: theme.colors.outline},
                    ]}
                    accessibilityLabel={l10n.voiceInput.resetLanguageCta}
                    onPress={() => asrStore.setSpokenLanguage(null)}
                  />
                ) : null}
              </View>
            ) : null}

            <Divider />

            {ASR_TIER_ORDER.map((tier: AsrTier) => {
              const state = asrStore.downloadStates[tier];
              const sizeMb = Math.round(
                ASR_TIERS[tier].estimatedBytes / (1024 * 1024),
              );
              const requiredMb = Math.ceil(
                (ASR_TIERS[tier].estimatedBytes * ASR_DISK_HEADROOM_FACTOR) /
                  (1024 * 1024),
              );
              const lowDisk =
                state === 'error' &&
                asrStore.downloadError[tier] === ASR_INSUFFICIENT_STORAGE;
              const freeMb =
                asrStore.freeDiskBytes != null
                  ? Math.floor(asrStore.freeDiskBytes / (1024 * 1024))
                  : null;
              return (
                <View key={tier} style={styles.optionRow}>
                  <View style={styles.rowText}>
                    <Text variant="bodyMedium">{asrTierLabel(tier, l10n)}</Text>
                    <Text
                      variant="bodySmall"
                      style={{color: theme.colors.onSurfaceVariant}}>
                      {asrTierHint(tier, l10n)} · {sizeMb} MB
                    </Text>
                    {lowDisk && freeMb != null ? (
                      <Text
                        variant="bodySmall"
                        style={{color: theme.colors.error}}>
                        {t(l10n.voiceInput.insufficientStorage, {
                          requiredMb,
                          freeMb,
                        })}
                      </Text>
                    ) : null}
                  </View>
                  {state === 'ready' ? (
                    <View style={styles.tierActions}>
                      {tier === asrStore.selectedTier ? (
                        <Text
                          variant="labelLarge"
                          style={{color: theme.colors.primary}}>
                          {l10n.voiceInput.inUseLabel}
                        </Text>
                      ) : (
                        <IconButton
                          mode="outlined"
                          icon="check"
                          size={18}
                          iconColor={theme.colors.onSurface}
                          containerColor="transparent"
                          style={[
                            styles.iconAction,
                            {borderColor: theme.colors.outline},
                          ]}
                          accessibilityLabel={l10n.voiceInput.useCta}
                          onPress={() => asrStore.selectTier(tier)}
                        />
                      )}
                      <IconButton
                        mode="outlined"
                        icon="trash-can-outline"
                        size={18}
                        iconColor={theme.colors.error}
                        containerColor="transparent"
                        style={[
                          styles.iconAction,
                          {borderColor: theme.colors.outline},
                        ]}
                        accessibilityLabel={l10n.voiceInput.removeCta}
                        onPress={() => asrStore.deleteModel(tier)}
                      />
                    </View>
                  ) : state === 'downloading' ? (
                    <View
                      style={[
                        styles.iconAction,
                        styles.iconActionSpinner,
                        {borderColor: theme.colors.outline},
                      ]}>
                      <ActivityIndicator size={16} />
                    </View>
                  ) : (
                    <IconButton
                      mode="outlined"
                      icon={state === 'error' ? 'refresh' : 'download'}
                      size={18}
                      iconColor={theme.colors.onSurface}
                      containerColor="transparent"
                      style={[
                        styles.iconAction,
                        {borderColor: theme.colors.outline},
                      ]}
                      accessibilityLabel={
                        state === 'error'
                          ? l10n.voiceInput.retryCta
                          : l10n.voiceInput.installCta
                      }
                      onPress={() => asrStore.downloadModel(tier)}
                    />
                  )}
                </View>
              );
            })}
          </View>
        </List.Accordion>
        <Divider />

        {/* TTS Voice */}
        <List.Accordion
          title="TTS Voice"
          description={
            !ttsEnabled
              ? 'Off'
              : (ttsStore.currentVoice?.name ?? 'Not selected')
          }
          expanded={expanded === 'tts'}
          onPress={() => toggleSection('tts')}
          style={styles.accordion}
          left={props => (
            <List.Icon
              {...props}
              icon="volume-high"
              style={styles.accordionIcon}
            />
          )}>
          <Divider />
          <View style={styles.nestedBody}>
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text variant="bodyMedium">
                  {l10n.settings.ttsAvailability}
                </Text>
                <Text
                  variant="bodySmall"
                  style={{color: theme.colors.onSurfaceVariant}}>
                  {ttsStore.deviceMeetsMemory
                    ? l10n.settings.ttsAvailabilityDescription
                    : l10n.settings.ttsAvailabilityLowMemoryWarning}
                </Text>
              </View>
              <Switch
                value={ttsEnabled}
                onValueChange={v => ttsStore.setUserTTSOverride(v)}
              />
            </View>

            <View style={styles.optionRow}>
              <View style={styles.rowText}>
                <Text variant="bodyMedium">Selected voice</Text>
                <Text
                  variant="bodySmall"
                  style={{color: theme.colors.onSurfaceVariant}}>
                  {ttsStore.currentVoice?.name ?? 'None selected'}
                </Text>
              </View>
              <IconButton
                mode="outlined"
                icon="account-voice"
                size={18}
                iconColor={ttsEnabled ? theme.colors.onSurface : undefined}
                containerColor="transparent"
                style={[styles.iconAction, {borderColor: theme.colors.outline}]}
                disabled={!ttsEnabled}
                accessibilityLabel="Choose Voice"
                onPress={() => ttsStore.openSetupSheet()}
              />
            </View>
          </View>
        </List.Accordion>
        <Divider />

        {/* Default Assistant */}
        <List.Accordion
          title="Default Assistant"
          description={activePal?.name ?? 'Default chat'}
          expanded={expanded === 'assistant'}
          onPress={() => toggleSection('assistant')}
          style={styles.accordion}
          left={props => (
            <List.Icon
              {...props}
              icon="account-voice"
              style={styles.accordionIcon}
            />
          )}>
          <Divider />
          <View style={styles.nestedBody}>
            <List.Item
              title="Default chat"
              description="No custom assistant persona"
              style={styles.nestedListItem}
              right={props =>
                !chatSessionStore.activePalId ? (
                  <List.Icon
                    {...props}
                    icon="check"
                    color={theme.colors.primary}
                  />
                ) : null
              }
              onPress={() => chatSessionStore.setActivePal(undefined)}
            />
            {palStore.pals.map(pal => {
              const isSelected = chatSessionStore.activePalId === pal.id;
              return (
                <List.Item
                  key={pal.id}
                  title={pal.name}
                  style={styles.nestedListItem}
                  right={props =>
                    isSelected ? (
                      <List.Icon
                        {...props}
                        icon="check"
                        color={theme.colors.primary}
                      />
                    ) : null
                  }
                  onPress={() => chatSessionStore.setActivePal(pal.id)}
                />
              );
            })}
            <Button
              mode="text"
              icon="pencil-outline"
              contentStyle={styles.footerButtonContent}
              onPress={() => navigation.navigate(ROUTES.PALS)}>
              Manage Assistants
            </Button>
          </View>
        </List.Accordion>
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
            textColor={hondaBTU.supported ? theme.colors.onSurface : undefined}
            style={[styles.outlinedAction, {borderColor: theme.colors.outline}]}
            contentStyle={styles.buttonContent}
            labelStyle={styles.outlinedActionLabel}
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
  cardHeaderPad: {
    paddingHorizontal: 16,
    paddingVertical: 16,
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
  accordion: {
    paddingVertical: 4,
    paddingHorizontal: 16,
  },
  accordionIcon: {
    marginLeft: 0,
    marginRight: 8,
  },
  nestedBody: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  nestedListItem: {
    paddingHorizontal: 0,
    paddingVertical: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  tierActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  audioModeBlock: {
    gap: 10,
  },
  iconAction: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    margin: 0,
  },
  iconActionSpinner: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlinedAction: {
    borderRadius: 999,
    borderWidth: 1,
  },
  outlinedActionLabel: {
    fontSize: 13,
    fontWeight: '600',
    marginVertical: 7,
    marginHorizontal: 8,
  },
  buttonContent: {
    minHeight: 42,
  },
  footerButtonContent: {
    justifyContent: 'flex-start',
  },
  mono: {
    fontFamily: monoFont,
  },
});
