/**
 * Pitch QR code (quick task 261202-pit): renders the capture link URL as a QR code image and as an A4
 * sheet for printing or the projector.
 *
 *   pnpm pitch:qr -- --url https://cmr-flow.onrender.com/s/<PITCH_CAPTURE_TOKEN>
 *
 * Writes pitch/qr-delivery-sarajevo.png and pitch/qr-delivery-sarajevo.pdf. The URL holds a secret
 * token, so the output is NOT committed (pitch/qr-* is in .gitignore) and the URL is passed on the
 * command line, never stored in the repo.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import QRCode from 'qrcode';

const argv = process.argv.slice(2);
const url = argv[argv.indexOf('--url') + 1];
if (argv.indexOf('--url') < 0 || !url || !/^https:\/\/\S+\/s\/[A-Za-z0-9_-]{32,200}$/.test(url)) {
  console.error('Usage: pnpm pitch:qr -- --url https://<host>/s/<token>');
  process.exit(1);
}

async function main(): Promise<void> {
  const out = path.resolve('pitch');
  await mkdir(out, { recursive: true });
  // Error correction M, 4 module quiet zone: scans reliably from a projector or a printed page.
  const png = await QRCode.toBuffer(url!, { errorCorrectionLevel: 'M', margin: 4, width: 1200, type: 'png' });
  await writeFile(path.join(out, 'qr-delivery-sarajevo.png'), png);

  const html = `<!doctype html><meta charset="utf-8"><style>
    @page { size: A4; margin: 0 }
    html, body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #111 }
    .page { width: 210mm; height: 297mm; box-sizing: border-box; padding: 22mm 18mm; display: flex; flex-direction: column; align-items: center; text-align: center }
    h1 { font-size: 40pt; margin: 0 0 6mm; line-height: 1.1 }
    p { font-size: 20pt; margin: 0 0 4mm }
    img { width: 150mm; height: 150mm; margin: 8mm 0 }
    .small { font-size: 13pt; color: #444 }
  </style><div class="page">
    <h1>Scan with your phone camera</h1>
    <p>Take a picture of the CMR and send it.</p>
    <img src="data:image/png;base64,${png.toString('base64')}" alt="QR code">
    <p><b>Delivery to Sarajevo</b></p>
    <p class="small">Pitch demo. All records are processed by a mock reader.</p>
  </div>`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    await writeFile(
      path.join(out, 'qr-delivery-sarajevo.pdf'),
      await page.pdf({ format: 'A4', printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } }),
    );
  } finally {
    await browser.close();
  }
  console.log('wrote pitch/qr-delivery-sarajevo.png and pitch/qr-delivery-sarajevo.pdf');
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
