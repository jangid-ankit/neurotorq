import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {Dimensions, Keyboard, Pressable, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {Text} from 'react-native-paper';
import BottomSheet, {BottomSheetScrollView} from '@gorhom/bottom-sheet';

import {CustomBackdrop} from '../Sheet/CustomBackdrop';
import {RouterSlotsPanel} from '../RouterSlotsPanel/RouterSlotsPanel';
import {CloseIcon} from '../../assets/icons';
import {chatSessionStore, palStore} from '../../store';
import {colors, monoFont} from '../../screens/NeuroTorq/theme';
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
  ({
    isVisible,
    chatInputHeight,
    onClose,
    onPalSettingsSelect,
  }: ChatPalModelPickerSheetProps) => {
    const bottomSheetRef = useRef<BottomSheet>(null);
    const snapPoints = useMemo(
      () => [Math.min(620, Math.round(Dimensions.get('window').height * 0.8))],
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

    const assistants = palStore.getLocalPals();
    const activePalId = chatSessionStore.activePalId;
    const activePal = activePalId
      ? assistants.find(p => p.id === activePalId)
      : undefined;

    const handleSelectAssistant = (palId: string | undefined) => {
      chatSessionStore.setActivePal(palId).catch(() => {});
    };

    const handleEditActiveAssistant = async () => {
      if (!activePal) {
        return;
      }
      await chatSessionStore.setActivePal(activePal.id).catch(() => {});
      onClose();
      onPalSettingsSelect?.(activePal);
    };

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

          <View style={styles.assistantCard}>
            <View style={styles.assistantHeader}>
              <Text style={styles.sectionLabel}>ACTIVE ASSISTANT</Text>
              {activePal && onPalSettingsSelect ? (
                <Pressable
                  testID="edit-active-assistant-btn"
                  onPress={handleEditActiveAssistant}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit ${activePal.name}`}
                  style={styles.editBtn}>
                  <Text style={styles.editBtnText}>Edit Prompt</Text>
                </Pressable>
              ) : null}
            </View>
            <View style={styles.assistantChips}>
              <Pressable
                testID="assistant-chip-none"
                onPress={() => handleSelectAssistant(undefined)}
                style={[
                  styles.assistantChip,
                  !activePalId && styles.assistantChipActive,
                ]}>
                <Text
                  style={[
                    styles.assistantChipText,
                    !activePalId && styles.assistantChipTextActive,
                  ]}>
                  None
                </Text>
              </Pressable>
              {assistants.map(pal => {
                const selected = pal.id === activePalId;
                const dotColor = pal.color?.[0] ?? colors.accent;
                return (
                  <Pressable
                    key={pal.id}
                    testID={`assistant-chip-${pal.id}`}
                    onPress={() => handleSelectAssistant(pal.id)}
                    style={[
                      styles.assistantChip,
                      selected && styles.assistantChipActive,
                    ]}>
                    <View
                      style={[
                        styles.assistantDot,
                        {backgroundColor: selected ? '#FFFFFF' : dotColor},
                      ]}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.assistantChipText,
                        selected && styles.assistantChipTextActive,
                      ]}>
                      {pal.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {activePal?.description ? (
              <Text numberOfLines={2} style={styles.assistantDesc}>
                {activePal.description}
              </Text>
            ) : null}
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
  assistantCard: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  assistantHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    color: colors.textMuted,
    fontSize: 10.5,
    fontWeight: '700',
    fontFamily: monoFont,
  },
  editBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 7,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  editBtnText: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  assistantChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  assistantChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    maxWidth: '100%',
  },
  assistantChipActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  assistantDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  assistantChipText: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  assistantChipTextActive: {
    color: '#FFFFFF',
  },
  assistantDesc: {
    color: colors.textMuted,
    fontSize: 11.5,
    lineHeight: 16,
  },
});
