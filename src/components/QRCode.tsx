import { useEffect, useState } from 'react';
import qrcode from 'qrcode-generator';

/** QR die volledig lokaal wordt getekend (geen internet nodig). */
export function QRCode({ value, size = 132 }: { value: string; size?: number }) {
  const [src, setSrc] = useState('');

  useEffect(() => {
    try {
      const qr = qrcode(0, 'M');
      qr.addData(value);
      qr.make();
      const count = qr.getModuleCount();
      const cell = Math.max(2, Math.floor(size / count));
      const dim = cell * count;
      let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}"><rect width="${dim}" height="${dim}" fill="#ffffff"/>`;
      for (let r = 0; r < count; r += 1) {
        for (let c = 0; c < count; c += 1) {
          if (qr.isDark(r, c)) svg += `<rect x="${c * cell}" y="${r * cell}" width="${cell}" height="${cell}" fill="#111111"/>`;
        }
      }
      svg += '</svg>';
      setSrc(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);
    } catch {
      setSrc('');
    }
  }, [value, size]);

  if (!src) return null;
  return <img className="role-qr" src={src} width={size} height={size} alt="QR-code" />;
}
