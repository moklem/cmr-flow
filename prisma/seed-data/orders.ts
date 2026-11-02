// The 10 seed orders of SPEC §19. Everything here is invented (principle 7): company names carry
// "Test" or an invented word, streets and plates do not belong to real parties. Cities are real
// places only so that geocoding and routing behave realistically in Phase 2.

export type SeedParty = {
  name: string;
  address: string;
  postcode: string;
  city: string;
  countryIso2: string;
};

export type SeedGoodsLine = {
  marks: string;
  packages: number;
  packing: string;
  nature: string;
  grossWeightKg: number;
  volumeM3?: number;
  adr?: { unNumber: string; class: string; packingGroup: string };
};

export type SeedOrder = {
  dsvOrderId: string;
  customerRef: string;
  sender: SeedParty;
  consignee: SeedParty;
  carrier: SeedParty;
  takingOverPlace: SeedParty;
  deliveryPlace: SeedParty & { openingHours?: string };
  plannedPickupDate: Date;
  goods: SeedGoodsLine[];
  tractorPlate: string;
  trailerPlate: string;
  dangerousGoods: boolean;
  consigneeAcceptsDigital: boolean;
  agreements: string | null;
  payments: { payer: 'sender' | 'consignee' | 'other'; text: string };
};

const pickup = (now: Date) => new Date(now.getTime() - 2 * 86_400_000);
const FIXED_100006 = new Date('2026-10-30T08:00:00.000Z');
const FIXED_100007 = new Date('2026-11-16T08:00:00.000Z');

const hauliers = {
  rhein: {
    name: 'Rheinbogen Frachtkontor Test GmbH',
    address: 'Zollhofstrasse 7',
    postcode: '47119',
    city: 'Duisburg',
    countryIso2: 'DE',
  },
  noord: {
    name: 'Noordwind Wegtransport Test BV',
    address: 'Kadeweg 12',
    postcode: '3198',
    city: 'Europoort',
    countryIso2: 'NL',
  },
  duna: {
    name: 'Dunakanyar Fuvar Test Kft.',
    address: 'Raktar utca 3',
    postcode: '1211',
    city: 'Budapest',
    countryIso2: 'HU',
  },
} satisfies Record<string, SeedParty>;

function party(name: string, address: string, postcode: string, city: string, countryIso2: string): SeedParty {
  return { name, address, postcode, city, countryIso2 };
}

/** Builds the ten orders. `now` is injected so the relative pickup dates are deterministic. */
export function seedOrders(now: Date): SeedOrder[] {
  const rel = pickup(now);
  const o = (x: Omit<SeedOrder, 'takingOverPlace' | 'deliveryPlace' | 'dangerousGoods' | 'consigneeAcceptsDigital' | 'agreements' | 'payments'> &
    Partial<Pick<SeedOrder, 'dangerousGoods' | 'consigneeAcceptsDigital' | 'agreements' | 'payments'>>): SeedOrder => ({
    dangerousGoods: false,
    consigneeAcceptsDigital: true,
    agreements: null,
    payments: { payer: 'sender', text: 'Carriage paid' },
    ...x,
    takingOverPlace: x.sender,
    deliveryPlace: x.consignee,
  });

  return [
    o({
      dsvOrderId: 'DSV-RD-2026-100001',
      customerRef: 'TST-A-0001',
      sender: party('Scheldeland Verpakking Test NV', 'Havenlaan 21', '2030', 'Antwerp', 'BE'),
      consignee: party('Frankenwerk Montage Test GmbH', 'Industrieweg 14', '90431', 'Nuremberg', 'DE'),
      carrier: hauliers.rhein,
      plannedPickupDate: rel,
      goods: [{ marks: 'SV 1-18', packages: 18, packing: 'pallets', nature: 'Packaging material', grossWeightKg: 9600, volumeM3: 36 }],
      tractorPlate: 'DU-TS 1001',
      trailerPlate: 'DU-TR 2001',
    }),
    o({
      dsvOrderId: 'DSV-RD-2026-100002',
      customerRef: 'TST-A-0002',
      sender: party('Elbstrom Handelskontor Test GmbH', 'Speicherstrasse 9', '20457', 'Hamburg', 'DE'),
      consignee: party('Wartha Hurtownia Test Sp. z o.o.', 'ulica Magazynowa 4', '61-001', 'Poznań', 'PL'),
      carrier: hauliers.rhein,
      plannedPickupDate: rel,
      goods: [{ marks: 'EH 1-24', packages: 24, packing: 'pallets', nature: 'Household goods', grossWeightKg: 12500, volumeM3: 48 }],
      tractorPlate: 'HH-TS 1002',
      trailerPlate: 'HH-TR 2002',
    }),
    o({
      dsvOrderId: 'DSV-RD-2026-100003',
      customerRef: 'TST-A-0003',
      sender: party('Maasdelta Fresh Test BV', 'Waalhaven 18', '3089', 'Rotterdam', 'NL'),
      consignee: party('Pennine Provisions Test Ltd', 'Dock Lane 5', 'LS10 1AA', 'Leeds', 'GB'),
      carrier: hauliers.noord,
      plannedPickupDate: rel,
      goods: [{ marks: 'MF 1-14', packages: 14, packing: 'pallets', nature: 'Chilled food products', grossWeightKg: 7800, volumeM3: 28 }],
      tractorPlate: 'NL-TS 1003',
      trailerPlate: 'NL-TR 2003',
    }),
    o({
      dsvOrderId: 'DSV-RD-2026-100004',
      customerRef: 'TST-A-0004',
      sender: party('Neckartal Praezision Test AG', 'Werkstrasse 2', '70469', 'Stuttgart', 'DE'),
      consignee: party('Limmat Instrumente Test AG', 'Industriestrasse 30', '8005', 'Zürich', 'CH'),
      carrier: hauliers.rhein,
      plannedPickupDate: rel,
      goods: [{ marks: 'NP 1-6', packages: 6, packing: 'crates', nature: 'Measuring instruments', grossWeightKg: 2400, volumeM3: 12 }],
      tractorPlate: 'ST-TS 1004',
      trailerPlate: 'ST-TR 2004',
    }),
    o({
      dsvOrderId: 'DSV-RD-2026-100005',
      customerRef: 'TST-A-0005',
      sender: party('Rhodanie Cuir Test SAS', 'Rue du Port 8', '69007', 'Lyon', 'FR'),
      consignee: party('Costa Calzado Test S.L.', 'Calle Almacen 22', '08040', 'Barcelona', 'ES'),
      carrier: hauliers.noord,
      plannedPickupDate: rel,
      goods: [{ marks: 'RC 1-20', packages: 20, packing: 'cartons', nature: 'Leather goods', grossWeightKg: 5200, volumeM3: 30 }],
      tractorPlate: 'LY-TS 1005',
      trailerPlate: 'LY-TR 2005',
      consigneeAcceptsDigital: false,
    }),
    o({
      dsvOrderId: 'DSV-RD-2026-100006',
      customerRef: 'TST-A-0006',
      sender: party('Pesti Gepalkatresz Test Zrt.', 'Ipar utca 11', '1117', 'Budapest', 'HU'),
      consignee: party('Savska Montaza Test d.o.o.', 'Industrijska 5', '11070', 'Belgrade', 'RS'),
      carrier: hauliers.duna,
      plannedPickupDate: FIXED_100006,
      goods: [{ marks: 'PG 1-22', packages: 22, packing: 'pallets', nature: 'Machine parts', grossWeightKg: 15800, volumeM3: 40 }],
      tractorPlate: 'BP-TS 1006',
      trailerPlate: 'BP-TR 2006',
    }),
    o({
      dsvOrderId: 'DSV-RD-2026-100007',
      customerRef: 'TST-A-0007',
      sender: party('Pesti Gepalkatresz Test Zrt.', 'Ipar utca 11', '1117', 'Budapest', 'HU'),
      consignee: party('Savska Montaza Test d.o.o.', 'Industrijska 5', '11070', 'Belgrade', 'RS'),
      carrier: hauliers.duna,
      plannedPickupDate: FIXED_100007,
      goods: [{ marks: 'PG 23-40', packages: 18, packing: 'pallets', nature: 'Machine parts', grossWeightKg: 13200, volumeM3: 34 }],
      tractorPlate: 'BP-TS 1007',
      trailerPlate: 'BP-TR 2007',
    }),
    o({
      dsvOrderId: 'DSV-RD-2026-100008',
      customerRef: 'TST-A-0008',
      sender: party('Ruhrstahl Zulieferer Test GmbH', 'Hafenstrasse 40', '47119', 'Duisburg', 'DE'),
      consignee: party('Flandre Metaux Test SARL', 'Rue de l Usine 17', '59000', 'Lille', 'FR'),
      carrier: hauliers.rhein,
      plannedPickupDate: rel,
      goods: [{ marks: 'RZ 1-10', packages: 10, packing: 'bundles', nature: 'Steel profiles', grossWeightKg: 19800, volumeM3: 20 }],
      tractorPlate: 'DU-TS 1008',
      trailerPlate: 'DU-TR 2008',
    }),
    o({
      dsvOrderId: 'DSV-RD-2026-100009',
      customerRef: 'TST-A-0009',
      sender: party('Donau Lacke Test GmbH', 'Chemiestrasse 6', '4020', 'Linz', 'AT'),
      consignee: party('Ljubljanica Barve Test d.o.o.', 'Skladiscna 9', '1000', 'Ljubljana', 'SI'),
      carrier: hauliers.rhein,
      plannedPickupDate: rel,
      goods: [
        {
          marks: 'DL 1-12',
          packages: 12,
          packing: 'drums',
          nature: 'Flammable liquid, n.o.s. (UN 1993)',
          grossWeightKg: 2640,
          volumeM3: 6,
          adr: { unNumber: '1993', class: '3', packingGroup: 'III' },
        },
      ],
      tractorPlate: 'LI-TS 1009',
      trailerPlate: 'LI-TR 2009',
      dangerousGoods: true,
    }),
    o({
      dsvOrderId: 'DSV-RD-2026-100010',
      customerRef: 'TST-A-0010',
      sender: party('Domblick Moebel Test GmbH', 'Ehrenfeldgürtel 3', '50823', 'Cologne', 'DE'),
      consignee: party('Isarland Wohnen Test GmbH', 'Lagerallee 12', '80939', 'Munich', 'DE'),
      carrier: hauliers.rhein,
      plannedPickupDate: rel,
      goods: [{ marks: 'DM 1-16', packages: 16, packing: 'pallets', nature: 'Furniture', grossWeightKg: 6400, volumeM3: 45 }],
      tractorPlate: 'K-TS 1010',
      trailerPlate: 'K-TR 2010',
    }),
  ];
}
