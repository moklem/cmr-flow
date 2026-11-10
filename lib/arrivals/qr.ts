import QRCode from 'qrcode';

/** QR code as a PNG data URL (error correction M, 4 module quiet zone, about 10 px per module for a 45 module code). */
export function qrPngDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 4, width: 480, type: 'image/png' });
}
