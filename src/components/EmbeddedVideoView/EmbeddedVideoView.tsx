import React from 'react';

// VisionCamera live video view stripped in NeuroTorq Phase 2.
interface EmbeddedVideoViewProps {
  onCapture: (imageBase64: string) => void;
  onClose: () => void;
  captureInterval: number;
  onCaptureIntervalChange: (interval: number) => void;
  responseText?: string;
}

export const EmbeddedVideoView: React.FC<EmbeddedVideoViewProps> = () => null;

export default EmbeddedVideoView;
