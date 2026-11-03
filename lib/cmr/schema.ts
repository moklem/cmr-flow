import { z } from 'zod';

// SPEC §8: the CMR field model. Every leaf is Field<T> = { value | null, confidence 0..1, source }.
// Pure module: no database or generated-client imports (ESLint enforces this).

export const FIELD_SOURCES = ['prefill', 'typed', 'handwritten', 'stamp', 'user', 'office', 'absent'] as const;
export type FieldSource = (typeof FIELD_SOURCES)[number];
export const fieldSourceSchema = z.enum(FIELD_SOURCES);

export function fieldSchema<T extends z.ZodType>(inner: T) {
  return z.object({
    value: inner.nullable(),
    confidence: z.number().min(0).max(1),
    source: fieldSourceSchema,
  });
}

export type Field<T> = { value: T | null; confidence: number; source: FieldSource };

const str = fieldSchema(z.string());
const num = fieldSchema(z.number());
const int = fieldSchema(z.number().int());
const bool = fieldSchema(z.boolean());

export const PAYERS = ['sender', 'consignee', 'other'] as const;
export const FORM_LAYOUTS = ['IRU2007', 'LEGACY24', 'OTHER'] as const;
export const DOCUMENT_TYPES = ['cmr', 'other', 'unknown'] as const;
export const POD_ASSERTIONS = ['present', 'not_signed'] as const;

const partySchema = z.object({
  name: str,
  address: str,
  postcode: str,
  city: str,
  countryIso2: str,
});

const placeSchema = z.object({
  address: str,
  postcode: str,
  city: str,
  countryIso2: str,
});

const signatureShape = {
  present: bool,
  stampPresent: bool,
  signerName: str,
  signedAt: str,
};

export const goodsLineSchema = z.object({
  marks: str,
  packages: int,
  packing: str,
  nature: str,
  statNo: str,
  grossWeightKg: num,
  /** The weight exactly as printed or written, so "1.250,5" can be re-parsed (PITFALLS C1). */
  grossWeightText: str,
  volumeM3: num,
  adr: z.object({
    unNumber: str,
    class: str,
    packingGroup: str,
  }),
  /**
   * Set by an edit of goods.packagesTotal / goods.weightTotalKg when the record has several
   * goods lines (see lib/cmr/edits.ts). Lives on the first line only.
   */
  override: z
    .object({
      packagesTotal: int.optional(),
      weightTotalKg: num.optional(),
    })
    .optional(),
});

export const cmrFieldsSchema = z.object({
  sender: partySchema,
  consignee: partySchema,
  takingOver: z.object({
    place: placeSchema,
    date: str,
    arrivalTime: str,
    departureTime: str,
  }),
  delivery: z.object({
    place: placeSchema,
    openingHours: str,
  }),
  senderInstructions: str,
  carrier: partySchema,
  successiveCarriers: z.array(partySchema),
  carrierReservations: z.object({
    present: bool,
    text: str,
    countersignedBySender: bool,
  }),
  documentsHandedOver: fieldSchema(z.array(z.string())),
  goods: z.array(goodsLineSchema),
  agreements: str,
  payments: z.object({
    payer: fieldSchema(z.enum(PAYERS)),
    text: str,
  }),
  otherIndications: z.object({
    tractorPlate: str,
    trailerPlate: str,
    customsDocNo: str,
    dsvOrderRef: str,
  }),
  cashOnDelivery: z.object({
    amount: num,
    currency: str,
  }),
  established: z.object({
    place: str,
    date: str,
  }),
  senderSignature: z.object(signatureShape),
  carrierSignature: z.object(signatureShape),
  consigneeReceipt: z.object({
    ...signatureShape,
    place: str,
    date: str,
    arrivalTime: str,
    departureTime: str,
    reservationsPresent: bool,
    reservationsText: str,
    reservationsTextEn: str,
  }),
  meta: z.object({
    cmrPrintedNumber: str,
    formLayout: fieldSchema(z.enum(FORM_LAYOUTS)),
    languageDetected: str,
    documentType: fieldSchema(z.enum(DOCUMENT_TYPES)),
  }),
  /**
   * No longer written since 2026-11-03 (SPEC 24.4): the phone does not assert anything about box
   * 24 any more. Kept so older versions in the live database, which contain it and are hashed,
   * parse unchanged. Plain values, not Field-wrapped.
   */
  assertions: z
    .object({
      podAssertion: z.enum(POD_ASSERTIONS).nullable(),
      box24Acknowledged: z.boolean(),
    })
    .default({ podAssertion: null, box24Acknowledged: false }),
});

export type CmrFields = z.infer<typeof cmrFieldsSchema>;
export type GoodsLine = z.infer<typeof goodsLineSchema>;

function absent<T>(): Field<T> {
  return { value: null, confidence: 0, source: 'absent' };
}

function emptyParty() {
  return {
    name: absent<string>(),
    address: absent<string>(),
    postcode: absent<string>(),
    city: absent<string>(),
    countryIso2: absent<string>(),
  };
}

function emptyPlace() {
  return {
    address: absent<string>(),
    postcode: absent<string>(),
    city: absent<string>(),
    countryIso2: absent<string>(),
  };
}

function emptySignature() {
  return {
    present: absent<boolean>(),
    stampPresent: absent<boolean>(),
    signerName: absent<string>(),
    signedAt: absent<string>(),
  };
}

export function emptyGoodsLine(): GoodsLine {
  return {
    marks: absent<string>(),
    packages: absent<number>(),
    packing: absent<string>(),
    nature: absent<string>(),
    statNo: absent<string>(),
    grossWeightKg: absent<number>(),
    grossWeightText: absent<string>(),
    volumeM3: absent<number>(),
    adr: { unNumber: absent<string>(), class: absent<string>(), packingGroup: absent<string>() },
  };
}

/** Every leaf value null, confidence 0, source 'absent'. Never invent a value (principle 3). */
export function emptyCmrFields(): CmrFields {
  return {
    sender: emptyParty(),
    consignee: emptyParty(),
    takingOver: {
      place: emptyPlace(),
      date: absent<string>(),
      arrivalTime: absent<string>(),
      departureTime: absent<string>(),
    },
    delivery: { place: emptyPlace(), openingHours: absent<string>() },
    senderInstructions: absent<string>(),
    carrier: emptyParty(),
    successiveCarriers: [],
    carrierReservations: {
      present: absent<boolean>(),
      text: absent<string>(),
      countersignedBySender: absent<boolean>(),
    },
    documentsHandedOver: absent<string[]>(),
    goods: [],
    agreements: absent<string>(),
    payments: { payer: absent<(typeof PAYERS)[number]>(), text: absent<string>() },
    otherIndications: {
      tractorPlate: absent<string>(),
      trailerPlate: absent<string>(),
      customsDocNo: absent<string>(),
      dsvOrderRef: absent<string>(),
    },
    cashOnDelivery: { amount: absent<number>(), currency: absent<string>() },
    established: { place: absent<string>(), date: absent<string>() },
    senderSignature: emptySignature(),
    carrierSignature: emptySignature(),
    consigneeReceipt: {
      ...emptySignature(),
      place: absent<string>(),
      date: absent<string>(),
      arrivalTime: absent<string>(),
      departureTime: absent<string>(),
      reservationsPresent: absent<boolean>(),
      reservationsText: absent<string>(),
      reservationsTextEn: absent<string>(),
    },
    meta: {
      cmrPrintedNumber: absent<string>(),
      formLayout: absent<(typeof FORM_LAYOUTS)[number]>(),
      languageDetected: absent<string>(),
      documentType: absent<(typeof DOCUMENT_TYPES)[number]>(),
    },
    assertions: { podAssertion: null, box24Acknowledged: false },
  };
}
