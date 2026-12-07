// Which CMR fields a flag is about, so the Flags tab can show them next to the flag. Pure and derived
// at display time from the stored flag, so older records get it too. A flag about the whole document
// (duplicate, photo quality, failed or partial reading, not a CMR) has no field.

const BY_CODE: Readonly<Record<string, readonly string[]>> = {
  POD_INCOMPLETE: ['consigneeReceipt.present', 'consigneeReceipt.stampPresent', 'consigneeReceipt.date'],
  POD_SIGNATURE_DISPUTED: ['consigneeReceipt.present', 'consigneeReceipt.stampPresent'],
  RESERVATIONS_LOADING: [
    'carrierReservations.present',
    'carrierReservations.text',
    'carrierReservations.countersignedBySender',
  ],
  RESERVATIONS_DELIVERY: [
    'consigneeReceipt.reservationsPresent',
    'consigneeReceipt.reservationsText',
    'consigneeReceipt.reservationsTextEn',
  ],
  ORDER_UNMATCHED: ['otherIndications.dsvOrderRef'],
  ORDER_SUGGESTED: ['otherIndications.dsvOrderRef'],
};

export function flagFieldPaths(flag: {
  code: string;
  field?: string;
  params?: Record<string, string | number>;
}): string[] {
  const listed = typeof flag.params?.fields === 'string' ? flag.params.fields.split(',').map((s) => s.trim()) : [];
  const named = [flag.params?.field, flag.field].filter((p): p is string => typeof p === 'string');
  // LOW_CONFIDENCE names every shaky field in params.fields; DATA_MISMATCH names one in `field`.
  const own = BY_CODE[flag.code] ?? (listed.length > 0 ? listed : named);
  return [...new Set(own.filter(Boolean))];
}
