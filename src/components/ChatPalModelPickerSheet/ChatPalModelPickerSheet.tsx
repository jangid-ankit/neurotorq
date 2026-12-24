import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {
  ActivityIndicator,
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
import {CloseIcon} from '../../assets/icons';
import {
  chatSessionStore,
  modelStore,
  palStore,
  telemetryStore,
} from '../../store';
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
 * Lean dark NeuroTorq Models & Assistant sheet.
 * One model is loaded in RAM at a time via modelStore.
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

    const downloadedModels = modelStore.availableModels.filter(
      m => m.isDownloaded,
    );
    const activeModelId = modelStore.activeModelId;
    const isLoading = modelStore.isContextLoading;
    const loadingModelId = modelStore.loadingModel?.id;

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
            <Text style={styles.title}>Model &amp; Assistant</Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close Model and Assistant picker"
              hitSlop={10}
              style={styles.closeBtn}>
              <CloseIcon stroke={colors.text} width={18} height={18} />
            </Pressable>
          </View>

          <View style={styles.card}>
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
                        selected && styles.assistantDotActive,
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

          <View style={styles.toggleRow}>
            <Text style={styles.toggleLabel}>
              Fuel Model:{' '}
              {telemetryStore.fuelModelMode === 'ols'
                ? 'OLS (CB350RS)'
                : 'Speed-Density'}
            </Text>
            <Pressable
              style={styles.pillToggle}
              onPress={() =>
                telemetryStore.setFuelModelMode(
                  telemetryStore.fuelModelMode === 'ols'
                    ? 'speed-density'
                    : 'ols',
                )
              }>
              <Text style={styles.pillToggleText}>
                Use {telemetryStore.fuelModelMode === 'ols' ? 'SD' : 'OLS'}
              </Text>
            </Pressable>
          </View>

          <Text style={styles.sectionLabel}>
            LOCAL MODELS (1 IN RAM AT A TIME)
          </Text>
          {downloadedModels.length === 0 ? (
            <Text style={styles.empty}>
              No models downloaded yet. Download a model from the Models tab.
            </Text>
          ) : (
            downloadedModels.map(m => {
              const isLoaded = Boolean(
                modelStore.context && activeModelId === m.id,
              );
              const isModelLoading = isLoading && loadingModelId === m.id;
              return (
                <View
                  key={m.id}
                  style={[styles.modelRow, isLoaded && styles.modelRowLoaded]}>
                  <View style={styles.modelMeta}>
                    <Text numberOfLines={1} style={styles.modelName}>
                      {m.name}
                    </Text>
                    <Text style={styles.modelSub}>
                      {isModelLoading
                        ? 'Loading into RAM…'
                        : isLoaded
                          ? '● Loaded in RAM'
                          : 'Unloaded'}
                    </Text>
                  </View>
                  <Pressable
                    disabled={isLoading}
                    style={[
                      styles.actionBtn,
                      isLoaded && styles.actionBtnDanger,
                      isLoading && !isModelLoading && styles.actionBtnDisabled,
                    ]}
                    onPress={() => {
                      if (isLoaded) {
                        modelStore.manualReleaseContext().catch(() => {});
                      } else {
                        modelStore.initContext(m).catch(() => {});
                      }
                    }}>
                    {isModelLoading ? (
                      <ActivityIndicator size="small" color={colors.warning} />
                    ) : (
                      <Text style={styles.actionText}>
                        {isLoaded ? 'Unload' : 'Load'}
                      </Text>
                    )}
                  </Pressable>
                </View>
              );
            })
          )}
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
  card: {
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
    marginTop: 2,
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
    backgroundColor: colors.accent,
  },
  assistantDotActive: {
    backgroundColor: '#FFFFFF',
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
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: colors.border,
  },
  toggleLabel: {color: colors.text, fontSize: 13, fontWeight: '500'},
  pillToggle: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: colors.accentSoft,
  },
  pillToggleText: {color: colors.accent, fontSize: 11, fontWeight: '700'},
  empty: {color: colors.textMuted, fontSize: 12, lineHeight: 18},
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  modelRowLoaded: {
    borderColor: colors.success,
  },
  modelMeta: {flex: 1},
  modelName: {color: colors.text, fontSize: 13, fontWeight: '600'},
  modelSub: {color: colors.textMuted, fontSize: 11, marginTop: 1},
  actionBtn: {
    minWidth: 64,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
    alignItems: 'center',
  },
  actionBtnDanger: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
  },
  actionBtnDisabled: {
    opacity: 0.45,
  },
  actionText: {color: colors.text, fontSize: 11, fontWeight: '700'},
});
