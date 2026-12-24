import React from 'react';
import type {View} from 'react-native';

export interface PlusScreenProps {
  onClose?: () => void;
  onDismiss?: () => void;
  headlineRef?: React.RefObject<any>;
}

/** PocketPal Plus IAP was removed in NeuroTorq; all features are unlocked on-device. */
export const PlusScreen: React.FC<PlusScreenProps> = () => null;
