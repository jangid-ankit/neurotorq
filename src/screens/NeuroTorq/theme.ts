import { Platform } from 'react-native';

export const colors = {
  bg: '#0A0D12',
  surface: '#141922',
  surfaceAlt: '#1B222E',
  border: '#263041',
  text: '#F1F5F9',
  textMuted: '#8B98A9',
  accent: '#3B82F6',
  accentSoft: '#1D3254',
  success: '#34D399',
  successSoft: '#0F2E24',
  warning: '#FBBF24',
  warningSoft: '#33270D',
  danger: '#F87171',
  dangerSoft: '#3A1616',
};

export const monoFont = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});
