import React, {useContext, useState} from 'react';
import {
  Keyboard,
  Pressable,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import {observer} from 'mobx-react';

import {MicSetupSheet} from '../MicSetupSheet';
import {useTheme} from '../../hooks';
import {asrStore} from '../../store';
import {L10nContext} from '../../utils';
import {MicrophoneIcon} from '../../assets/icons';

import {styles} from './styles';

interface MicButtonProps {
  /** Start a voice capture. */
  onStart: () => void;
  /** Optional stop handler: when provided, press-and-hold records and release sends to ASR. */
  onStop?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * Mic button in the composer right-controls, next to send.
 *
 * Self-gates: renders `null` when the ASR availability gate is closed. When
 * the gate is open but the in-use tier is not installed, a press opens
 * `MicSetupSheet` in place instead of recording. When ready, holding the
 * button records audio and releasing sends it to Whisper ASR (or falls back
 * to tap-to-start when `onStop` is omitted).
 */
export const MicButton: React.FC<MicButtonProps> = observer(
  ({onStart, onStop, style}) => {
    const theme = useTheme();
    const l10n = useContext(L10nContext);
    const [setupOpen, setSetupOpen] = useState(false);

    if (!asrStore.asrAvailable) {
      return null;
    }

    const icon = (
      <MicrophoneIcon
        width={18}
        height={18}
        color={theme.colors.onSurfaceVariant}
      />
    );

    return (
      <>
        {asrStore.isSelectedTierReady ? (
          <Pressable
            style={[styles.button, style]}
            onPress={onStop ? undefined : onStart}
            onPressIn={onStop ? onStart : undefined}
            onPressOut={onStop}
            disabled={asrStore.captureState === 'requesting_perm'}
            accessibilityRole="button"
            accessibilityLabel={l10n.voiceInput.micLabel}
            testID="mic-button">
            {icon}
          </Pressable>
        ) : (
          <Pressable
            style={[styles.button, style]}
            onPress={() => {
              Keyboard.dismiss();
              setSetupOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={l10n.voiceInput.setupLabel}
            testID="mic-button-setup">
            {icon}
          </Pressable>
        )}
        {setupOpen && <MicSetupSheet onClosed={() => setSetupOpen(false)} />}
      </>
    );
  },
);
