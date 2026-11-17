// Generates the PWA icons from a neutral inline SVG (a document glyph on the theme colour).
// No brand asset is used. Run: pnpm exec tsx scripts/make-icons.ts
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const THEME = '#0F6B63';
const OUT = path.resolve('public/icons');

/** `pad` is the share of the canvas kept free around the glyph (maskable needs a 20 percent safe zone). */
function svg(size: number, pad: number, rounded: boolean): string {
  const inner = size * (1 - pad * 2);
  const x = size * pad;
  const y = size * pad;
  const docW = inner * 0.56;
  const docH = inner * 0.72;
  const dx = x + (inner - docW) / 2;
  const dy = y + (inner - docH) / 2;
  const fold = docW * 0.28;
  const line = (i: number) => dy + docH * (0.4 + i * 0.16);
  const r = rounded ? size * 0.2 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${r}" fill="${THEME}"/>
  <path d="M${dx} ${dy} H${dx + docW - fold} L${dx + docW} ${dy + fold} V${dy + docH} H${dx} Z" fill="#FFFFFF"/>
  <path d="M${dx + docW - fold} ${dy} V${dy + fold} H${dx + docW} Z" fill="#B7D8D4"/>
  ${[0, 1, 2]
    .map(
      (i) =>
        `<rect x="${dx + docW * 0.14}" y="${line(i)}" width="${docW * (i === 2 ? 0.45 : 0.72)}" height="${docH * 0.055}" rx="${docH * 0.0275}" fill="${THEME}"/>`,
    )
    .join('\n  ')}
</svg>`;
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const jobs: Array<[string, number, number, boolean]> = [
    ['icon-192.png', 192, 0.12, true],
    ['icon-512.png', 512, 0.12, true],
    ['icon-maskable-512.png', 512, 0.2, false],
  ];
  for (const [name, size, pad, rounded] of jobs) {
    await sharp(Buffer.from(svg(size, pad, rounded))).png().toFile(path.join(OUT, name));
    console.log(`wrote public/icons/${name}`);
  }
}

void main();
