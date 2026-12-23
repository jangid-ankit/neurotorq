import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {
  Dimensions,
  Keyboard,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import {observer} from 'mobx-react';
import {Text} from 'react-native-paper';
import BottomSheet, {BottomSheetScrollView} from '@gorhom/bottom-sheet';

import {CustomBackdrop} from '../Sheet/CustomBackdrop';
import {RouterSlotsPanel} from '../RouterSlotsPanel/RouterSlotsPanel';
import {CloseIcon} from '../../assets/icons';
import {colors} from '../../screens/NeuroTorq/theme';
import type {Pal} from '../../types/pal';

interface ChatPalModelPickerSheetProps {
  isVisible: boolean;
  chatInputHeight: number;
  onClose: () => void;
  onModelSelect?: (modelId: string) => void;
  onPalSelect?: (palId: string | undefined) => void;
  onPalSettingsSelect?: (pal: Pal) => void;
}

/**
 * Unified dark NeuroTorq Models & Router sheet.
 * - Memoized snapPoints & backdrop prevent accidental auto-close when switching modes.
 * - Explicit dark background ensures crisp contrast for all titles and badges.
 * - Manual close only (pan down or tap ×).
 */
export const ChatPalModelPickerSheet = observer(
  ({isVisible, chatInputHeight, onClose}: ChatPalModelPickerSheetProps) => {
    const bottomSheetRef = useRef<BottomSheet>(null);
    const snapPoints = useMemo(
      () => [Math.min(580, Math.round(Dimensions.get('window').height * 0.76))],
      [],
    );

    const renderBackdrop = useCallback(
      (props: any) => <CustomBackdrop {...props} />,
      [],
    );

    useEffect(() => {
      if (isVisible) {
        Keyboard.dismiss();
      }
    }, [isVisible]);

    if (!isVisible) {
      return null;
    }

    return (
      <BottomSheet
        ref={bottomSheetRef}
        index={0}
        snapPoints={snapPoints}
        enablePanDownToClose
        enableDynamicSizing={false}
        onClose={onClose}
        bottomInset={chatInputHeight}
        backdropComponent={renderBackdrop}
        backgroundStyle={styles.sheetBg}
        handleIndicatorStyle={styles.handle}>
        <BottomSheetScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}>
          <View style={styles.header}>
            <Text style={styles.title}>Models &amp; Router</Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close Models and Router"
              hitSlop={10}
              style={styles.closeBtn}>
              <CloseIcon stroke={colors.text} width={18} height={18} />
            </Pressable>
          </View>
          <RouterSlotsPanel showModelPickerList showQuickToggles />
        </BottomSheetScrollView>
      </BottomSheet>
    );
  },
);

const styles = StyleSheet.create({
  sheetBg: {
    backgroundColor: colors.bg,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  handle: {
    backgroundColor: colors.textMuted,
    width: 40,
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 28,
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  title: {
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
});
