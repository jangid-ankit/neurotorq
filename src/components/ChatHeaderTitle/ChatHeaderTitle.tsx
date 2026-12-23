import React, {useContext} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {Text} from 'react-native-paper';

import {styles} from './styles';
import {chatSessionStore, modelStore, modelSwitcherStore} from '../../store';
import {colors} from '../../screens/NeuroTorq/theme';
import {L10nContext} from '../../utils';

export const ChatHeaderTitle: React.FC = observer(() => {
  const l10n = useContext(L10nContext);
  const activeSessionId = chatSessionStore.activeSessionId;
  const activeSession = chatSessionStore.sessions.find(
    session => session.id === activeSessionId,
  );

  const strategy = modelSwitcherStore.strategy;
  const tinyLoaded = modelSwitcherStore.isTinyLoaded();
  const tinyLoading = modelSwitcherStore.isTinyContextLoading;
  const mainLoaded = modelSwitcherStore.isMainLoaded();
  const mainLoading = modelStore.isContextLoading;
  const anyLoading = tinyLoading || mainLoading;

  let subtitle = 'No model loaded';
  let dotColor = colors.textMuted;

  if (tinyLoading) {
    const name =
      modelStore.availableModels.find(
        m => m.id === modelSwitcherStore.tinyLoadingModelId,
      )?.name ?? 'fast model';
    subtitle = `Loading ${name}…`;
    dotColor = colors.warning;
  } else if (mainLoading) {
    subtitle = `Loading ${modelStore.loadingModel?.name ?? 'model'}…`;
    dotColor = colors.warning;
  } else if (strategy === 'dual-resident') {
    if (tinyLoaded && mainLoaded) {
      subtitle = 'Dual · Fast + Smart loaded';
      dotColor = colors.success;
    } else if (tinyLoaded) {
      subtitle = 'Dual · Fast loaded (Smart idle)';
      dotColor = colors.warning;
    } else if (mainLoaded) {
      subtitle = 'Dual · Smart loaded (Fast idle)';
      dotColor = colors.warning;
    } else {
      subtitle = 'Dual · No slots loaded';
      dotColor = colors.textMuted;
    }
  } else if (strategy === 'single-swap') {
    subtitle = mainLoaded
      ? `Swap · ${modelStore.activeModel?.name ?? 'Model'}`
      : 'Swap · No model loaded';
    dotColor = mainLoaded ? colors.accent : colors.textMuted;
  } else if (strategy === 'force-350m') {
    const tiny = modelSwitcherStore.resolvedTinyModel;
    const loaded = tiny ? modelSwitcherStore.isModelLoaded(tiny.id) : false;
    subtitle = loaded
      ? `Fast · ${tiny?.name ?? '≤1B'}`
      : `Fast · ${tiny?.name ?? 'No ≤1B'} (unloaded)`;
    dotColor = loaded ? colors.success : colors.textMuted;
  } else if (strategy === 'force-1.7b') {
    const main = modelSwitcherStore.resolvedMainModel;
    const loaded = main ? modelSwitcherStore.isModelLoaded(main.id) : false;
    subtitle = loaded
      ? `Smart · ${main?.name ?? '>1B'}`
      : `Smart · ${main?.name ?? 'No >1B'} (unloaded)`;
    dotColor = loaded ? colors.accent : colors.textMuted;
  }

  return (
    <View style={styles.container}>
      <Text numberOfLines={1} variant="titleSmall">
        {activeSession?.title || l10n.components.chatHeaderTitle.defaultTitle}
      </Text>
      <View style={localStyles.subtitleRow}>
        {anyLoading ? (
          <ActivityIndicator size={10} color={colors.warning} />
        ) : (
          <View style={[localStyles.dot, {backgroundColor: dotColor}]} />
        )}
        <Text numberOfLines={1} variant="bodySmall" style={localStyles.subtitle}>
          {subtitle}
        </Text>
      </View>
    </View>
  );
});

const localStyles = StyleSheet.create({
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  subtitle: {
    opacity: 0.9,
  },
});
