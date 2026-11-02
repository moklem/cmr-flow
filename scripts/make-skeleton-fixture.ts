import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

// Generates the skeleton e2e fixture: a synthetic, clearly fake CMR page (principle 7:
// invented companies, people and plates only). Not a real document.
const WIDTH = 1240;
const HEIGHT = 1754;

const lines = [
  'CMR (fixture) - synthetic test image, not a real document',
  '1  Sender: Nordwind Test Logistik GmbH, Musterweg 1, 90402 Nuernberg, DE',
  '2  Consignee: Beispiel Handel Test BV, Voorbeeldstraat 5, 3011 Rotterdam, NL',
  '3  Place of taking over: Nuernberg, DE   Date: 2026-11-02',
  '4  Place of delivery: Rotterdam, NL',
  '6-9  Goods: 12 pallets, 8400 kg, mixed test cargo',
  '18  Plates: XX-TST 123 / XX-TRL 456   Order ref: FIXTURE-0001',
  '22  Sender signature: ______________',
  '23  Carrier signature: Test Fahrer',
  '24  Consignee receipt: signature, stamp, place, date',
];

const text = lines
  .map(
    (l, i) =>
      `<text x="60" y="${140 + i * 120}" font-family="Arial, Helvetica, sans-serif" font-size="30" fill="#000">${l
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')}</text>`,
  )
  .join('\n');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
<rect width="100%" height="100%" fill="#ffffff"/>
<rect x="30" y="30" width="${WIDTH - 60}" height="${HEIGHT - 60}" fill="none" stroke="#000" stroke-width="4"/>
${text}
<rect x="60" y="1400" width="560" height="220" fill="none" stroke="#000" stroke-width="3"/>
<path d="M90 1560 C 200 1440, 260 1620, 380 1500 S 540 1560, 580 1470" fill="none" stroke="#000" stroke-width="5"/>
</svg>`;

const out = path.resolve('fixtures/cmr-images/skeleton-sample.jpg');
await mkdir(path.dirname(out), { recursive: true });
await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toFile(out);
console.log(`wrote ${out}`);

// Blurred twin of the same page for the on-device quality check (FR-B-06). Heavy blur so the
// Laplacian variance is far below the threshold even after the 1024 px downscale.
const blurredOut = path.resolve('fixtures/cmr-images/skeleton-blurred.jpg');
await sharp(out).blur(8).jpeg({ quality: 85 }).toFile(blurredOut);
console.log(`wrote ${blurredOut}`);
