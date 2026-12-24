import React, {useState, useCallback} from 'react';
import {View, FlatList, useWindowDimensions} from 'react-native';
import {Text} from 'react-native-paper';
import {observer} from 'mobx-react-lite';

import {PlusIcon} from '../../assets/icons';

import {useTheme} from '../../hooks';
import {createStyles} from './styles';
import {chunkIntoRows, computePalGridLayout} from './palGridLayout';

import {BottomActionBar, PalGridRow} from './components';
import {PalSheet} from '../../components/PalsSheets';

import {
  createNewAssistantPal,
  preparePalForEditing,
} from '../../utils/pal-templates';

import {palStore, Pal} from '../../store';

export const PalsScreen: React.FC = observer(() => {
  const theme = useTheme();
  const styles = createStyles(theme);
  const {width: windowWidth} = useWindowDimensions();

  const [showPalSheet, setShowPalSheet] = useState(false);
  const [currentPal, setCurrentPal] = useState<Partial<Pal> | null>(null);

  const handleCreateAssistant = useCallback(() => {
    setCurrentPal(createNewAssistantPal());
    setShowPalSheet(true);
  }, []);

  const handlePalPress = useCallback((pal: Pal) => {
    setCurrentPal(preparePalForEditing(pal));
    setShowPalSheet(true);
  }, []);

  const renderEmptyState = () => (
    <View style={styles.emptyState}>
      <PlusIcon stroke={theme.colors.onSurfaceVariant} width={48} height={48} />
      <Text style={styles.emptyStateText}>
        {'No Assistants yet.\nTap Add Assistant to create your first one!'}
      </Text>
    </View>
  );

  const {columns, cardWidth} = computePalGridLayout(windowWidth);
  const localPals = palStore.getLocalPals();
  const rows = chunkIntoRows(localPals, columns);

  return (
    <View style={styles.container}>
      <FlatList
        data={rows}
        keyExtractor={row => row.key}
        renderItem={({item}) => (
          <PalGridRow
            row={item}
            cardWidth={cardWidth}
            onPalPress={handlePalPress}
          />
        )}
        contentContainerStyle={styles.listContainer}
        ListEmptyComponent={renderEmptyState}
        showsVerticalScrollIndicator={false}
        testID="pals-flat-list"
      />

      <BottomActionBar onAddAssistant={handleCreateAssistant} />

      {showPalSheet && currentPal && (
        <PalSheet
          isVisible={showPalSheet}
          onClose={() => {
            setShowPalSheet(false);
            setCurrentPal(null);
          }}
          pal={currentPal}
        />
      )}
    </View>
  );
});

export default PalsScreen;
