import React from 'react';

// VisionCamera QR scanner stripped in NeuroTorq Phase 2.
interface ServerQRScannerProps {
  onScanned: (url: string) => void;
  onClose: () => void;
}

export const ServerQRScanner: React.FC<ServerQRScannerProps> = () => null;
