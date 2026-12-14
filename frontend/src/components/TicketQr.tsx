import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

/** Mã QR trên vé: nội dung DVX|<mã vé>, khớp qrContent() ở backend (F14) – nhân viên quét khi khách lên xe (F24) */
export function TicketQr({ code, size = 150 }: { code: string; size?: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(`DVX|${code}`, { margin: 1, width: size * 2 })
      .then(setSrc)
      .catch(() => undefined);
  }, [code, size]);
  return src ? <img src={src} width={size} height={size} alt={`Mã QR vé ${code}`} className="qr" /> : null;
}
