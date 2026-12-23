import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';

import {modelSwitcherStore} from '../../store/ModelSwitcherStore';
import {telemetryStore} from '../../telemetry/TelemetryStore';
import {ROUTES} from '../../utils/navigationConstants';
import {colors, monoFont} from '../../screens/NeuroTorq/theme';

/**
 * Compact live telemetry & router strip rendered cleanly BELOW ChatHeader
 * (never behind the Dynamic Island).
 * - Tap telemetry readout -> Live Ride dashboard
 * - Tap model/fuel pills -> Power & Router Lab
 */
export const LiveBikeBar: React.FC = observer(() => {
  const navigation = useNavigation<any>();
  const connected = Boolean(telemetryStore.connectedDeviceId);
  const latest = telemetryStore.ringBuffer.getLatest();
  const snap = telemetryStore.liveSnapshot;
  const routeBadge =
    modelSwitcherStore.lastTier === 'deterministic'
      ? 'FAST'
      : modelSwitcherStore.lastTier === '350m'
        ? '350M'
        : modelSwitcherStore.lastTier === '1.7b'
          ? '1.7B'
          : modelSwitcherStore.strategy === 'dual-resident'
            ? 'DUAL'
            : 'SWAP';

  const openRide = () => {
    navigation.navigate(ROUTES.RIDE);
  };
  const openPowerLab = () => {
    navigation.navigate(ROUTES.POWER_LAB);
  };

  return (
    <View style={styles.bar}>
      <Pressable
        style={styles.left}
        onPress={openRide}
        accessibilityRole="button"
        accessibilityLabel="Open Live Ride dashboard">
        <View
          style={[
            styles.dot,
            {backgroundColor: connected ? colors.success : colors.textMuted},
          ]}
        />
        <Text numberOfLines={1} style={styles.metric}>
          {connected && latest?.rpm !== null && latest?.rpm !== undefined
            ? `${Math.round(latest.rpm)} rpm`
            : 'BLE off'}
        </Text>
        <Text style={styles.sep}>·</Text>
        <Text numberOfLines={1} style={styles.metric}>
          {connected &&
          latest?.speedKmh !== null &&
          latest?.speedKmh !== undefined
            ? `${Math.round(latest.speedKmh)} km/h`
            : '-- km/h'}
        </Text>
        {latest?.oilTempC !== null && latest?.oilTempC !== undefined ? (
          <>
            <Text style={styles.sep}>·</Text>
            <Text style={styles.metric}>{latest.oilTempC}°C</Text>
          </>
        ) : null}
        {snap.estRangeKm !== null ? (
          <>
            <Text style={styles.sep}>·</Text>
            <Text style={styles.metric}>{snap.estRangeKm}km</Text>
          </>
        ) : null}
      </Pressable>

      <Pressable
        style={styles.right}
        onPress={openPowerLab}
        accessibilityRole="button"
        accessibilityLabel="Open Power and Router Lab">
        {snap.milOn ? (
          <View style={[styles.badge, styles.milBadge]}>
            <Text style={styles.badgeText}>MIL</Text>
          </View>
        ) : null}
        <View style={styles.badge}>
          <Text style={styles.badgeText}>
            {telemetryStore.fuelModelMode === 'ols' ? 'OLS' : 'SD'}
          </Text>
        </View>
        <View style={[styles.badge, styles.routeBadge]}>
          <Text style={styles.badgeText}>{routeBadge}</Text>
        </View>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    paddingVertical: 2,
    paddingRight: 8,
  },
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginRight: 6,
  },
  metric: {
    color: colors.text,
    fontSize: 11,
    fontFamily: monoFont,
  },
  sep: {
    color: colors.textMuted,
    marginHorizontal: 4,
    fontSize: 11,
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  routeBadge: {
    borderColor: colors.accent,
  },
  milBadge: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
  },
  badgeText: {
    color: colors.text,
    fontSize: 9,
    fontWeight: '700',
    fontFamily: monoFont,
  },
});
