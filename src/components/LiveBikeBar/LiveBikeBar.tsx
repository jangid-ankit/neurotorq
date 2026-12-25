import React, {useEffect, useRef, useState} from 'react';
import {AppState, StyleSheet, View} from 'react-native';
import {observer} from 'mobx-react';
import {useNavigation} from '@react-navigation/native';
import {Button, Chip, Text} from 'react-native-paper';

import {Surface} from '../ui';

import {useTheme} from '../../hooks';
import {hondaBTU, type HondaState} from '../../native/hondaBTU';
import {modelStore, voiceModeStore} from '../../store';
import {telemetryStore} from '../../telemetry/TelemetryStore';
import {ROUTES} from '../../utils/navigationConstants';
import {useVoiceModeControls} from '../VoiceModeView/controls';

function getHondaStatusLabel(info: HondaState | undefined): {
  label: string;
  tone: 'default' | 'active' | 'error';
  icon: string;
} {
  if (!hondaBTU.supported || !info || !info.enabled) {
    return {label: 'BTU off', tone: 'default', icon: 'bluetooth-off'};
  }
  const raw = (info.state || '').toLowerCase();
  if (raw.includes('ready')) {
    return {label: 'BTU ready', tone: 'active', icon: 'bluetooth-connect'};
  }
  if (raw.includes('error') || raw.includes('fail')) {
    return {label: 'BTU error', tone: 'error', icon: 'alert-circle-outline'};
  }
  if (raw.includes('connect')) {
    return {label: 'BTU connected', tone: 'active', icon: 'bluetooth-connect'};
  }
  return {label: 'BTU connecting', tone: 'default', icon: 'bluetooth-transfer'};
}

function getObdStatus(): {
  label: string;
  tone: 'default' | 'active' | 'error';
  icon: string;
} {
  if (telemetryStore.errorMessage && !telemetryStore.connectedDeviceId) {
    return {label: 'OBD error', tone: 'error', icon: 'alert-circle-outline'};
  }
  if (telemetryStore.connectingDeviceId) {
    return {label: 'OBD connecting', tone: 'default', icon: 'loading'};
  }
  if (!telemetryStore.connectedDeviceId) {
    return {label: 'OBD off', tone: 'default', icon: 'engine-off-outline'};
  }
  const latest = telemetryStore.ringBuffer.getLatest();
  if (latest?.rpm !== null && latest?.rpm !== undefined) {
    return {
      label: `${Math.round(latest.rpm)} rpm`,
      tone: 'active',
      icon: 'speedometer',
    };
  }
  return {label: 'OBD stale', tone: 'default', icon: 'engine-outline'};
}

function getVoiceStatus(): {
  label: string;
  pocketSafe: string;
  tone: 'default' | 'active' | 'error';
  icon: string;
} {
  const mode = voiceModeStore.voiceAudioMode;
  const pocketSafe =
    mode === 'callKitHFP'
      ? 'Pocket-safe'
      : mode === 'directDocked'
        ? 'Docked only'
        : 'Auto lock-safe';

  if (voiceModeStore.lastError) {
    return {
      label: 'Voice error',
      pocketSafe,
      tone: 'error',
      icon: 'microphone-off',
    };
  }

  const coord = voiceModeStore.coordinatorState;
  if (coord === 'activating') {
    return {
      label: 'Activating',
      pocketSafe,
      tone: 'active',
      icon: 'microphone-settings',
    };
  }
  if (coord === 'listening') {
    return {
      label: 'Listening',
      pocketSafe,
      tone: 'active',
      icon: 'microphone',
    };
  }
  if (coord === 'thinking') {
    return {
      label: 'Thinking',
      pocketSafe,
      tone: 'active',
      icon: 'dots-horizontal',
    };
  }
  if (coord === 'speaking') {
    return {
      label: 'Speaking',
      pocketSafe,
      tone: 'active',
      icon: 'volume-high',
    };
  }
  if (voiceModeStore.ride === 'waiting') {
    return {
      label: 'ENT ready',
      pocketSafe,
      tone: 'active',
      icon: 'lock-check-outline',
    };
  }
  if (voiceModeStore.ride === 'warming') {
    return {
      label: 'Starting voice',
      pocketSafe,
      tone: 'default',
      icon: 'microphone-outline',
    };
  }
  return {
    label: 'Voice idle',
    pocketSafe,
    tone: 'default',
    icon: mode === 'directDocked' ? 'cellphone-lock' : 'shield-check-outline',
  };
}

/**
 * Daily riding control bar rendered directly below ChatHeader.
 * Uses strict MD3 React Native Paper primitives and app theme tokens.
 * Cold-start safe: never auto-connects BLE or arms the mic on mount.
 */
export const LiveBikeBar: React.FC = observer(() => {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const {end} = useVoiceModeControls();
  const [hondaInfo, setHondaInfo] = useState<HondaState>();
  const [hint, setHint] = useState<string | null>(null);
  const [busyConnect, setBusyConnect] = useState(false);
  const autoModePendingRef = useRef(false);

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
  const hondaEnabled = Boolean(hondaInfo?.enabled);
  const anyConnected = obdConnected || hondaEnabled;
  const voiceActive = voiceModeStore.isOpen || voiceModeStore.ride !== 'off';
  const hasModel = Boolean(modelStore.context && modelStore.activeModel);

  const hondaStatus = getHondaStatusLabel(hondaInfo);
  const obdStatus = getObdStatus();
  const voiceStatus = getVoiceStatus();

  const handleToggleConnect = async () => {
    setHint(null);
    setBusyConnect(true);
    try {
      if (anyConnected) {
        autoModePendingRef.current = false;
        if (hondaBTU.supported && hondaEnabled) {
          hondaBTU.setEnabled(false);
        }
        if (obdConnected) {
          await telemetryStore.disconnect();
        }
        return;
      }

      autoModePendingRef.current = voiceModeStore.autoRequestPhoneMode;
      if (hondaBTU.supported) {
        hondaBTU.setEnabled(true);
      }
      if (telemetryStore.lastAdapter) {
        const ok = await telemetryStore.reconnectLastAdapter();
        if (!ok) {
          setHint('OBD2 adapter unreachable. Check ignition or Setup.');
        }
      } else {
        setHint('No default OBD2 adapter saved. Configure in Setup.');
      }
    } finally {
      setBusyConnect(false);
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

  const chipStyle = (tone: 'default' | 'active' | 'error') => {
    if (tone === 'active') {
      return {
        backgroundColor: theme.colors.primaryContainer,
      };
    }
    if (tone === 'error') {
      return {
        backgroundColor: theme.colors.errorContainer,
      };
    }
    return {
      backgroundColor: theme.colors.surfaceVariant,
    };
  };

  const chipTextColor = (tone: 'default' | 'active' | 'error') => {
    if (tone === 'active') {
      return theme.colors.onPrimaryContainer;
    }
    if (tone === 'error') {
      return theme.colors.onErrorContainer;
    }
    return theme.colors.onSurfaceVariant;
  };

  return (
    <Surface
      elevation={1}
      style={[
        styles.surface,
        {
          backgroundColor: theme.colors.surface,
          borderBottomColor: theme.colors.outlineVariant,
        },
      ]}>
      <View style={styles.actionsRow}>
        <Button
          mode={anyConnected ? 'outlined' : 'contained'}
          icon={anyConnected ? 'bluetooth-off' : 'motorbike'}
          loading={busyConnect}
          disabled={busyConnect}
          onPress={handleToggleConnect}
          style={styles.primaryAction}
          contentStyle={styles.actionContent}
          labelStyle={styles.actionLabel}
          testID="ride-connect-button">
          {anyConnected ? `Disconnect ${bikeName}` : `Connect ${bikeName}`}
        </Button>

        <Button
          mode={voiceActive ? 'contained' : 'contained-tonal'}
          buttonColor={voiceActive ? theme.colors.error : undefined}
          textColor={voiceActive ? theme.colors.onError : undefined}
          icon={voiceActive ? 'microphone-off' : 'microphone'}
          onPress={handleToggleVoice}
          style={styles.voiceAction}
          contentStyle={styles.actionContent}
          labelStyle={styles.actionLabel}
          testID="ride-voice-button">
          {voiceActive ? 'Stop Voice' : 'Ride Voice'}
        </Button>
      </View>

      <View style={styles.statusRow}>
        <Chip
          compact
          icon={hondaStatus.icon}
          onPress={() => navigation.navigate(ROUTES.SETUP)}
          style={[styles.chip, chipStyle(hondaStatus.tone)]}
          textStyle={[
            styles.chipText,
            {color: chipTextColor(hondaStatus.tone)},
          ]}>
          {hondaStatus.label}
        </Chip>

        {hondaInfo?.canRequestMode ? (
          <Chip
            compact
            icon="phone-bluetooth"
            onPress={() => {
              setHint(null);
              hondaBTU.requestPhoneMode();
            }}
            style={[
              styles.chip,
              {backgroundColor: theme.colors.tertiaryContainer},
            ]}
            textStyle={[
              styles.chipText,
              {color: theme.colors.onTertiaryContainer},
            ]}
            testID="ride-phone-mode-chip">
            Phone mode
          </Chip>
        ) : null}

        <Chip
          compact
          icon={obdStatus.icon}
          onPress={() => navigation.navigate(ROUTES.RIDE)}
          style={[styles.chip, chipStyle(obdStatus.tone)]}
          textStyle={[styles.chipText, {color: chipTextColor(obdStatus.tone)}]}>
          {obdStatus.label}
        </Chip>

        <Chip
          compact
          icon={voiceStatus.icon}
          onPress={() => navigation.navigate(ROUTES.SETUP)}
          style={[styles.chip, chipStyle(voiceStatus.tone)]}
          textStyle={[
            styles.chipText,
            {color: chipTextColor(voiceStatus.tone)},
          ]}>
          {`${voiceStatus.label} · ${voiceStatus.pocketSafe}`}
        </Chip>
      </View>

      {hint ? (
        <Text
          variant="bodySmall"
          style={[styles.hint, {color: theme.colors.onSurfaceVariant}]}>
          {hint}
        </Text>
      ) : null}
    </Surface>
  );
});

const styles = StyleSheet.create({
  surface: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  primaryAction: {
    flex: 1.15,
    borderRadius: 12,
  },
  voiceAction: {
    flex: 1,
    borderRadius: 12,
  },
  actionContent: {
    minHeight: 42,
  },
  actionLabel: {
    fontSize: 13,
    fontWeight: '600',
  },
  statusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  chip: {
    borderRadius: 8,
  },
  chipText: {
    fontSize: 11,
    marginVertical: 2,
  },
  hint: {
    paddingHorizontal: 2,
  },
});
