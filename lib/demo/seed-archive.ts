/**
 * Pitch archive (SPEC 24.17): builds the sixteen invented deliveries of prisma/seed-data/archive-records.ts
 * as real records, so search, filters and the audit trail can be shown before the live capture.
 *
 * Every record goes through the normal code: createCmr (exact image bytes, genesis event), the normal
 * extraction pipeline and decision step (validation, order matching, flags, automatic approval at a
 * match of at least 0.80), and the normal office functions for a clerk's approval, rejection or
 * edit. Only two things are staged and both are labelled: the reading comes from a mock client that
 * returns the prepared data (records show provider `mock`, model `mock/pitch-archive`), and the
 * timestamps follow the invented history of the last four weeks (seed clock, lib/cmr/ids.ts). The
 * attached photo is a generic fixture image with a "sample image" label; it does not show the data.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { sha256Hex } from '@/lib/audit/canonical';
import { withSeedClock } from '@/lib/cmr/ids';
import { editFields } from '@/lib/cmr/office-edit';
import { approveRecord, rejectRecord } from '@/lib/cmr/review';
import { createCmr } from '@/lib/cmr/service';
import { prisma } from '@/lib/db';
import type { ExtractionClient, ExtractionResponse } from '@/lib/extraction/client';
import { completionFromWire } from '@/lib/extraction/mock';
import { runExtraction } from '@/lib/extraction/pipeline';
import { log, summarizeError } from '@/lib/log';
import type { SeedRecordsResult } from '@/lib/demo/reset';
import type { PrismaClient } from '@/generated/prisma/client';
import { ARCHIVE_ENTRIES, type ArchiveEntry } from '@/prisma/seed-data/archive-records';

export const ARCHIVE_SCENARIO = 'pitch-archive';
const DAY = 86_400_000;
const EXTRACTION_DELAY_MS = 38_000;

/** Capture instant of an entry: `daysAgo` whole days before `now`, at the entry's HH:MM (UTC). */
export function captureInstant(entry: Pick<ArchiveEntry, 'daysAgo' | 'at'>, now: Date): Date {
  const day = new Date(now.getTime() - entry.daysAgo * DAY);
  const [h, m] = entry.at.split(':').map(Number);
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h ?? 0, m ?? 0));
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const sure = <T>(v: T, c = 0.95) => ({ v, c });

/** The flat wire answer (same shape a model returns) for one entry, deviations included. */
export function archiveWire(entry: ArchiveEntry, capturedAt: Date): Record<string, unknown> {
  const o = entry.order;
  const dev = entry.deviation ?? {};
  const pod = entry.moment === 'DELIVERY_POD';
  const takenOver = new Date(capturedAt.getTime() - entry.transitDays * DAY);
  const line = o.goods[0]!;
  const weight = dev.weightKg ?? line.grossWeightKg;
  const ref = dev.printedRef === undefined ? o.dsvOrderId : dev.printedRef;
  const consigneeSigned = pod ? (dev.consigneeSigned ?? true) : false;
  const consigneeStamp = pod ? (dev.consigneeStamp ?? consigneeSigned) : false;

  return {
    senderName: o.sender.name,
    senderAddress: o.sender.address,
    senderPostcode: o.sender.postcode,
    senderCity: o.sender.city,
    senderCountry: o.sender.countryIso2,
    consigneeName: sure(o.consignee.name),
    consigneeAddress: o.consignee.address,
    consigneePostcode: o.consignee.postcode,
    consigneeCity: o.consignee.city,
    consigneeCountry: o.consignee.countryIso2,
    carrierName: o.carrier.name,
    carrierAddress: o.carrier.address,
    carrierPostcode: o.carrier.postcode,
    carrierCity: o.carrier.city,
    carrierCountry: o.carrier.countryIso2,
    takingOverAddress: o.takingOverPlace.address,
    takingOverPostcode: o.takingOverPlace.postcode,
    takingOverCity: o.takingOverPlace.city,
    takingOverCountry: o.takingOverPlace.countryIso2,
    takingOverDate: isoDay(takenOver),
    takingOverArrivalTime: null,
    takingOverDepartureTime: null,
    deliveryAddress: o.deliveryPlace.address,
    deliveryPostcode: o.deliveryPlace.postcode,
    deliveryCity: sure(o.deliveryPlace.city),
    deliveryCountry: sure(o.deliveryPlace.countryIso2, 0.96),
    deliveryOpeningHours: null,
    establishedPlace: o.sender.city,
    establishedDate: isoDay(takenOver),
    senderInstructions: null,
    documentsHandedOver: ['delivery note'],
    agreements: null,
    paymentsPayer: o.payments.payer,
    paymentsText: o.payments.text,
    codAmount: null,
    codCurrency: null,
    tractorPlate: o.tractorPlate,
    trailerPlate: o.trailerPlate,
    customsDocNo: null,
    dsvOrderRef: ref === null ? null : sure(ref, 0.93),
    carrierReservationsPresent: sure(!!dev.carrierReservations, 0.9),
    carrierReservationsText: dev.carrierReservations ?? null,
    carrierReservationsCountersigned: null,
    consigneeReservationsPresent: sure(!!dev.consigneeReservations, 0.9),
    consigneeReservationsText: dev.consigneeReservations ?? null,
    consigneeReservationsTextEn: dev.consigneeReservations ?? null,
    senderSignaturePresent: sure(true, 0.92),
    senderStampPresent: null,
    senderSignerName: null,
    senderSignedAt: isoDay(takenOver),
    carrierSignaturePresent: sure(true, 0.92),
    carrierStampPresent: null,
    carrierSignerName: entry.carrierDriver,
    carrierSignedAt: isoDay(takenOver),
    consigneeSignaturePresent: sure(consigneeSigned, 0.9),
    consigneeStampPresent: sure(consigneeStamp, 0.88),
    consigneeSignerName: pod && consigneeSigned ? entry.consigneeSigner : null,
    consigneeSignedAt: null,
    consigneeReceiptPlace: pod ? o.deliveryPlace.city : null,
    consigneeReceiptDate: pod && consigneeSigned ? sure(isoDay(capturedAt), 0.9) : null,
    consigneeArrivalTime: pod ? entry.at : null,
    consigneeDepartureTime: null,
    documentType: 'cmr',
    formLayout: 'IRU2007',
    cmrPrintedNumber: `${o.customerRef.replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase()}-${o.dsvOrderId.slice(-3)}`,
    languageDetected: 'en',
    documentTypeConfidence: 0.97,
    goods: [
      {
        marks: line.marks,
        packages: line.packages,
        packing: line.packing,
        nature: line.nature,
        grossWeightText: `${weight.toLocaleString('en-US')} kg`,
        grossWeightKg: weight,
        volumeM3: line.volumeM3 ?? null,
        unNumber: null,
        adrClass: null,
      },
    ],
    goodsConfidence: 0.92,
    pageNotes: [],
  };
}

/** Returns the prepared answer for one entry; never calls a model. */
class ArchiveClient implements ExtractionClient {
  readonly mode = 'mock' as const;
  constructor(private readonly wire: Record<string, unknown>) {}
  async extract(): Promise<ExtractionResponse> {
    return {
      raw: completionFromWire(this.wire, ARCHIVE_SCENARIO),
      model: `mock/${ARCHIVE_SCENARIO}`,
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      latencyMs: 0,
      provider: 'mock',
    };
  }
}

/** Generic fixture image per entry: unsigned, reservations, pickup, otherwise alternating clean photos. */
export function imageStemFor(entry: ArchiveEntry, index: number): string {
  const dev = entry.deviation ?? {};
  if (entry.moment === 'PICKUP') return 'pickup-loading-res-100005';
  if (dev.consigneeSigned === false) return 'pod-unsigned-100004';
  if (dev.consigneeReservations) return 'pod-reservations-100008';
  return index % 2 === 0 ? 'pod-clean-100002' : 'pod-legacy-100003';
}

/**
 * The fixture photo with a "sample image" strip naming the order, so every record has its own bytes
 * (the duplicate check compares page hashes) and nobody mistakes the photo for this consignment.
 */
async function labelledImage(file: string, label: string): Promise<Uint8Array> {
  const input = await readFile(file);
  try {
    const meta = await sharp(input).metadata();
    const width = meta.width ?? 1600;
    const h = Math.max(36, Math.round(width / 40));
    const esc = label.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const svg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}">` +
        `<rect width="100%" height="100%" fill="#1f2937"/>` +
        `<text x="${Math.round(h / 3)}" y="${Math.round(h * 0.7)}" font-family="Arial, Helvetica, sans-serif" font-size="${Math.round(h * 0.55)}" fill="#ffffff">${esc}</text>` +
        `</svg>`,
    );
    return new Uint8Array(await sharp(input).composite([{ input: svg, top: 0, left: 0 }]).jpeg({ quality: 85 }).toBuffer());
  } catch (err) {
    // No image library available: keep the photo and append the label after the end marker (still a
    // valid JPEG, different bytes).
    log.warn({ err: summarizeError(err) }, 'pitch archive: could not label the image, appending a marker');
    return new Uint8Array(Buffer.concat([input, Buffer.from(`\n${label}\n`)]));
  }
}

export type SeedArchiveDeps = {
  captureLinkToken: string;
  /** Clerk name recorded for the office decisions. */
  clerk: string;
  now?: Date;
  db?: PrismaClient;
  imagesDir?: string;
  entries?: readonly ArchiveEntry[];
};

export const archiveCaptureKey = (entry: ArchiveEntry) => `pitch-archive-${entry.order.dsvOrderId}`;

export async function seedArchiveRecords(deps: SeedArchiveDeps): Promise<SeedRecordsResult> {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  const imagesDir = deps.imagesDir ?? path.join(process.cwd(), 'fixtures', 'cmr-images');
  const entries = deps.entries ?? ARCHIVE_ENTRIES;
  const clerk = { username: deps.clerk };
  const result: SeedRecordsResult = { seeded: [], missing: [] };

  for (const [index, entry] of entries.entries()) {
    const ref = entry.order.dsvOrderId;
    const capturedAt = captureInstant(entry, now);
    try {
      // The order first (upsert: the reset keeps orders), its pickup date from the invented history.
      const { dsvOrderId, ...rest } = entry.order;
      const pickup = new Date(capturedAt.getTime() - entry.transitDays * DAY);
      const orderData = { ...rest, plannedPickupDate: pickup };
      await db.order.upsert({ where: { dsvOrderId }, create: { dsvOrderId, ...orderData }, update: orderData });

      const captureKey = archiveCaptureKey(entry);
      if (await db.cmrRecord.findUnique({ where: { captureKey }, select: { id: true } })) {
        result.seeded.push(ref);
        continue;
      }

      const stem = imageStemFor(entry, index);
      const bytes = await labelledImage(path.join(imagesDir, `${stem}.jpg`), `Sample image, not this consignment (${ref})`);

      let clock = capturedAt;
      await withSeedClock(
        () => clock,
        async () => {
          const { record } = await createCmr(
            {
              captureKey,
              captureLinkToken: deps.captureLinkToken,
              moment: entry.moment,
              actor: { kind: 'field_user', label: entry.carrierDriver, deviceId: 'pitch-archive', locale: 'en' },
              pages: [{ bytes, mime: 'image/jpeg', sha256: sha256Hex(bytes), fileName: `${stem}.jpg` }],
              meta: {
                qualityOverrides: [],
                attestation: { qualityOk: true, signed: true, moment: entry.moment, at: capturedAt.toISOString() },
              },
            },
            { db, enqueue: false },
          );
          clock = new Date(capturedAt.getTime() + EXTRACTION_DELAY_MS);
          const out = await runExtraction(record.id, { client: new ArchiveClient(archiveWire(entry, capturedAt)), now: clock });
          if (out.outcome !== 'done') throw new Error(`extraction ${out.outcome}`);

          const a = entry.action;
          if (a.kind === 'auto' || a.kind === 'open') return;
          clock = new Date(capturedAt.getTime() + a.afterHours * 3_600_000);
          if (a.kind === 'reject') {
            await rejectRecord(record.id, clerk, a.reason, db);
            return;
          }
          if (a.kind === 'edit-approve') {
            await editFields(record.id, clerk, a.edits, db);
            clock = new Date(clock.getTime() + 4 * 60_000);
          }
          await approveRecord(record.id, clerk, a.note, db);
        },
      );
      result.seeded.push(ref);
    } catch (err) {
      log.warn({ ref, err: summarizeError(err) }, 'pitch archive: record failed, skipped');
      result.missing.push(ref);
    }
  }
  return result;
}
