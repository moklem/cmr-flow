// Pitch order (quick task 261202-pit, user decision 2026-12-02): the delivery that is acted out in the
// pitch. Unlike the ten SPEC 19 orders this one uses a REAL shipper (A.I.R. Distillations, public address
// from its own website) and the real name of the acting driver; this is the one documented exception to
// principle 7 (CLAUDE.md). The consignee, the carrier's street, the plates and the goods are invented.
// It lives apart from `seedOrders` so the SPEC 19 order set (and the tests built on it) stays at ten.

import type { SeedOrder } from './orders';

export const PITCH_ORDER_ID = 'DSV-RD-2026-100011';

/** Label of the pitch capture link: shown on the printed QR sheet and on every record it produces. */
export const PITCH_LINK_LABEL = 'Delivery to Sarajevo';

/** The driver who acts out the delivery (printed in box 23 of the pitch CMR). */
export const PITCH_DRIVER_NAME = 'Moritz Klement';

export function pitchOrders(now: Date): SeedOrder[] {
  const sender = {
    name: 'A.I.R. Distillations',
    address: 'HtweeO, Adolf Greinerstraat 12',
    postcode: '2660',
    city: 'Antwerpen',
    countryIso2: 'BE',
  };
  const consignee = {
    name: 'Restoran Dva Jasmina d.o.o.',
    address: 'Ferhadija 10',
    postcode: '71000',
    city: 'Sarajevo',
    countryIso2: 'BA',
  };
  return [
    {
      dsvOrderId: PITCH_ORDER_ID,
      customerRef: 'AIR-2026-0011',
      sender,
      consignee,
      carrier: {
        name: 'Moritz GmbH & Co. KG',
        address: 'Industriestrasse 1',
        postcode: '80331',
        city: 'München',
        countryIso2: 'DE',
      },
      takingOverPlace: sender,
      deliveryPlace: consignee,
      plannedPickupDate: new Date(now.getTime() - 2 * 86_400_000),
      goods: [
        {
          marks: 'AIR 1-10',
          packages: 10,
          packing: 'crates',
          nature: 'Non-alcoholic drinks (bottled botanical distillates)',
          grossWeightKg: 150,
          volumeM3: 0.6,
        },
      ],
      tractorPlate: 'M-MK 1011',
      trailerPlate: 'M-MK 2011',
      dangerousGoods: false,
      consigneeAcceptsDigital: true,
      agreements: null,
      payments: { payer: 'sender', text: 'Carriage paid' },
    },
  ];
}
