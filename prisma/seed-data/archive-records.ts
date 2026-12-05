// Pitch archive (quick task 261205-arc, SPEC 24.17): sixteen invented deliveries of the past four weeks,
// already read and decided, so the back office can show search, filters and the audit trail before
// the live capture. Everything is invented (principle 7): company names carry "Test", streets and
// plates belong to nobody. Cities are real places. The photos the seeder attaches are the generic
// fixture images (they do not show this data); only the recorded data differs per record.

import type { SeedOrder, SeedParty } from './orders';

/** What the office does after the system has read the record. */
export type ArchiveAction =
  | { kind: 'auto' } // left to the system: approved automatically when the rule allows it
  | { kind: 'open' } // stays in the review queue
  | { kind: 'approve'; note?: string; afterHours: number }
  | { kind: 'reject'; reason: string; afterHours: number }
  | { kind: 'edit-approve'; edits: { path: string; value: unknown }[]; note?: string; afterHours: number };

/** How the printed CMR differs from the order (the reason a record goes to a clerk). */
export type ArchiveDeviation = {
  /** Reference as printed in box 18; null = no reference on the document. */
  printedRef?: string | null;
  weightKg?: number;
  consigneeSigned?: boolean;
  consigneeStamp?: boolean;
  consigneeReservations?: string;
  carrierReservations?: string;
};

export type ArchiveEntry = {
  order: SeedOrder;
  moment: 'DELIVERY_POD' | 'PICKUP';
  /** Capture time: whole days before the seed run, then the local hour and minute (UTC). */
  daysAgo: number;
  at: string;
  /** Days on the road between taking over and delivery. */
  transitDays: number;
  carrierDriver: string;
  consigneeSigner: string | null;
  deviation?: ArchiveDeviation;
  action: ArchiveAction;
};

export const ARCHIVE_ORDER_PREFIX = 'DSV-RD-2026-1002';
export const ARCHIVE_ACTOR_LABEL = 'Archive driver';

const p = (name: string, address: string, postcode: string, city: string, countryIso2: string): SeedParty => ({
  name,
  address,
  postcode,
  city,
  countryIso2,
});

const carriers = {
  kempen: p('Kempen Wegvervoer Test BV', 'Transportlaan 4', '2440', 'Geel', 'BE'),
  maas: p('Maasdelta Trucking Test BV', 'Havenweg 31', '5928', 'Venlo', 'NL'),
  ruhr: p('Ruhrtal Logistik Test GmbH', 'Am Kanal 18', '44147', 'Dortmund', 'DE'),
  wisla: p('Wislany Transport Test Sp. z o.o.', 'ulica Kolejowa 9', '50-001', 'Wrocław', 'PL'),
  alfold: p('Alföld Fuvarozó Test Kft.', 'Ipari út 22', '6000', 'Kecskemét', 'HU'),
};

type OrderIn = {
  n: string;
  customerRef: string;
  sender: SeedParty;
  consignee: SeedParty;
  carrier: SeedParty;
  goods: SeedOrder['goods'];
  tractorPlate: string;
  trailerPlate: string;
  dangerousGoods?: boolean;
  payments?: SeedOrder['payments'];
};

/** One archive order. Its pickup date is set by the seeder from the entry's capture date. */
function order(x: OrderIn): SeedOrder {
  return {
    dsvOrderId: `${ARCHIVE_ORDER_PREFIX}${x.n}`,
    customerRef: x.customerRef,
    sender: x.sender,
    consignee: x.consignee,
    carrier: x.carrier,
    takingOverPlace: x.sender,
    deliveryPlace: x.consignee,
    plannedPickupDate: new Date(0),
    goods: x.goods,
    tractorPlate: x.tractorPlate,
    trailerPlate: x.trailerPlate,
    dangerousGoods: x.dangerousGoods ?? false,
    consigneeAcceptsDigital: true,
    agreements: null,
    payments: x.payments ?? { payer: 'sender', text: 'Carriage paid' },
  };
}

export const ARCHIVE_ENTRIES: readonly ArchiveEntry[] = [
  {
    order: order({
      n: '01',
      customerRef: 'SCH-24-3310',
      sender: p('Scheldepoort Chemie Test NV', 'Haven 1050, Kanaaldok', '2030', 'Antwerpen', 'BE'),
      consignee: p('Rhône Peintures Test SAS', '14 rue des Tanneurs', '69007', 'Lyon', 'FR'),
      carrier: carriers.kempen,
      goods: [{ marks: 'SCH 1-22', packages: 22, packing: 'pallets', nature: 'Paint and coatings (non-hazardous)', grossWeightKg: 14200, volumeM3: 44 }],
      tractorPlate: '1-TKG-418',
      trailerPlate: 'Q-AKW-207',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 27,
    at: '09:42',
    transitDays: 2,
    carrierDriver: 'Jef Van Looy',
    consigneeSigner: 'C. Morel',
    action: { kind: 'auto' },
  },
  {
    order: order({
      n: '02',
      customerRef: 'MDL-7781',
      sender: p('Maasvlakte Koffie Test BV', 'Europaweg 210', '3199', 'Rotterdam', 'NL'),
      consignee: p('Torrefazione Navigli Test S.r.l.', 'Via Tortona 33', '20144', 'Milano', 'IT'),
      carrier: carriers.maas,
      goods: [{ marks: 'MK 1-30', packages: 30, packing: 'pallets', nature: 'Green coffee beans in bags', grossWeightKg: 19800, volumeM3: 52 }],
      tractorPlate: '62-BRN-4',
      trailerPlate: 'OV-47-KL',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 25,
    at: '14:05',
    transitDays: 3,
    carrierDriver: 'Ruud Hendriks',
    consigneeSigner: 'G. Bassi',
    action: { kind: 'auto' },
  },
  {
    order: order({
      n: '03',
      customerRef: 'RT-55102',
      sender: p('Rheinkabel Werke Test GmbH', 'Hafenstrasse 77', '47119', 'Duisburg', 'DE'),
      consignee: p('Odra Elektro Test Sp. z o.o.', 'ulica Fabryczna 12', '53-609', 'Wrocław', 'PL'),
      carrier: carriers.ruhr,
      goods: [{ marks: 'RK 1-14', packages: 14, packing: 'cable drums', nature: 'Copper power cable on drums', grossWeightKg: 16300, volumeM3: 38 }],
      tractorPlate: 'DO-RL 4410',
      trailerPlate: 'DO-RL 8821',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 24,
    at: '11:20',
    transitDays: 2,
    carrierDriver: 'Dariusz Nowicki',
    consigneeSigner: 'M. Zielińska',
    deviation: { consigneeReservations: '2 drums with damaged flanges, cable intact' },
    action: {
      kind: 'approve',
      note: 'Photos of the flanges received from the consignee, cable not affected. Claim not needed.',
      afterHours: 3,
    },
  },
  {
    order: order({
      n: '04',
      customerRef: 'EH-0912',
      sender: p('Elbufer Maschinenbau Test GmbH', 'Kanalstrasse 5', '21079', 'Hamburg', 'DE'),
      consignee: p('Kattegat Agro Test A/S', 'Havnegade 40', '8000', 'Aarhus', 'DK'),
      carrier: carriers.ruhr,
      goods: [{ marks: 'EM 1-6', packages: 6, packing: 'crates', nature: 'Agricultural machine parts', grossWeightKg: 7400, volumeM3: 31 }],
      tractorPlate: 'DO-RL 4412',
      trailerPlate: 'DO-RL 8830',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 22,
    at: '08:15',
    transitDays: 1,
    carrierDriver: 'Holger Brandt',
    consigneeSigner: 'L. Kristensen',
    action: { kind: 'auto' },
  },
  {
    order: order({
      n: '05',
      customerRef: 'GV-2026-118',
      sender: p('Gentse Vlas Textiel Test NV', 'Dok-Noord 3', '9000', 'Gent', 'BE'),
      consignee: p('Tejidos Castellana Test S.L.', 'Calle de Embajadores 181', '28045', 'Madrid', 'ES'),
      carrier: carriers.kempen,
      goods: [{ marks: 'GV 1-26', packages: 26, packing: 'rolls on pallets', nature: 'Linen fabric rolls', grossWeightKg: 9100, volumeM3: 58 }],
      tractorPlate: '1-TKG-422',
      trailerPlate: 'Q-AKW-215',
    }),
    moment: 'PICKUP',
    daysAgo: 20,
    at: '07:30',
    transitDays: 0,
    carrierDriver: 'Kevin Peeters',
    consigneeSigner: null,
    action: { kind: 'auto' },
  },
  {
    order: order({
      n: '06',
      customerRef: 'VL-30417',
      sender: p('Venloer Kunststof Test BV', 'Celsiusweg 15', '5928', 'Venlo', 'NL'),
      consignee: p('Morava Plast Test s.r.o.', 'Vídeňská 120', '619 00', 'Brno', 'CZ'),
      carrier: carriers.maas,
      goods: [{ marks: 'VK 1-20', packages: 20, packing: 'octabins', nature: 'Plastic granulate (PP)', grossWeightKg: 18000, volumeM3: 40 }],
      tractorPlate: '62-BRN-7',
      trailerPlate: 'OV-51-KL',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 19,
    at: '16:48',
    transitDays: 2,
    carrierDriver: 'Sander de Wit',
    consigneeSigner: null,
    deviation: { consigneeSigned: false, consigneeStamp: false },
    action: {
      kind: 'reject',
      reason: 'Box 24 not signed or stamped. Driver asked to send the signed copy from the consignee.',
      afterHours: 2,
    },
  },
  {
    order: order({
      n: '07',
      customerRef: 'LG-4471',
      sender: p('Meuse Acier Test SA', 'Quai de la Batte 8', '4000', 'Liège', 'BE'),
      consignee: p('Murtal Stahlbau Test GmbH', 'Puchstrasse 41', '8020', 'Graz', 'AT'),
      carrier: carriers.kempen,
      goods: [{ marks: 'MA 1-12', packages: 12, packing: 'bundles', nature: 'Steel profiles', grossWeightKg: 23500, volumeM3: 22 }],
      tractorPlate: '1-TKG-431',
      trailerPlate: 'Q-AKW-219',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 17,
    at: '10:02',
    transitDays: 2,
    carrierDriver: 'Luc Dumont',
    consigneeSigner: 'A. Pichler',
    action: { kind: 'auto' },
  },
  {
    order: order({
      n: '08',
      customerRef: 'MA-88213',
      sender: p('Quadrat Druckmaschinen Test AG', 'Industriestrasse 60', '68169', 'Mannheim', 'DE'),
      consignee: p('Officine Sabaude Test S.p.A.', 'Corso Vercelli 210', '10155', 'Torino', 'IT'),
      carrier: carriers.ruhr,
      goods: [{ marks: 'QD 1-8', packages: 8, packing: 'crates', nature: 'Printing machine components', grossWeightKg: 8400, volumeM3: 27 }],
      tractorPlate: 'DO-RL 4415',
      trailerPlate: 'DO-RL 8834',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 15,
    at: '13:37',
    transitDays: 2,
    carrierDriver: 'Stefan Kaiser',
    consigneeSigner: 'F. Ricci',
    // The weight was read as 7,480 kg instead of 8,400 kg; the clerk corrects it from the photo.
    deviation: { weightKg: 7480 },
    action: {
      kind: 'edit-approve',
      edits: [{ path: 'goods.weightTotalKg', value: 8400 }],
      note: 'Weight corrected from the photo (8,400 kg, matches the order).',
      afterHours: 1,
    },
  },
  {
    order: order({
      n: '09',
      customerRef: 'AB-61190',
      sender: p('Noorderlaan Elektronica Test NV', 'Noorderlaan 133', '2030', 'Antwerpen', 'BE'),
      consignee: p('Csepel Szerviz Test Kft.', 'Szabadkikötő út 6', '1211', 'Budapest', 'HU'),
      carrier: carriers.alfold,
      goods: [{ marks: 'NE 1-16', packages: 16, packing: 'pallets', nature: 'Consumer electronics', grossWeightKg: 6200, volumeM3: 35 }],
      tractorPlate: 'AB-CD-118',
      trailerPlate: 'XA-EF-442',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 13,
    at: '15:10',
    transitDays: 3,
    carrierDriver: 'Gábor Szabó',
    consigneeSigner: 'K. Tóth',
    // Box 18 reference typed with a letter O instead of a zero; the clerk corrects it.
    deviation: { printedRef: 'DSV-RD-2026-1002O9' },
    action: {
      kind: 'edit-approve',
      edits: [{ path: 'otherIndications.dsvOrderRef', value: 'DSV-RD-2026-100209' }],
      note: 'Order reference corrected (letter O read instead of zero).',
      afterHours: 4,
    },
  },
  {
    order: order({
      n: '10',
      customerRef: 'TB-2026-077',
      sender: p('Brabantse Bakkerij Test BV', 'Ringbaan-West 240', '5037', 'Tilburg', 'NL'),
      consignee: p('Boulangeries du Marais Test SARL', '22 rue de Bretagne', '75003', 'Paris', 'FR'),
      carrier: carriers.maas,
      goods: [{ marks: 'BB 1-18', packages: 18, packing: 'pallets', nature: 'Frozen bakery products', grossWeightKg: 11600, volumeM3: 46 }],
      tractorPlate: '62-BRN-9',
      trailerPlate: 'OV-58-KL',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 12,
    at: '06:55',
    transitDays: 1,
    carrierDriver: 'Mark Janssen',
    consigneeSigner: 'S. Laurent',
    action: { kind: 'auto' },
  },
  {
    order: order({
      n: '11',
      customerRef: 'KM-40355',
      sender: p('Domstadt Möbel Test GmbH', 'Butzweilerhofallee 2', '50829', 'Köln', 'DE'),
      consignee: p('Mazowsze Meble Test Sp. z o.o.', 'ulica Annopol 4', '03-236', 'Warszawa', 'PL'),
      carrier: carriers.wisla,
      goods: [{ marks: 'DM 1-33', packages: 33, packing: 'pallets', nature: 'Flat-pack furniture', grossWeightKg: 12900, volumeM3: 80 }],
      tractorPlate: 'DW 4K118',
      trailerPlate: 'DW 7N552',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 10,
    at: '12:24',
    transitDays: 2,
    carrierDriver: 'Paweł Kowalczyk',
    consigneeSigner: 'J. Wójcik',
    deviation: { consigneeReservations: 'Pallet 3 shrink wrap torn, contents complete' },
    action: { kind: 'open' },
  },
  {
    order: order({
      n: '12',
      customerRef: 'ZB-1206',
      sender: p('Brugse Zuivel Test NV', 'Kustlaan 92', '8380', 'Zeebrugge', 'BE'),
      consignee: p('Aire Valley Foods Test Ltd', '12 Canal Road', 'LS12 2PL', 'Leeds', 'GB'),
      carrier: carriers.kempen,
      goods: [{ marks: 'BZ 1-24', packages: 24, packing: 'pallets', nature: 'Cheese (chilled)', grossWeightKg: 15400, volumeM3: 42 }],
      tractorPlate: '1-TKG-440',
      trailerPlate: 'Q-AKW-226',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 8,
    at: '09:18',
    transitDays: 1,
    carrierDriver: 'Tom Claes',
    consigneeSigner: 'R. Hughes',
    action: { kind: 'auto' },
  },
  {
    order: order({
      n: '13',
      customerRef: 'BX-9921',
      sender: p('Zennevallei Drukwerk Test NV', 'Vilvoordsesteenweg 50', '1120', 'Brussel', 'BE'),
      consignee: p('Moselle Bureau Test S.à r.l.', '7 rue de Hollerich', '1740', 'Luxembourg', 'LU'),
      carrier: carriers.kempen,
      goods: [{ marks: 'ZD 1-9', packages: 9, packing: 'pallets', nature: 'Printed brochures', grossWeightKg: 4300, volumeM3: 14 }],
      tractorPlate: '1-TKG-445',
      trailerPlate: 'Q-AKW-230',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 6,
    at: '11:50',
    transitDays: 0,
    carrierDriver: 'Ahmed El Idrissi',
    consigneeSigner: 'P. Weber',
    action: { kind: 'auto' },
  },
  {
    order: order({
      n: '14',
      customerRef: 'RP-31877',
      sender: p('Waalhaven Fietsonderdelen Test BV', 'Waalhaven O.z. 85', '3087', 'Rotterdam', 'NL'),
      consignee: p('Vltava Cykly Test s.r.o.', 'Průmyslová 11', '108 00', 'Praha', 'CZ'),
      carrier: carriers.maas,
      goods: [{ marks: 'WF 1-15', packages: 15, packing: 'pallets', nature: 'Bicycle parts', grossWeightKg: 5600, volumeM3: 30 }],
      tractorPlate: '62-BRN-12',
      trailerPlate: 'OV-63-KL',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 4,
    at: '17:22',
    transitDays: 2,
    carrierDriver: 'Erik Smits',
    consigneeSigner: null,
    deviation: { consigneeSigned: false },
    action: { kind: 'open' },
  },
  {
    order: order({
      n: '15',
      customerRef: 'AM-50068',
      sender: p('Kanaaldok Farma Test NV', 'Scheldelaan 400', '2040', 'Antwerpen', 'BE'),
      consignee: p('Isar Apothekenbedarf Test GmbH', 'Landsberger Strasse 302', '80687', 'München', 'DE'),
      carrier: carriers.ruhr,
      goods: [{ marks: 'KF 1-11', packages: 11, packing: 'pallets', nature: 'Pharmacy supplies (non-hazardous)', grossWeightKg: 3900, volumeM3: 19 }],
      tractorPlate: 'DO-RL 4420',
      trailerPlate: 'DO-RL 8840',
    }),
    moment: 'DELIVERY_POD',
    daysAgo: 2,
    at: '10:31',
    transitDays: 1,
    carrierDriver: 'Jörg Wagner',
    consigneeSigner: 'B. Huber',
    // Box 11 shows 3,100 kg against 3,900 kg on the order: data mismatch, waits for a clerk.
    deviation: { weightKg: 3100 },
    action: { kind: 'open' },
  },
  {
    order: order({
      n: '16',
      customerRef: 'NW-2026-416',
      sender: p('Gelderse Papierfabriek Test BV', 'Westkanaaldijk 7', '6541', 'Nijmegen', 'NL'),
      consignee: p('Donaukanal Verpackung Test GmbH', 'Hafenzufahrtsstrasse 30', '1020', 'Wien', 'AT'),
      carrier: carriers.alfold,
      goods: [{ marks: 'GP 1-28', packages: 28, packing: 'reels', nature: 'Corrugated paper reels', grossWeightKg: 21000, volumeM3: 70 }],
      tractorPlate: 'AB-CD-121',
      trailerPlate: 'XA-EF-450',
    }),
    moment: 'PICKUP',
    daysAgo: 1,
    at: '08:05',
    transitDays: 0,
    carrierDriver: 'László Kiss',
    consigneeSigner: null,
    // Reservations at loading are a warning, not a hard stop: the record is approved automatically.
    deviation: { carrierReservations: '3 reels with wet outer layer, loaded at the sender’s request' },
    action: { kind: 'auto' },
  },
];
