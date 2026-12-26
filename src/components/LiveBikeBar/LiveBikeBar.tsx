import React, {useEffect, useRef, useState} from 'react';
import {AppState, Pressable, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';
import {ActivityIndicator, Button, Chip, Icon, Text} from 'react-native-paper';

import {Surface} from '../ui';
import {useTheme} from '../../hooks';
import {hondaBTU, type HondaState} from '../../native/hondaBTU';
import {modelStore, voiceModeStore} from '../../store';
import {telemetryStore} from '../../telemetry/TelemetryStore';
import {ROUTES} from '../../utils/navigationConstants';
import {useVoiceModeControls} from '../VoiceModeView/controls';

type LinkTone = 'off' | 'pending' | 'ready' | 'error';

function getHondaTone(
  info: HondaState | undefined,
  phoneBtOff: boolean,
): LinkTone {
  if (phoneBtOff || !hondaBTU.supported || !info || !info.enabled) {
    return 'off';
  }
  const raw = (info.state || '').toLowerCase();
  if (
    !raw ||
    raw === 'off' ||
    raw.includes('disconnect') ||
    raw.includes('unavailable') ||
    raw.includes('bluetooth off') ||
    raw.includes('powered off') ||
    raw.includes('resetting')
  ) {
    return 'off';
  }
  if (raw.includes('ready')) {
    return 'ready';
  }
  if (raw.includes('error') || raw.includes('fail')) {
    return 'error';
  }
  return 'pending';
}

function getObdTone(phoneBtOff: boolean): LinkTone {
  if (phoneBtOff) {
    return 'off';
  }
  if (telemetryStore.errorMessage && !telemetryStore.connectedDeviceId) {
    return 'error';
  }
  if (telemetryStore.connectingDeviceId) {
    return 'pending';
  }
  if (!telemetryStore.connectedDeviceId) {
    return 'off';
  }
  const latest = telemetryStore.ringBuffer.getLatest();
  if (latest?.rpm !== null && latest?.rpm !== undefined) {
    return 'ready';
  }
  return 'pending';
}

/**
 * Consolidated daily riding bar rendered directly below ChatHeader:
 * - Left pill: <bikeDisplayName> + embedded BT & OBD2 icon/dot capsule
 * - Right pill: Ride Voice / Stop Voice button
 * Cold-start safe: never auto-connects BLE or arms the mic on mount.
 */
export const LiveBikeBar: React.FC = observer(() => {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const {end} = useVoiceModeControls();
  const [hondaInfo, setHondaInfo] = useState<HondaState>();
  const [hint, setHint] = useState<string | null>(null);
  const [busyDisconnect, setBusyDisconnect] = useState(false);
  const autoModePendingRef = useRef(false);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (!hondaBTU.supported) {
      return;
    }
    return hondaBTU.observe(setHondaInfo);
  }, []);

  useEffect(() => {
    if (
      autoModePendingRef.current &&
      hondaInfo?.canRequestMode &&
      AppState.currentState === 'active'
    ) {
      autoModePendingRef.current = false;
      hondaBTU.requestPhoneMode();
    }
  }, [hondaInfo?.canRequestMode]);

  const bikeName = voiceModeStore.bikeDisplayName || 'CB350RS';
  const obdConnected = Boolean(telemetryStore.connectedDeviceId);
  const obdConnecting = Boolean(telemetryStore.connectingDeviceId);
  const hondaEnabled = Boolean(hondaInfo?.enabled);
  const anyConnected = obdConnected || hondaEnabled;
  const isCancellingState = obdConnecting || busyDisconnect;
  const voiceActive = voiceModeStore.isOpen || voiceModeStore.ride !== 'off';
  const hasModel = Boolean(modelStore.context && modelStore.activeModel);

  const phoneBtOff =
    telemetryStore.bleState === 'off' ||
    telemetryStore.bleState === 'unauthorized' ||
    telemetryStore.bleState === 'unsupported';
  const btTone = getHondaTone(hondaInfo, phoneBtOff);
  const obdTone = getObdTone(phoneBtOff);
  const bothReady = btTone === 'ready' && obdTone === 'ready';

  const isDark = theme.dark;
  const readyColor = isDark ? '#34D399' : '#10B981';
  const pendingColor = isDark ? '#FBBF24' : '#F59E0B';
  const errorColor = theme.colors.error;
  const offColor = isDark
    ? 'rgba(255, 255, 255, 0.38)'
    : 'rgba(255, 255, 255, 0.45)';

  const toneColor = (tone: LinkTone) => {
    switch (tone) {
      case 'ready':
        return readyColor;
      case 'pending':
        return pendingColor;
      case 'error':
        return errorColor;
      default:
        return offColor;
    }
  };

  const pillBg = isDark ? '#1E2124' : '#1F2124';
  const pillText = '#FFFFFF';
  const capsuleBg = isDark ? 'rgba(0, 0, 0, 0.38)' : 'rgba(255, 255, 255, 0.1)';
  const capsuleDivider = isDark
    ? 'rgba(255, 255, 255, 0.16)'
    : 'rgba(255, 255, 255, 0.22)';
  const pillBorder = bothReady
    ? isDark
      ? 'rgba(52, 211, 153, 0.65)'
      : 'rgba(16, 185, 129, 0.8)'
    : isDark
      ? 'rgba(255, 255, 255, 0.12)'
      : 'transparent';

  const handleToggleConnect = async () => {
    setHint(null);
    if (obdConnecting) {
      cancelledRef.current = true;
      autoModePendingRef.current = false;
      setBusyDisconnect(true);
      try {
        if (hondaBTU.supported && hondaEnabled) {
          hondaBTU.setEnabled(false);
        }
        await telemetryStore.cancelConnect();
      } finally {
        setBusyDisconnect(false);
      }
      return;
    }

    if (anyConnected) {
      autoModePendingRef.current = false;
      setBusyDisconnect(true);
      try {
        if (hondaBTU.supported && hondaEnabled) {
          hondaBTU.setEnabled(false);
        }
        if (obdConnected) {
          await telemetryStore.disconnect();
        }
      } finally {
        setBusyDisconnect(false);
      }
      return;
    }

    cancelledRef.current = false;
    autoModePendingRef.current = voiceModeStore.autoRequestPhoneMode;
    if (hondaBTU.supported) {
      hondaBTU.setEnabled(true);
    }
    if (telemetryStore.lastAdapter) {
      const ok = await telemetryStore.reconnectLastAdapter();
      if (!ok && !cancelledRef.current) {
        setHint('OBD2 adapter unreachable. Check ignition or Setup.');
      }
    } else {
      setHint('No default OBD2 adapter saved. Configure in Setup.');
    }
  };

  const handleToggleVoice = () => {
    setHint(null);
    if (voiceActive) {
      end();
      return;
    }
    if (!hasModel) {
      setHint('Load a local model in Models before starting Ride Voice.');
      return;
    }
    if (!hondaBTU.supported || !hondaBTU.rideSupported) {
      setHint('Ride Voice requires the iOS Honda BTU build.');
      return;
    }
    const ok = hondaBTU.testVoice(true);
    if (!ok) {
      setHint('Clear the Chat composer and ensure Honda ENT is ready.');
    }
  };

  return (
    <Surface
      elevation={0}
      style={[
        styles.surface,
        {
          backgroundColor: theme.colors.surface,
          borderBottomColor: theme.colors.outlineVariant,
        },
      ]}>
      <View style={styles.actionsRow}>
        <Pressable
          onPress={handleToggleConnect}
          onLongPress={() => navigation.navigate(ROUTES.BLUETOOTH_CONFIG)}
          disabled={busyDisconnect}
          accessibilityRole="button"
          accessibilityLabel={
            obdConnecting
              ? `Cancel connecting ${bikeName}`
              : anyConnected
                ? `Disconnect ${bikeName}`
                : `Connect ${bikeName}`
          }
          testID="ride-connect-button"
          style={({pressed}) => [
            styles.bikePill,
            {
              backgroundColor: pillBg,
              borderColor: pillBorder,
              opacity: pressed || busyDisconnect ? 0.85 : 1,
            },
          ]}>
          <Text
            numberOfLines={1}
            variant="labelLarge"
            style={[styles.bikeName, {color: pillText}]}>
            {bikeName}
          </Text>

          <View style={[styles.statusCapsule, {backgroundColor: capsuleBg}]}>
            {isCancellingState ? (
              <ActivityIndicator size={12} color={pillText} />
            ) : (
              <>
                <View style={styles.indicatorPair}>
                  <Icon
                    source={btTone === 'off' ? 'bluetooth-off' : 'bluetooth'}
                    size={15}
                    color={toneColor(btTone)}
                  />
                  <View
                    style={[
                      styles.statusDot,
                      {backgroundColor: toneColor(btTone)},
                    ]}
                  />
                </View>

                <View
                  style={[
                    styles.capsuleDivider,
                    {backgroundColor: capsuleDivider},
                  ]}
                />

                <View style={styles.indicatorPair}>
                  <Icon
                    source={
                      obdTone === 'off'
                        ? 'engine-off-outline'
                        : 'engine-outline'
                    }
                    size={15}
                    color={toneColor(obdTone)}
                  />
                  <View
                    style={[
                      styles.statusDot,
                      {backgroundColor: toneColor(obdTone)},
                    ]}
                  />
                </View>
              </>
            )}
          </View>
        </Pressable>

        <Button
          mode={voiceActive ? 'contained' : 'contained-tonal'}
          buttonColor={
            voiceActive ? theme.colors.error : theme.colors.surfaceVariant
          }
          textColor={
            voiceActive ? theme.colors.onError : theme.colors.onSurface
          }
          icon={voiceActive ? 'microphone-off' : 'microphone'}
          onPress={handleToggleVoice}
          style={styles.voicePill}
          contentStyle={styles.voiceContent}
          labelStyle={styles.voiceLabel}
          testID="ride-voice-button">
          {voiceActive ? 'Stop Voice' : 'Ride Voice'}
        </Button>
      </View>

      {hondaInfo?.canRequestMode || hint ? (
        <View style={styles.extraRow}>
          {hondaInfo?.canRequestMode ? (
            <Chip
              compact
              icon="phone-bluetooth"
              onPress={() => {
                setHint(null);
                hondaBTU.requestPhoneMode();
              }}
              style={[
                styles.phoneModeChip,
                {backgroundColor: theme.colors.tertiaryContainer},
              ]}
              textStyle={[
                styles.phoneModeText,
                {color: theme.colors.onTertiaryContainer},
              ]}
              testID="ride-phone-mode-chip">
              Phone mode
            </Chip>
          ) : null}
          {hint ? (
            <Text
              variant="bodySmall"
              style={[styles.hint, {color: theme.colors.onSurfaceVariant}]}>
              {hint}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Surface>
  );
});

const styles = StyleSheet.create({
  surface: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bikePill: {
    flex: 1.3,
    minHeight: 46,
    borderRadius: 16,
    borderWidth: 1.25,
    paddingLeft: 14,
    paddingRight: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  bikeName: {
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  statusCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
  },
  indicatorPair: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  capsuleDivider: {
    width: 1,
    height: 14,
  },
  voicePill: {
    flex: 1,
    borderRadius: 16,
  },
  voiceContent: {
    minHeight: 46,
  },
  voiceLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  extraRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  phoneModeChip: {
    borderRadius: 8,
  },
  phoneModeText: {
    fontSize: 11,
    marginVertical: 2,
  },
  hint: {
    flex: 1,
  },
});
