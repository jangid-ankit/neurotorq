import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import {observer} from 'mobx-react';
import {Text} from 'react-native-paper';

import {modelStore, modelSwitcherStore, telemetryStore} from '../../store';
import type {RouterStrategy} from '../../store/ModelSwitcherStore';
import {colors, monoFont} from '../../screens/NeuroTorq/theme';
import type {Model} from '../../utils/types';

const MODES: Array<{key: RouterStrategy; label: string}> = [
  {key: 'dual-resident', label: 'Dual'},
  {key: 'single-swap', label: 'Swap'},
  {key: 'force-350m', label: '350M'},
  {key: 'force-1.7b', label: '1.7B'},
];

interface RouterSlotsPanelProps {
  /** Compact header variant used at top of ModelsScreen vs full Chat sheet */
  showModelPickerList?: boolean;
  showQuickToggles?: boolean;
}

/**
 * Shared, mode-aware Models & Router panel used inside BOTH the Chat sheet
 * and the top of the Models tab so state and UI stay 100% synced.
 */
export const RouterSlotsPanel: React.FC<RouterSlotsPanelProps> = observer(
  ({showModelPickerList = true, showQuickToggles = true}) => {
    const strategy = modelSwitcherStore.strategy;
    const tiny = modelSwitcherStore.resolvedTinyModel;
    const main = modelSwitcherStore.resolvedMainModel;
    const fastCandidates = modelSwitcherStore.fastCandidates;
    const smartCandidates = modelSwitcherStore.smartCandidates;

    const tinyLoaded = modelSwitcherStore.isTinyLoaded();
    const tinyLoading = modelSwitcherStore.isTinyContextLoading;
    const mainLoaded = modelSwitcherStore.isMainLoaded();
    const mainLoading = modelStore.isContextLoading;

    const activeModel = modelStore.activeModel;

    const renderSlotCard = (params: {
      label: string;
      model: Model | null;
      loaded: boolean;
      loading: boolean;
      emptyHint: string;
      onLoad: () => void;
      onUnload: () => void;
    }) => {
      const dotColor = params.loading
        ? colors.warning
        : params.loaded
          ? colors.success
          : colors.textMuted;
      return (
        <View style={[styles.slotCard, params.loaded && styles.slotCardLoaded]}>
          <View style={styles.slotHeader}>
            {params.loading ? (
              <ActivityIndicator size="small" color={colors.warning} />
            ) : (
              <View style={[styles.dot, {backgroundColor: dotColor}]} />
            )}
            <Text style={styles.slotLabel}>{params.label}</Text>
          </View>
          <Text numberOfLines={1} style={styles.slotName}>
            {params.model?.name ?? params.emptyHint}
          </Text>
          <Text style={styles.slotState}>
            {params.loading
              ? 'Loading into RAM…'
              : params.loaded
                ? 'Loaded in RAM'
                : 'Unloaded'}
          </Text>
          {params.model ? (
            <Pressable
              disabled={params.loading}
              style={[
                styles.slotAction,
                params.loaded && styles.slotActionDanger,
                params.loading && styles.slotActionDisabled,
              ]}
              onPress={params.loaded ? params.onUnload : params.onLoad}>
              <Text style={styles.slotActionText}>
                {params.loading
                  ? 'Loading…'
                  : params.loaded
                    ? 'Unload'
                    : 'Load'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      );
    };

    return (
      <View style={styles.wrap}>
        {/* Mode selector */}
        <View style={styles.segment}>
          {MODES.map(m => {
            const active = strategy === m.key;
            return (
              <Pressable
                key={m.key}
                style={[styles.segBtn, active && styles.segBtnActive]}
                onPress={() => modelSwitcherStore.setStrategy(m.key)}>
                <Text style={[styles.segText, active && styles.segTextActive]}>
                  {m.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Mode-specific Slot Cards */}
        {strategy === 'dual-resident' ? (
          <>
            <View style={styles.slotsRow}>
              {renderSlotCard({
                label: 'FAST SLOT (≤1B)',
                model: tiny,
                loaded: tinyLoaded,
                loading: tinyLoading,
                emptyHint: 'No ≤1B model',
                onLoad: () => modelSwitcherStore.ensureTinyContextLoaded(),
                onUnload: () => modelSwitcherStore.releaseTinyContext(),
              })}
              {renderSlotCard({
                label: 'SMART SLOT (>1B)',
                model: main,
                loaded: mainLoaded,
                loading: mainLoading,
                emptyHint: 'No >1B model',
                onLoad: () => {
                  if (main) {
                    modelStore.initContext(main).catch(() => {});
                  }
                },
                onUnload: () => modelStore.manualReleaseContext(),
              })}
            </View>
            {tiny && main && (!tinyLoaded || !mainLoaded) && !tinyLoading && !mainLoading ? (
              <Pressable
                style={styles.loadBothBtn}
                onPress={() => modelSwitcherStore.loadBothDualSlots()}>
                <Text style={styles.loadBothText}>Load Both Into RAM</Text>
              </Pressable>
            ) : null}
          </>
        ) : strategy === 'single-swap' ? (
          <View style={styles.swapCard}>
            <View style={styles.slotHeader}>
              {mainLoading ? (
                <ActivityIndicator size="small" color={colors.warning} />
              ) : (
                <View
                  style={[
                    styles.dot,
                    {
                      backgroundColor: mainLoaded
                        ? colors.accent
                        : colors.textMuted,
                    },
                  ]}
                />
              )}
              <Text style={styles.slotLabel}>
                SINGLE-SWAP · 1 MODEL IN RAM AT A TIME
              </Text>
            </View>
            <Text numberOfLines={1} style={styles.slotName}>
              {mainLoading
                ? `Loading ${modelStore.loadingModel?.name ?? 'model'}…`
                : mainLoaded
                  ? `Active in RAM: ${activeModel?.name ?? 'Model'}`
                  : 'No model loaded in RAM'}
            </Text>
            <Text style={styles.swapMeta}>
              Fast: {tiny?.name ?? 'none'} · Smart: {main?.name ?? 'none'}
            </Text>
            {mainLoaded ? (
              <Pressable
                style={[styles.slotAction, styles.slotActionDanger]}
                onPress={() => modelStore.manualReleaseContext()}>
                <Text style={styles.slotActionText}>Unload Active Model</Text>
              </Pressable>
            ) : null}
          </View>
        ) : strategy === 'force-350m' ? (
          renderSlotCard({
            label: 'FAST MODEL ONLY (≤1B)',
            model: tiny,
            loaded: tiny ? modelSwitcherStore.isModelLoaded(tiny.id) : false,
            loading: tiny ? modelSwitcherStore.isModelLoading(tiny.id) : false,
            emptyHint: 'No ≤1B model downloaded',
            onLoad: () => {
              if (tiny) {
                modelSwitcherStore.loadModelCard(tiny).catch(() => {});
              }
            },
            onUnload: () => {
              if (tiny) {
                modelSwitcherStore.unloadModelCard(tiny).catch(() => {});
              }
            },
          })
        ) : (
          renderSlotCard({
            label: 'SMART MODEL ONLY (>1B)',
            model: main,
            loaded: main ? modelSwitcherStore.isModelLoaded(main.id) : false,
            loading: main ? modelSwitcherStore.isModelLoading(main.id) : false,
            emptyHint: 'No >1B model downloaded',
            onLoad: () => {
              if (main) {
                modelSwitcherStore.loadModelCard(main).catch(() => {});
              }
            },
            onUnload: () => {
              if (main) {
                modelSwitcherStore.unloadModelCard(main).catch(() => {});
              }
            },
          })
        )}

        {/* Quick Toggles */}
        {showQuickToggles ? (
          <View style={styles.togglesGroup}>
            <View style={styles.toggleRow}>
              <Text style={styles.toggleLabel}>Zero-LLM Sensor Fast-Path</Text>
              <Switch
                value={modelSwitcherStore.deterministicFastPathEnabled}
                onValueChange={v =>
                  modelSwitcherStore.setDeterministicFastPath(v)
                }
              />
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
                  Use{' '}
                  {telemetryStore.fuelModelMode === 'ols' ? 'SD' : 'OLS'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Mode-filtered model list */}
        {showModelPickerList ? (
          <View style={styles.listWrap}>
            {strategy === 'force-350m' ? (
              <>
                <Text style={styles.sectionLabel}>FAST MODELS (≤1B)</Text>
                {fastCandidates.length === 0 ? (
                  <Text style={styles.empty}>
                    No ≤1B model downloaded yet. Download LFM2.5-350M from the
                    Models tab.
                  </Text>
                ) : (
                  fastCandidates.map(m => {
                    const loaded = modelSwitcherStore.isModelLoaded(m.id);
                    const loading = modelSwitcherStore.isModelLoading(m.id);
                    const selected = tiny?.id === m.id;
                    return (
                      <View
                        key={m.id}
                        style={[
                          styles.modelRow,
                          selected && styles.modelRowSelected,
                        ]}>
                        <View style={styles.modelMeta}>
                          <Text numberOfLines={1} style={styles.modelName}>
                            {m.name}
                          </Text>
                          <Text style={styles.modelSub}>
                            {loading
                              ? 'Loading…'
                              : loaded
                                ? 'Loaded in RAM'
                                : 'Unloaded'}
                          </Text>
                        </View>
                        <Pressable
                          disabled={loading}
                          style={[
                            styles.assignBtn,
                            loaded && styles.slotActionDanger,
                          ]}
                          onPress={() =>
                            loaded
                              ? modelSwitcherStore.unloadModelCard(m)
                              : modelSwitcherStore.loadModelCard(m)
                          }>
                          <Text style={styles.assignTextActive}>
                            {loading ? '…' : loaded ? 'Unload' : 'Load'}
                          </Text>
                        </Pressable>
                      </View>
                    );
                  })
                )}
              </>
            ) : strategy === 'force-1.7b' ? (
              <>
                <Text style={styles.sectionLabel}>SMART MODELS (&gt;1B)</Text>
                {smartCandidates.length === 0 ? (
                  <Text style={styles.empty}>
                    No &gt;1B model downloaded yet. Download LFM3-1.7B from the
                    Models tab.
                  </Text>
                ) : (
                  smartCandidates.map(m => {
                    const loaded = modelSwitcherStore.isModelLoaded(m.id);
                    const loading = modelSwitcherStore.isModelLoading(m.id);
                    const selected = main?.id === m.id;
                    return (
                      <View
                        key={m.id}
                        style={[
                          styles.modelRow,
                          selected && styles.modelRowSelected,
                        ]}>
                        <View style={styles.modelMeta}>
                          <Text numberOfLines={1} style={styles.modelName}>
                            {m.name}
                          </Text>
                          <Text style={styles.modelSub}>
                            {loading
                              ? 'Loading…'
                              : loaded
                                ? 'Loaded in RAM'
                                : 'Unloaded'}
                          </Text>
                        </View>
                        <Pressable
                          disabled={loading}
                          style={[
                            styles.assignBtn,
                            loaded && styles.slotActionDanger,
                          ]}
                          onPress={() =>
                            loaded
                              ? modelSwitcherStore.unloadModelCard(m)
                              : modelSwitcherStore.loadModelCard(m)
                          }>
                          <Text style={styles.assignTextActive}>
                            {loading ? '…' : loaded ? 'Unload' : 'Load'}
                          </Text>
                        </Pressable>
                      </View>
                    );
                  })
                )}
              </>
            ) : (
              <>
                <Text style={styles.sectionLabel}>
                  FAST SLOT (≤1B)
                </Text>
                {fastCandidates.length === 0 ? (
                  <Text style={styles.empty}>No ≤1B model downloaded.</Text>
                ) : (
                  fastCandidates.map(m => {
                    const selected = tiny?.id === m.id;
                    const loaded = modelSwitcherStore.isModelLoaded(m.id);
                    const loading = modelSwitcherStore.isModelLoading(m.id);
                    return (
                      <View
                        key={m.id}
                        style={[
                          styles.modelRow,
                          selected && styles.modelRowSelected,
                        ]}>
                        <View style={styles.modelMeta}>
                          <Text numberOfLines={1} style={styles.modelName}>
                            {m.name}
                          </Text>
                          <Text style={styles.modelSub}>
                            {loading
                              ? 'Loading…'
                              : loaded
                                ? '● Loaded in RAM'
                                : selected
                                  ? 'Assigned'
                                  : 'Available'}
                          </Text>
                        </View>
                        <Pressable
                          disabled={loading}
                          style={[
                            styles.assignBtn,
                            selected && styles.assignBtnActive,
                          ]}
                          onPress={() =>
                            modelSwitcherStore.setTinyModelId(
                              m.id,
                              strategy === 'dual-resident',
                            )
                          }>
                          <Text
                            style={[
                              styles.assignText,
                              selected && styles.assignTextActive,
                            ]}>
                            {loading
                              ? '…'
                              : selected && loaded
                                ? 'Active'
                                : selected
                                  ? 'Selected'
                                  : 'Use Fast'}
                          </Text>
                        </Pressable>
                      </View>
                    );
                  })
                )}

                <Text style={styles.sectionLabel}>
                  SMART SLOT (&gt;1B)
                </Text>
                {smartCandidates.length === 0 ? (
                  <Text style={styles.empty}>No &gt;1B model downloaded.</Text>
                ) : (
                  smartCandidates.map(m => {
                    const selected = main?.id === m.id;
                    const loaded = modelSwitcherStore.isModelLoaded(m.id);
                    const loading = modelSwitcherStore.isModelLoading(m.id);
                    return (
                      <View
                        key={m.id}
                        style={[
                          styles.modelRow,
                          selected && styles.modelRowSelected,
                        ]}>
                        <View style={styles.modelMeta}>
                          <Text numberOfLines={1} style={styles.modelName}>
                            {m.name}
                          </Text>
                          <Text style={styles.modelSub}>
                            {loading
                              ? 'Loading…'
                              : loaded
                                ? '● Loaded in RAM'
                                : selected
                                  ? 'Assigned'
                                  : 'Available'}
                          </Text>
                        </View>
                        <Pressable
                          disabled={loading}
                          style={[
                            styles.assignBtn,
                            selected && styles.assignBtnActive,
                          ]}
                          onPress={() =>
                            modelSwitcherStore.setMainModelId(
                              m.id,
                              strategy === 'dual-resident',
                            )
                          }>
                          <Text
                            style={[
                              styles.assignText,
                              selected && styles.assignTextActive,
                            ]}>
                            {loading
                              ? '…'
                              : selected && loaded
                                ? 'Active'
                                : selected
                                  ? 'Selected'
                                  : 'Use Smart'}
                          </Text>
                        </Pressable>
                      </View>
                    );
                  })
                )}
              </>
            )}
          </View>
        ) : null}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  wrap: {gap: 10},
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.bg,
    borderRadius: 10,
    padding: 3,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 7,
    alignItems: 'center',
    borderRadius: 8,
  },
  segBtnActive: {backgroundColor: colors.accent},
  segText: {color: colors.textMuted, fontSize: 12, fontWeight: '600'},
  segTextActive: {color: '#FFFFFF'},
  slotsRow: {flexDirection: 'row', gap: 10},
  slotCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 3,
  },
  slotCardLoaded: {
    borderColor: colors.success,
  },
  swapCard: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 4,
  },
  swapMeta: {
    color: colors.textMuted,
    fontSize: 11,
    fontFamily: monoFont,
  },
  slotHeader: {flexDirection: 'row', alignItems: 'center', gap: 6},
  dot: {width: 7, height: 7, borderRadius: 4},
  slotLabel: {
    color: colors.textMuted,
    fontSize: 9.5,
    fontWeight: '700',
    fontFamily: monoFont,
  },
  slotName: {color: colors.text, fontSize: 13, fontWeight: '700'},
  slotState: {color: colors.textMuted, fontSize: 11},
  slotAction: {
    marginTop: 6,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.accent,
  },
  slotActionDanger: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
  },
  slotActionDisabled: {
    opacity: 0.6,
  },
  slotActionText: {color: colors.text, fontSize: 11, fontWeight: '700'},
  loadBothBtn: {
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
  },
  loadBothText: {color: '#FFFFFF', fontSize: 12, fontWeight: '700'},
  togglesGroup: {gap: 8},
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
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
  listWrap: {gap: 6},
  sectionLabel: {
    color: colors.textMuted,
    fontSize: 10.5,
    fontWeight: '700',
    marginTop: 6,
    fontFamily: monoFont,
  },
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
  modelRowSelected: {
    borderColor: colors.accent,
  },
  modelMeta: {flex: 1},
  modelName: {color: colors.text, fontSize: 13, fontWeight: '600'},
  modelSub: {color: colors.textMuted, fontSize: 11, marginTop: 1},
  assignBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 7,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  assignBtnActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  assignText: {color: colors.textMuted, fontSize: 11, fontWeight: '700'},
  assignTextActive: {color: '#FFFFFF', fontSize: 11, fontWeight: '700'},
});
