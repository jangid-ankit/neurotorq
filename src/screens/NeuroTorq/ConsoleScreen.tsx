import React, {useCallback, useMemo} from 'react';
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import {observer} from 'mobx-react';
import {
  DrawerActions,
  useFocusEffect,
  useNavigation,
} from '@react-navigation/native';
import {IconButton} from 'react-native-paper';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useTheme} from '../../hooks';
import {lockLandscape, unlockAndPortrait} from '../../native/orientation';
import {telemetryStore} from '../../telemetry/TelemetryStore';

export const RPM_BAR_COUNT = 24;
export const RPM_MAX = 6500;
export const RPM_REDLINE = 6000;

export function getOilStatus(oilTempC: number | null): string {
  if (oilTempC === null) {
    return 'Oil';
  }
  if (oilTempC < 60) {
    return 'Oil, cold';
  }
  if (oilTempC > 115) {
    return 'Oil, hot';
  }
  return 'Oil, ok';
}

export function getRpmBarCount(rpm: number | null): number {
  if (rpm === null || rpm <= 0) {
    return 0;
  }
  return Math.min(RPM_BAR_COUNT, Math.ceil((rpm / RPM_MAX) * RPM_BAR_COUNT));
}

function getClusterPalette(isDark: boolean) {
  if (isDark) {
    return {
      background: '#000000',
      surface: '#0B0D10',
      text: '#FFFFFF',
      mutedText: '#9AA3AF',
      divider: '#262B33',
      buttonBorder: '#2E343D',
      activeBg: '#1D2430',
      primaryBg: '#FFFFFF',
      primaryText: '#000000',
      recordingBg: '#DC2626',
      recordingText: '#FFFFFF',
      rpmBlueLit: '#29B6F6',
      rpmBlueUnlit: '#1E242E',
      rpmAmberLit: '#F5B700',
      rpmAmberUnlit: '#423514',
      rpmRedLit: '#EF4444',
      rpmRedUnlit: '#471C1C',
      redlineText: '#EF6B6B',
      economyGreen: '#2CE07F',
      oilHot: '#EF4444',
    };
  }
  return {
    background: '#FFFFFF',
    surface: '#F6F8FA',
    text: '#0E141B',
    mutedText: '#57606A',
    divider: '#D8DEE4',
    buttonBorder: '#CBD2D9',
    activeBg: '#E6EEF6',
    primaryBg: '#0E141B',
    primaryText: '#FFFFFF',
    recordingBg: '#C62828',
    recordingText: '#FFFFFF',
    rpmBlueLit: '#0066B8',
    rpmBlueUnlit: '#DDE2E8',
    rpmAmberLit: '#D98A00',
    rpmAmberUnlit: '#FCE09B',
    rpmRedLit: '#C62828',
    rpmRedUnlit: '#F2B8B5',
    redlineText: '#B71C1C',
    economyGreen: '#007F45',
    oilHot: '#C62828',
  };
}

export const ConsoleScreen: React.FC = observer(() => {
  const theme = useTheme();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const {height} = useWindowDimensions();

  const palette = useMemo(() => getClusterPalette(theme.dark), [theme.dark]);

  useFocusEffect(
    useCallback(() => {
      lockLandscape();
      telemetryStore.setRideScreenVisible(true, 'console');
      return () => {
        telemetryStore.setRideScreenVisible(false, 'console');
        unlockAndPortrait();
      };
    }, []),
  );

  // Subscribe to throttled telemetry ticks while visible
  void telemetryStore.uiTick;

  const latest = telemetryStore.ringBuffer.getLatest();
  const trip = telemetryStore.tripDisplay;
  const connected = Boolean(telemetryStore.connectedDeviceId);
  const isMock = telemetryStore.isMockMode;
  const isRecording = telemetryStore.isRecording;
  const keepAwake = telemetryStore.keepScreenAwake;

  const rpm = latest?.rpm ?? null;
  const speed = latest?.speedKmh ?? null;
  const kmpl = latest?.kmpl ?? null;
  const fuelLh = latest?.fuelRateLh ?? null;
  const oilTempC = latest?.oilTempC ?? null;
  const iatC = latest?.iatC ?? null;
  const throttlePct = latest?.throttlePct ?? null;

  const litBars = getRpmBarCount(rpm);
  const speedFontSize = Math.min(148, Math.max(82, Math.round(height * 0.34)));
  const economyFontSize = Math.min(54, Math.max(36, Math.round(height * 0.13)));

  const linkLabel = connected
    ? `${telemetryStore.sweepHz.toFixed(1)} Hz, ${telemetryStore.avgLatencyMs ?? '--'} ms`
    : telemetryStore.bleState !== 'on'
      ? `BT ${telemetryStore.bleState}`
      : 'Disconnected';

  const handleToggleMock = useCallback(async () => {
    if (telemetryStore.isMockMode) {
      await telemetryStore.stopMockSession();
    } else {
      await telemetryStore.startMockSession();
    }
  }, []);

  const handleToggleLog = useCallback(async () => {
    if (telemetryStore.isRecording) {
      await telemetryStore.stopRideRecording();
    } else if (telemetryStore.connectedDeviceId) {
      await telemetryStore.startRideRecording();
    }
  }, []);

  const barElements = useMemo(() => {
    return Array.from({length: RPM_BAR_COUNT}, (_, index) => {
      const isLit = index < litBars;
      const isRedZone = index >= 20;
      const isAmberZone = index >= 16 && index < 20;
      const barHeight = Math.round(10 + (index / (RPM_BAR_COUNT - 1)) * 26);

      const color = isRedZone
        ? isLit
          ? palette.rpmRedLit
          : palette.rpmRedUnlit
        : isAmberZone
          ? isLit
            ? palette.rpmAmberLit
            : palette.rpmAmberUnlit
          : isLit
            ? palette.rpmBlueLit
            : palette.rpmBlueUnlit;

      return (
        <View
          key={index}
          style={[
            styles.rpmBarSegment,
            {height: barHeight, backgroundColor: color},
          ]}
        />
      );
    });
  }, [litBars, palette]);

  const oilStatus = getOilStatus(oilTempC);
  const isOilHot = oilTempC !== null && oilTempC > 115;

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: palette.background,
          paddingTop: Math.max(insets.top, 10),
          paddingBottom: Math.max(insets.bottom, 10),
          paddingLeft: Math.max(insets.left, 18),
          paddingRight: Math.max(insets.right, 18),
        },
      ]}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <View style={styles.topLeft}>
          <IconButton
            icon="menu"
            size={20}
            iconColor={palette.text}
            containerColor="transparent"
            style={[styles.squareBtn, {borderColor: palette.buttonBorder}]}
            accessibilityLabel="Open navigation drawer"
            testID="console-menu-button"
            onPress={() => navigation.dispatch(DrawerActions.openDrawer())}
          />
          <Text style={[styles.title, {color: palette.text}]}>Console</Text>
        </View>

        <View style={styles.topRight}>
          <Text
            style={[styles.linkStats, {color: palette.mutedText}]}
            testID="console-link-stats">
            {linkLabel}
          </Text>
          <TouchableOpacity
            activeOpacity={0.75}
            testID="console-mock-button"
            onPress={handleToggleMock}
            style={[
              styles.headerBtn,
              {
                borderColor: isMock
                  ? palette.recordingBg
                  : palette.buttonBorder,
                backgroundColor: isMock ? palette.activeBg : 'transparent',
              },
            ]}>
            <Text style={[styles.headerBtnText, {color: palette.text}]}>
              {isMock ? 'Stop mock' : 'Mock ride'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.75}
            testID="console-awake-button"
            onPress={() => telemetryStore.setKeepAwake(!keepAwake)}
            style={[
              styles.headerBtn,
              {
                borderColor: keepAwake
                  ? palette.rpmBlueLit
                  : palette.buttonBorder,
                backgroundColor: keepAwake ? palette.activeBg : 'transparent',
              },
            ]}>
            <Text style={[styles.headerBtnText, {color: palette.text}]}>
              Awake
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.8}
            disabled={!connected && !isRecording}
            testID="console-log-button"
            onPress={handleToggleLog}
            style={[
              styles.primaryBtn,
              {
                backgroundColor: isRecording
                  ? palette.recordingBg
                  : palette.primaryBg,
                opacity: !connected && !isRecording ? 0.4 : 1,
              },
            ]}>
            <Text
              style={[
                styles.primaryBtnText,
                {
                  color: isRecording
                    ? palette.recordingText
                    : palette.primaryText,
                },
              ]}>
              {isRecording ? 'Stop log' : 'Start log'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* RPM Shift-Light Band */}
      <View style={styles.rpmSection}>
        <View style={styles.rpmHeader}>
          <Text
            style={[styles.rpmValue, {color: palette.text}]}
            testID="console-rpm-value">
            {rpm !== null ? Math.round(rpm).toLocaleString() : '—'}
          </Text>
          <Text style={[styles.rpmUnit, {color: palette.mutedText}]}>rpm</Text>
        </View>

        <View style={styles.rpmBarRow} testID="console-rpm-bar">
          {barElements}
        </View>
        <Text style={[styles.redlineLabel, {color: palette.redlineText}]}>
          Redline 6k
        </Text>
      </View>

      {/* Hero Split */}
      <View style={styles.heroRow}>
        <View style={styles.speedColumn}>
          <Text
            adjustsFontSizeToFit
            numberOfLines={1}
            testID="console-speed-value"
            style={[
              styles.speedValue,
              {
                color: palette.text,
                fontSize: speedFontSize,
                lineHeight: Math.round(speedFontSize * 1.02),
              },
            ]}>
            {speed !== null ? Math.round(speed) : '--'}
          </Text>
          <Text style={[styles.speedUnit, {color: palette.mutedText}]}>
            km/h
          </Text>
        </View>

        <View
          style={[styles.verticalDivider, {backgroundColor: palette.divider}]}
        />

        <View style={styles.rightColumn}>
          <View style={styles.economyBlock}>
            <Text style={[styles.metricLabel, {color: palette.mutedText}]}>
              Fuel economy,{' '}
              {fuelLh !== null ? `${fuelLh.toFixed(2)} L/h` : '-- L/h'}
            </Text>
            <View style={styles.inlineValueRow}>
              <Text
                testID="console-economy-value"
                style={[
                  styles.economyValue,
                  {
                    fontSize: economyFontSize,
                    lineHeight: Math.round(economyFontSize * 1.08),
                    color:
                      kmpl !== null ? palette.economyGreen : palette.mutedText,
                  },
                ]}>
                {kmpl !== null ? kmpl.toFixed(1) : '--'}
              </Text>
              <Text style={[styles.metricUnit, {color: palette.mutedText}]}>
                km/L
              </Text>
            </View>
          </View>

          <View
            style={[
              styles.horizontalDivider,
              {backgroundColor: palette.divider},
            ]}
          />

          <View style={styles.secondaryGrid}>
            <View style={styles.secondaryItem}>
              <Text
                style={[
                  styles.metricLabel,
                  {color: isOilHot ? palette.oilHot : palette.mutedText},
                ]}>
                {oilStatus}
              </Text>
              <View style={styles.inlineValueRow}>
                <Text
                  style={[
                    styles.secondaryValue,
                    {color: isOilHot ? palette.oilHot : palette.text},
                  ]}>
                  {oilTempC !== null ? Math.round(oilTempC) : '--'}
                </Text>
                <Text style={[styles.smallUnit, {color: palette.mutedText}]}>
                  °C
                </Text>
              </View>
            </View>

            <View style={styles.secondaryItem}>
              <Text style={[styles.metricLabel, {color: palette.mutedText}]}>
                Intake
              </Text>
              <View style={styles.inlineValueRow}>
                <Text style={[styles.secondaryValue, {color: palette.text}]}>
                  {iatC !== null ? Math.round(iatC) : '--'}
                </Text>
                <Text style={[styles.smallUnit, {color: palette.mutedText}]}>
                  °C
                </Text>
              </View>
            </View>

            <View style={styles.secondaryItem}>
              <Text style={[styles.metricLabel, {color: palette.mutedText}]}>
                Throttle
              </Text>
              <View style={styles.inlineValueRow}>
                <Text style={[styles.secondaryValue, {color: palette.text}]}>
                  {throttlePct !== null ? Math.round(throttlePct) : '--'}
                </Text>
                <Text style={[styles.smallUnit, {color: palette.mutedText}]}>
                  %
                </Text>
              </View>
            </View>
          </View>
        </View>
      </View>

      {/* Bottom Trip Strip */}
      <View style={[styles.tripBar, {borderTopColor: palette.divider}]}>
        <View style={styles.tripStatsRow}>
          <TripStat
            label="Trip"
            value={trip.distanceKm.toFixed(1)}
            unit="km"
            textColor={palette.text}
            mutedColor={palette.mutedText}
          />
          <TripStat
            label="Avg economy"
            value={trip.avgKmpl !== null ? trip.avgKmpl.toFixed(1) : '--'}
            unit="km/L"
            textColor={palette.text}
            mutedColor={palette.mutedText}
          />
          <TripStat
            label="Avg speed"
            value={trip.avgSpeedKmh !== null ? String(trip.avgSpeedKmh) : '--'}
            unit="km/h"
            textColor={palette.text}
            mutedColor={palette.mutedText}
          />
          <TripStat
            label="Avg rpm"
            value={trip.avgRpm !== null ? trip.avgRpm.toLocaleString() : '--'}
            textColor={palette.text}
            mutedColor={palette.mutedText}
          />
          <TripStat
            label="Fuel used"
            value={trip.fuelUsedL.toFixed(2)}
            unit="L"
            textColor={palette.text}
            mutedColor={palette.mutedText}
          />
        </View>

        <IconButton
          icon="refresh"
          size={18}
          iconColor={palette.text}
          containerColor="transparent"
          style={[styles.squareBtn, {borderColor: palette.buttonBorder}]}
          accessibilityLabel="Reset trip counters"
          testID="console-reset-trip-button"
          onPress={() => telemetryStore.resetTripStats()}
        />
      </View>
    </View>
  );
});

const TripStat: React.FC<{
  label: string;
  value: string;
  unit?: string;
  textColor: string;
  mutedColor: string;
}> = ({label, value, unit, textColor, mutedColor}) => (
  <View style={styles.tripStat}>
    <Text style={[styles.tripLabel, {color: mutedColor}]}>{label}</Text>
    <Text style={[styles.tripValue, {color: textColor}]}>{value}</Text>
    {unit ? (
      <Text style={[styles.tripUnit, {color: mutedColor}]}>{unit}</Text>
    ) : null}
  </View>
);

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'space-between',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  topLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  squareBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    margin: 0,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
  },
  linkStats: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    marginRight: 4,
  },
  headerBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  primaryBtn: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  rpmSection: {
    marginTop: 4,
  },
  rpmHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
    marginBottom: 4,
  },
  rpmValue: {
    fontSize: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  rpmUnit: {
    fontSize: 12,
    fontWeight: '600',
  },
  rpmBarRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
    height: 36,
  },
  rpmBarSegment: {
    flex: 1,
    borderRadius: 1,
  },
  redlineLabel: {
    alignSelf: 'flex-end',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 3,
  },
  heroRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingVertical: 8,
  },
  speedColumn: {
    flex: 1.15,
    alignItems: 'center',
    justifyContent: 'center',
    paddingRight: 16,
  },
  speedValue: {
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    letterSpacing: -3,
  },
  speedUnit: {
    fontSize: 16,
    fontWeight: '600',
    marginTop: 2,
  },
  verticalDivider: {
    width: StyleSheet.hairlineWidth,
    marginVertical: 12,
  },
  rightColumn: {
    flex: 0.9,
    justifyContent: 'center',
    paddingLeft: 24,
    gap: 14,
  },
  economyBlock: {
    gap: 2,
  },
  horizontalDivider: {
    height: StyleSheet.hairlineWidth,
  },
  inlineValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  metricLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  economyValue: {
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    letterSpacing: -1,
  },
  metricUnit: {
    fontSize: 13,
    fontWeight: '600',
  },
  secondaryGrid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  secondaryItem: {
    flex: 1,
    gap: 2,
  },
  secondaryValue: {
    fontSize: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  smallUnit: {
    fontSize: 12,
    fontWeight: '600',
  },
  tripBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 12,
  },
  tripStatsRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 12,
  },
  tripStat: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  tripLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  tripValue: {
    fontSize: 20,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  tripUnit: {
    fontSize: 11,
    fontWeight: '600',
  },
});
