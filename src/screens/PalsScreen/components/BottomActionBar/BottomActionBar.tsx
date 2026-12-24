import React, {useContext} from 'react';
import {View, TouchableOpacity} from 'react-native';

import {Text} from 'react-native-paper';
import {observer} from 'mobx-react-lite';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {PlusIcon} from '../../../../assets/icons';

import {useTheme} from '../../../../hooks';
import {L10nContext} from '../../../../utils';

import {createStyles} from './styles';

interface BottomActionBarProps {
  onAddAssistant: () => void;
}

export const BottomActionBar: React.FC<BottomActionBarProps> = observer(
  ({onAddAssistant}) => {
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    const styles = createStyles(theme, insets);
    const l10n = useContext(L10nContext);

    const iconSize = 24;
    const iconColor = theme.colors.onSurfaceVariant;

    return (
      <View style={styles.container}>
        <View style={styles.actionBar}>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={onAddAssistant}
            testID="bottom-action-add">
            <View style={styles.iconContainer}>
              <PlusIcon stroke={iconColor} width={iconSize} height={iconSize} />
            </View>
            <Text style={styles.actionLabel}>{l10n.palsScreen.addPal}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  },
);
