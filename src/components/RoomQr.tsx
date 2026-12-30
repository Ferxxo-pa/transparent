import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export const RoomQr: React.FC<{ url: string }> = ({ url }) => {
  const [src, setSrc] = useState('');
  useEffect(() => {
    void QRCode.toDataURL(url, { width: 192, margin: 1, color: { dark: '#111111', light: '#ffffff' } }).then(setSrc);
  }, [url]);
  if (!src) return <div style={{ width: 192, height: 192, background: '#fff' }} />;
  return <img src={src} width={192} height={192} alt="Room QR code" style={{ background: '#fff', borderRadius: 8 }} />;
};
