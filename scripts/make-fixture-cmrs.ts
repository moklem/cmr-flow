/**
 * Fixture generator (SPEC §19, D-17). Renders INVENTED CMR images with Playwright Chromium from
 * the HTML templates in fixtures/templates, adds a small rotation, noise and JPEG q85 with sharp,
 * and writes the ground truth next to every image:
 *
 *   fixtures/cmr-images/<stem>.jpg + <stem>.expected.json   { referenceDate, documentType, handwritten, wire }
 *   fixtures/cmr-images/<stem>.mock.json                    verbatim raw body for mock failure scenarios
 *   fixtures/cmr-images/generic.expected.json               needs-review sample without an image
 *
 * Dates inside `wire` are tokens like "@today-1d" relative to referenceDate; the mock resolves
 * them against the current day so FR-B-13 plausibility keeps passing as time moves on.
 * All names, plates and numbers are invented (principle 7). Only invented fixtures may ever be
 * sent to a model (docs/PRIVACY.md).
 *
 *   pnpm fixtures:make
 *
 * Pitch mode (quick task 261202-pit): `pnpm fixtures:pitch` renders ONLY the printable pitch CMR
 * (pitch/cmr-air-distillations.png and .pdf, clean, no noise) and the mock data
 * fixtures/pitch/pitch-air-distillations.expected.json for MOCK_FORCE_SCENARIO. It does not touch the
 * eval fixtures above: the pitch CMR names a real company, so it stays out of fixtures/cmr-images.
 */
import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { emptyCmrFields } from '@/lib/cmr/schema';
import { toWire, type Wire } from '@/lib/cmr/wire';
import { resolveDateTokens } from '@/lib/extraction/dates';
import { TOOL_NAME } from '@/lib/extraction/prompt';
import { seedOrders, type SeedOrder } from '@/prisma/seed-data/orders';
import { PITCH_DRIVER_NAME, PITCH_ORDER_ID, pitchOrders } from '@/prisma/seed-data/pitch-orders';

const REFERENCE_DATE = '2026-11-02';
const REF_NOW = new Date(`${REFERENCE_DATE}T10:00:00Z`);
const OUT = path.resolve('fixtures', 'cmr-images');
const TEMPLATES = path.resolve('fixtures', 'templates');
const WIDTH = 1240;
const HEIGHT = 1754;

/** Wire keys that are handwritten on the rendered form (used by the eval typed/handwritten split). */
const HANDWRITTEN = [
  'consigneeReceiptPlace',
  'consigneeReceiptDate',
  'consigneeArrivalTime',
  'consigneeReservationsText',
  'carrierReservationsText',
  'consigneeSignaturePresent',
  'consigneeStampPresent',
  'consigneeReservationsPresent',
  'carrierReservationsPresent',
];

type Scenario = {
  stem: string;
  template: 'cmr-iru2007' | 'not-a-cmr';
  layout?: 'IRU2007' | 'LEGACY24';
  wire: Wire;
  rotate: number;
  blur?: number;
  seed: number;
};

const orders = new Map(seedOrders(REF_NOW).map((o) => [o.dsvOrderId.slice(-6), o]));
const order = (n: string): SeedOrder => {
  const o = orders.get(n);
  if (!o) throw new Error(`seed order ${n} missing`);
  return o;
};

const blank = (): Wire => toWire(emptyCmrFields());
const key = <T>(v: T | null, c: number) => ({ v, c });
const kgText = (kg: number) => `${new Intl.NumberFormat('de-DE').format(kg)} kg`;

type PodOpts = {
  ref?: string | null;
  plates?: boolean;
  signed?: boolean;
  layout?: 'IRU2007' | 'LEGACY24';
  language?: string;
  packagesOverride?: number;
  consigneeName?: string;
  confScale?: number;
};

/** A complete, invented, signed delivery (POD) for a seed order. */
function podWire(o: SeedOrder, p: PodOpts = {}): Wire {
  const k = p.confScale ?? 1;
  const c = (x: number) => Math.round(x * k * 100) / 100;
  const signed = p.signed !== false;
  const consigneeName = p.consigneeName ?? o.consignee.name;
  const wire: Wire = {
    ...blank(),
    documentType: 'cmr',
    documentTypeConfidence: c(0.97),
    formLayout: p.layout ?? 'IRU2007',
    languageDetected: p.language ?? 'en',
    cmrPrintedNumber: `T-${o.dsvOrderId.slice(-4)}`,
    senderName: o.sender.name,
    senderAddress: o.sender.address,
    senderPostcode: o.sender.postcode,
    senderCity: o.sender.city,
    senderCountry: o.sender.countryIso2,
    consigneeName: key(consigneeName, c(0.95)),
    consigneeAddress: o.consignee.address,
    consigneePostcode: o.consignee.postcode,
    consigneeCity: o.consignee.city,
    consigneeCountry: o.consignee.countryIso2,
    carrierName: o.carrier.name,
    carrierAddress: o.carrier.address,
    carrierPostcode: o.carrier.postcode,
    carrierCity: o.carrier.city,
    carrierCountry: o.carrier.countryIso2,
    takingOverPostcode: o.takingOverPlace.postcode,
    takingOverCity: o.takingOverPlace.city,
    takingOverCountry: o.takingOverPlace.countryIso2,
    takingOverDate: '@today-3d',
    deliveryAddress: o.deliveryPlace.address,
    deliveryPostcode: o.deliveryPlace.postcode,
    deliveryCity: key(o.deliveryPlace.city, c(0.95)),
    deliveryCountry: key(o.deliveryPlace.countryIso2, c(0.96)),
    establishedPlace: o.sender.city,
    establishedDate: '@today-3d',
    documentsHandedOver: ['delivery note'],
    paymentsPayer: o.payments.payer,
    paymentsText: o.payments.text,
    tractorPlate: p.plates === false ? null : o.tractorPlate,
    trailerPlate: p.plates === false ? null : o.trailerPlate,
    dsvOrderRef: key(p.ref === undefined ? o.dsvOrderId : p.ref, p.ref === null ? c(0.1) : c(0.93)),
    carrierReservationsPresent: key(false, c(0.9)),
    consigneeReservationsPresent: key(false, c(0.9)),
    senderSignaturePresent: key(true, c(0.92)),
    carrierSignaturePresent: key(true, c(0.92)),
    senderSignedAt: '@today-3d',
    carrierSignedAt: '@today-3d',
    goods: o.goods.map((g) => ({
      marks: g.marks,
      packages: p.packagesOverride ?? g.packages,
      packing: g.packing,
      nature: g.nature,
      grossWeightText: kgText(g.grossWeightKg),
      grossWeightKg: g.grossWeightKg,
      volumeM3: g.volumeM3 ?? null,
      unNumber: g.adr?.unNumber ?? null,
      adrClass: g.adr?.class ?? null,
    })),
    goodsConfidence: c(0.92),
  };
  if (signed) {
    Object.assign(wire, {
      consigneeSignaturePresent: key(true, c(0.9)),
      consigneeStampPresent: key(true, c(0.88)),
      consigneeReceiptDate: key('@today-1d', c(0.9)),
      consigneeReceiptPlace: o.deliveryPlace.city,
      consigneeArrivalTime: '09:30',
    });
  } else {
    Object.assign(wire, {
      consigneeSignaturePresent: key(false, c(0.9)),
      consigneeStampPresent: key(false, c(0.9)),
      consigneeReceiptDate: key(null, c(0.1)),
    });
  }
  return wire;
}

function scenarios(): Scenario[] {
  const o2 = order('100002');
  const reservations: Wire = {
    ...podWire(order('100008'), { packagesOverride: 9 }),
    consigneeReservationsPresent: key(true, 0.88),
    consigneeReservationsText: '2 pallets damaged on arrival',
    consigneeReservationsTextEn: '2 pallets damaged on arrival',
  };
  const unmatchedOrder: SeedOrder = {
    ...order('100010'),
    dsvOrderId: 'none',
    consignee: {
      name: 'Quellbach Haushaltswaren Test GmbH',
      address: 'Lagerstrasse 31',
      postcode: '28217',
      city: 'Bremen',
      countryIso2: 'DE',
    },
    goods: [{ marks: 'QH 1-5', packages: 5, packing: 'cartons', nature: 'Household goods', grossWeightKg: 1800, volumeM3: 9 }],
  };
  return [
    { stem: 'pod-clean-100002', template: 'cmr-iru2007', wire: podWire(o2), rotate: 1.2, seed: 1 },
    { stem: 'pod-reservations-100008', template: 'cmr-iru2007', wire: reservations, rotate: -1.5, seed: 2 },
    { stem: 'pod-unsigned-100004', template: 'cmr-iru2007', wire: podWire(order('100004'), { signed: false }), rotate: 0.8, seed: 3 },
    {
      stem: 'not-a-cmr',
      template: 'not-a-cmr',
      wire: { ...blank(), documentType: 'other', documentTypeConfidence: 0.96, pageNotes: ['Delivery note, not a CMR'] },
      rotate: -1,
      seed: 4,
    },
    {
      stem: 'pod-noref-unmatched',
      template: 'cmr-iru2007',
      wire: podWire(unmatchedOrder, { ref: null, plates: false }),
      rotate: 1.7,
      seed: 5,
    },
    {
      stem: 'pod-noref-suggested',
      template: 'cmr-iru2007',
      wire: podWire(o2, { ref: null, plates: false, consigneeName: 'Warta Hurtownie Sp. z o.o.' }),
      rotate: -0.9,
      seed: 6,
    },
    {
      stem: 'pickup-loading-res-100005',
      template: 'cmr-iru2007',
      wire: {
        ...podWire(order('100005'), { signed: false }),
        carrierReservationsPresent: key(true, 0.9),
        carrierReservationsText: 'Cartons wet on loading, 3 cartons torn',
      },
      rotate: 1.4,
      seed: 7,
    },
    {
      stem: 'pod-legacy-100003',
      template: 'cmr-iru2007',
      layout: 'LEGACY24',
      wire: podWire(order('100003'), { layout: 'LEGACY24', language: 'en' }),
      rotate: -1.1,
      seed: 8,
    },
    {
      stem: 'pod-blurred-100002',
      template: 'cmr-iru2007',
      wire: podWire(o2, { confScale: 0.55 }),
      rotate: 1.9,
      blur: 5,
      seed: 9,
    },
  ];
}

function genericWire(): Wire {
  return {
    ...blank(),
    documentType: 'cmr',
    documentTypeConfidence: 0.9,
    formLayout: 'IRU2007',
    languageDetected: 'de',
    senderName: 'Hansekai Logistik Test GmbH',
    senderCity: 'Hamburg',
    senderCountry: 'DE',
    consigneeName: key('Seehof Gastro Test GmbH', 0.6),
    consigneeCity: 'Bremen',
    consigneeCountry: 'DE',
    deliveryCity: key('Bremen', 0.8),
    deliveryCountry: key('DE', 0.9),
    takingOverDate: '@today-2d',
    dsvOrderRef: key(null, 0.1),
    carrierReservationsPresent: key(false, 0.85),
    consigneeReservationsPresent: key(false, 0.85),
    senderSignaturePresent: key(true, 0.85),
    carrierSignaturePresent: key(true, 0.85),
    consigneeSignaturePresent: key(true, 0.7),
    consigneeStampPresent: key(true, 0.7),
    consigneeReceiptDate: key('@today-1d', 0.7),
    consigneeReceiptPlace: 'Bremen',
    goods: [
      {
        marks: 'SG 1-8',
        packages: 8,
        packing: 'pallets',
        nature: 'Catering supplies',
        grossWeightText: '3.200 kg',
        grossWeightKg: 3200,
        volumeM3: null,
        unNumber: null,
        adrClass: null,
      },
    ],
    goodsConfidence: 0.75,
  };
}

// --- mock-only failure bodies (no image) ----------------------------------------------------

function completion(message: Record<string, unknown>, finish: string): Record<string, unknown> {
  return {
    id: 'mock-fixture',
    model: 'mock/failure',
    provider: 'mock',
    choices: [{ finish_reason: finish, message: { role: 'assistant', ...message } }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}
const toolCall = (args: string) => ({
  content: null,
  tool_calls: [{ id: 'call_mock', type: 'function', function: { name: TOOL_NAME, arguments: args } }],
});

function failureBodies(): Record<string, unknown> {
  const good = podWire(order('100002'));
  return {
    'bad-json': completion(toolCall('{"documentType": "cmr", "consigneeName": {"v": "Wartha Hurt'), 'tool_calls'),
    'no-tool-call': completion({ content: 'I am sorry, I cannot read this document.' }, 'stop'),
    length: completion(toolCall('{"documentType": "cmr", "senderName": "Elbstrom'), 'length'),
    // two keys of the wrong type: the rest is salvaged and the version is marked partial (D-04)
    partial: completion(
      toolCall(JSON.stringify({ ...good, senderName: 12345, tractorPlate: ['HH-TS 1002'] })),
      'tool_calls',
    ),
  };
}

// --- rendering ------------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function degrade(png: Buffer, s: Scenario): Promise<Buffer> {
  let img = sharp(png).rotate(s.rotate, { background: '#efece4' }).resize(WIDTH, HEIGHT, { fit: 'cover' });
  if (s.blur) img = img.blur(s.blur);
  const { data, info } = await img.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rand = mulberry32(s.seed * 7919);
  for (let i = 0; i < data.length; i++) {
    const noise = (rand() + rand() + rand() - 1.5) * 16; // mild, roughly gaussian
    data[i] = Math.max(0, Math.min(255, (data[i] ?? 0) + noise));
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
    .jpeg({ quality: 85 })
    .toBuffer();
}


// --- pitch CMR (quick task 261202-pit) ---------------------------------------------------------

const PITCH_STEM = 'pitch-air-distillations';
/** Absolute dates on purpose: the paper and the extracted record show the same days (window is -120..+7 days of capture). */
const PITCH_PICKUP = '2026-12-01';
const PITCH_DELIVERY = '2026-12-02';

function pitchWire(): Wire {
  const o = pitchOrders(REF_NOW).find((x) => x.dsvOrderId === PITCH_ORDER_ID);
  if (!o) throw new Error('pitch order missing');
  return {
    ...podWire(o),
    cmrPrintedNumber: 'AIR-0011',
    takingOverDate: PITCH_PICKUP,
    establishedDate: PITCH_PICKUP,
    senderSignedAt: PITCH_PICKUP,
    carrierSignedAt: PITCH_PICKUP,
    carrierSignerName: PITCH_DRIVER_NAME,
    consigneeReceiptDate: key(PITCH_DELIVERY, 0.9),
    consigneeArrivalTime: '12:15',
  };
}

async function renderPitch(): Promise<void> {
  const wire = pitchWire();
  const outDir = path.resolve('fixtures', 'pitch');
  const printDir = path.resolve('pitch');
  await mkdir(outDir, { recursive: true });
  await mkdir(printDir, { recursive: true });

  const expected = { referenceDate: PITCH_DELIVERY, documentType: 'cmr', handwritten: HANDWRITTEN, wire };
  await writeFile(path.join(outDir, `${PITCH_STEM}.expected.json`), JSON.stringify(expected, null, 2) + '\n');

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.addInitScript(
      (data) => {
        (window as unknown as { __DATA__: unknown }).__DATA__ = data;
      },
      { wire, layout: 'IRU2007', hw: HANDWRITTEN },
    );
    await page.goto(pathToFileURL(path.join(TEMPLATES, 'cmr-iru2007.html')).href);
    await page.evaluate(() => document.fonts.ready);
    const png = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
    await writeFile(path.join(printDir, 'cmr-air-distillations.png'), png);

    // A4 PDF for printing: the page image fills the sheet (Chromium prints it, no PDF library needed).
    const sheet = await context.newPage();
    await sheet.setContent(
      `<style>@page{size:A4;margin:0}html,body{margin:0}img{display:block;width:210mm;height:297mm}</style>` +
        `<img src="data:image/png;base64,${png.toString('base64')}">`,
    );
    await writeFile(
      path.join(printDir, 'cmr-air-distillations.pdf'),
      await sheet.pdf({ format: 'A4', printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } }),
    );
  } finally {
    await browser.close();
  }
  console.log(`wrote fixtures/pitch/${PITCH_STEM}.expected.json, pitch/cmr-air-distillations.png and .pdf`);
}

async function main(): Promise<void> {
  if (process.argv.includes('--pitch')) {
    await renderPitch();
    return;
  }
  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    for (const s of scenarios()) {
      const page = await context.newPage();
      const resolved = resolveDateTokens(s.wire, REF_NOW);
      await page.addInitScript(
        (data) => {
          (window as unknown as { __DATA__: unknown }).__DATA__ = data;
        },
        { wire: resolved, layout: s.layout ?? 'IRU2007', hw: HANDWRITTEN },
      );
      await page.goto(pathToFileURL(path.join(TEMPLATES, `${s.template}.html`)).href);
      await page.evaluate(() => document.fonts.ready);
      const png = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
      await page.close();
      await writeFile(path.join(OUT, `${s.stem}.jpg`), await degrade(png, s));
      const expected = {
        referenceDate: REFERENCE_DATE,
        documentType: s.wire.documentType ?? 'unknown',
        handwritten: HANDWRITTEN,
        wire: s.wire,
      };
      await writeFile(path.join(OUT, `${s.stem}.expected.json`), JSON.stringify(expected, null, 2) + '\n');
      console.log('wrote', s.stem);
    }
  } finally {
    await browser.close();
  }

  await writeFile(
    path.join(OUT, 'generic.expected.json'),
    JSON.stringify(
      { referenceDate: REFERENCE_DATE, documentType: 'cmr', handwritten: HANDWRITTEN, wire: genericWire() },
      null,
      2,
    ) + '\n',
  );
  for (const [stem, body] of Object.entries(failureBodies())) {
    await writeFile(path.join(OUT, `${stem}.mock.json`), JSON.stringify(body, null, 2) + '\n');
  }
  console.log('wrote generic and the mock failure bodies');
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
