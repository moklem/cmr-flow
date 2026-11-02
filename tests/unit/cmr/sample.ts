import { toWire, type Wire } from '@/lib/cmr/wire';
import { emptyCmrFields } from '@/lib/cmr/schema';

/** A fully specified wire answer for an invented delivery (POD) of DSV-RD-2026-100002. */
export function sampleWire(): Wire {
  return {
    ...toWire(emptyCmrFields()),
    documentType: 'cmr',
    documentTypeConfidence: 0.97,
    formLayout: 'IRU2007',
    cmrPrintedNumber: 'T-0042',
    languageDetected: 'de',
    senderName: 'Elbstrom Handelskontor Test GmbH',
    senderCity: 'Hamburg',
    senderCountry: 'DE',
    consigneeName: { v: 'Wartha Hurtownia Test Sp. z o.o.', c: 0.93 },
    consigneeCity: 'Poznań',
    consigneeCountry: 'PL',
    deliveryCity: { v: 'Poznań', c: 0.9 },
    deliveryCountry: { v: 'PL', c: 0.96 },
    takingOverDate: '2026-10-31',
    tractorPlate: 'HH-TS 1002',
    dsvOrderRef: { v: 'DSV-RD-2026-100002', c: 0.92 },
    carrierReservationsPresent: { v: false, c: 0.88 },
    consigneeReservationsPresent: { v: false, c: 0.85 },
    senderSignaturePresent: { v: true, c: 0.9 },
    carrierSignaturePresent: { v: true, c: 0.91 },
    consigneeSignaturePresent: { v: true, c: 0.94 },
    consigneeStampPresent: { v: true, c: 0.8 },
    consigneeReceiptDate: { v: '2026-11-01', c: 0.89 },
    consigneeReceiptPlace: 'Poznań',
    documentsHandedOver: ['delivery note'],
    goods: [
      {
        marks: 'EP 1-24',
        packages: 24,
        packing: 'pallets',
        nature: 'Test cargo',
        grossWeightText: '12.500 kg',
        grossWeightKg: 12500,
        volumeM3: null,
        unNumber: null,
        adrClass: null,
      },
    ],
    goodsConfidence: 0.9,
  };
}
