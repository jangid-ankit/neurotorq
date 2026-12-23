import React, {useContext} from 'react';
import {View} from 'react-native';
import {Text} from 'react-native-paper';
import {observer} from 'mobx-react';

import {useTheme} from '../../hooks';
import {createStyles} from './styles';
import {L10nContext} from '../../utils';

interface VideoPalEmptyPlaceholderProps {
  bottomComponentHeight: number;
}

export const VideoPalEmptyPlaceholder = observer(
  ({bottomComponentHeight}: VideoPalEmptyPlaceholderProps) => {
    const theme = useTheme();
    const l10n = useContext(L10nContext);
    const styles = createStyles({theme});

    return (
      <View
        style={[styles.container, {paddingBottom: bottomComponentHeight + 20}]}>
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 16,
            backgroundColor: '#141922',
            borderWidth: 1,
            borderColor: '#3B82F6',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 16,
          }}>
          <Text style={{color: '#3B82F6', fontSize: 22, fontWeight: '800'}}>
            NT
          </Text>
        </View>

        <View style={styles.content}>
          <Text style={styles.title}>{l10n.video.emptyPlaceholder.title}</Text>
          <Text style={styles.subtitle}>
            {l10n.video.emptyPlaceholder.subtitle}
          </Text>

          <View style={styles.experimentalNotice}>
            <Text style={styles.experimentalText}>
              {l10n.video.emptyPlaceholder.experimentalNotice}
            </Text>
          </View>

          <View style={styles.instructionsContainer}>
            <Text style={styles.instructionsTitle}>
              {l10n.video.emptyPlaceholder.howToUse}
            </Text>
            <Text style={styles.instructionStep}>
              {l10n.video.emptyPlaceholder.step1}
            </Text>
            <Text style={styles.instructionStep}>
              {l10n.video.emptyPlaceholder.step2}
            </Text>
            <Text style={styles.instructionStep}>
              {l10n.video.emptyPlaceholder.step3}
            </Text>
            <Text style={styles.instructionStep}>
              {l10n.video.emptyPlaceholder.step4}
            </Text>
          </View>
        </View>
      </View>
    );
  },
);
