import React, {useContext} from 'react';
import {ActivityIndicator, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {Text} from 'react-native-paper';

import {styles} from './styles';
import {chatSessionStore, modelStore} from '../../store';
import {colors} from '../../screens/NeuroTorq/theme';
import {L10nContext} from '../../utils';

export const ChatHeaderTitle: React.FC = observer(() => {
  const l10n = useContext(L10nContext);
  const activeSessionId = chatSessionStore.activeSessionId;
  const activeSession = chatSessionStore.sessions.find(
    session => session.id === activeSessionId,
  );

  const isLoading = modelStore.isContextLoading;
  const isLoaded = Boolean(modelStore.context && modelStore.activeModelId);

  let subtitle = 'No model loaded';
  let dotColor = colors.textMuted;

  if (isLoading) {
    subtitle = `Loading ${modelStore.loadingModel?.name ?? 'model'}…`;
    dotColor = colors.warning;
  } else if (isLoaded) {
    subtitle = modelStore.activeModel?.name ?? 'Model loaded';
    dotColor = colors.success;
  }

  return (
    <View style={styles.container}>
      <Text numberOfLines={1} variant="titleSmall">
        {activeSession?.title || l10n.components.chatHeaderTitle.defaultTitle}
      </Text>
      <View style={localStyles.subtitleRow}>
        {isLoading ? (
          <ActivityIndicator size={10} color={colors.warning} />
        ) : (
          <View style={[localStyles.dot, {backgroundColor: dotColor}]} />
        )}
        <Text
          numberOfLines={1}
          variant="bodySmall"
          style={localStyles.subtitle}>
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
