import { checkDigit, normaliseGtin, parseSize, type Promotion } from '@basketwise/core';
import type { AdapterItem, StoreAdapter } from './types.ts';

/**
 * DEMO DATA. Every price, barcode and offer here is invented for development.
 * Production refuses to start with this source (see env.ts).
 */
interface Side {
  name: string;
  price: number;
  offers?: Promotion[];
  unavailable?: boolean;
  noGtin?: boolean;
}
interface Row {
  category: string;
  /** Null means the supermarket's own label. */
  brand: string | null;
  tesco?: Side;
  sainsburys?: Side;
}
type Extra = { t?: Partial<Side>; s?: Partial<Side> };

const pounds = (p: number) => `£${(p / 100).toFixed(2)}`;
const club = (pricePence: number): Promotion => ({ kind: 'price', pricePence, loyaltyOnly: true, label: `Clubcard Price ${pounds(pricePence)}` });
const nectar = (pricePence: number): Promotion => ({ kind: 'price', pricePence, loyaltyOnly: true, label: `Nectar Price ${pounds(pricePence)}` });
const multi = (quantity: number, totalPence: number): Promotion => ({
  kind: 'multibuy', quantity, totalPence, loyaltyOnly: false, label: `${quantity} for ${pounds(totalPence)}`,
});

const row = (category: string, brand: string | null, what: string, tesco: number | null, sains: number | null, extra: Extra = {}): Row => ({
  category,
  brand,
  ...(tesco !== null && { tesco: { name: `${brand ?? 'Tesco'} ${what}`, price: tesco, ...extra.t } }),
  ...(sains !== null && { sainsburys: { name: `${brand ?? "Sainsbury's"} ${what}`, price: sains, ...extra.s } }),
});

export const DEMO_ROWS: Row[] = [
  row('dairy-eggs', null, 'British Semi Skimmed Milk 2.272L', 165, 165),
  row('dairy-eggs', null, 'British Whole Milk 2.272L', 165, 170),
  row('dairy-eggs', null, 'British Skimmed Milk 1.136L', 120, 115),
  row('dairy-eggs', null, 'Free Range Medium Eggs 12 Pack', 315, 299),
  row('dairy-eggs', null, 'Mature Cheddar Cheese 400g', 349, 365),
  row('dairy-eggs', null, 'Salted Butter 250g', 199, 189),
  row('dairy-eggs', 'Lurpak', 'Slightly Salted Spreadable 500g', 475, 500, { t: { offers: [club(375)] } }),
  row('dairy-eggs', 'Cathedral City', 'Mature Cheddar 350g', 425, 400, { s: { offers: [nectar(300)] } }),
  row('dairy-eggs', 'Müller', 'Corner Strawberry Yogurt 6 x 124g', 350, 325),
  row('bakery', null, 'Medium Sliced White Bread 800g', 75, 75),
  row('bakery', null, 'Plain Bagels 5 Pack', 110, 125),
  row('bakery', 'Warburtons', 'Toastie Thick Sliced White Bread 800g', 145, 140),
  // Same product, worded differently and without a barcode on one side.
  {
    category: 'bakery', brand: 'Hovis',
    tesco: { name: 'Hovis Wholemeal Medium Bread 800g', price: 140 },
    sainsburys: { name: 'Hovis Medium Wholemeal Bread 800g', price: 135, noGtin: true },
  },
  row('fruit-vegetables', null, 'Bananas 5 Pack', 90, 85),
  row('fruit-vegetables', null, 'Royal Gala Apples 6 Pack', 165, 175),
  row('fruit-vegetables', null, 'Cherry Tomatoes 330g', 95, 99),
  row('fruit-vegetables', null, 'Broccoli 350g', 82, 80),
  row('fruit-vegetables', null, 'British Carrots 1kg', 69, 65),
  row('fruit-vegetables', null, 'Maris Piper Potatoes 2kg', 175, 180),
  row('meat-fish', null, 'British Chicken Breast Fillets 650g', 485, 499),
  row('meat-fish', null, 'Lean Beef Steak Mince 500g', 449, 435),
  row('meat-fish', null, 'Smoked Back Bacon 300g', 235, 240),
  row('meat-fish', 'Richmond', 'Thick Pork Sausages 410g', 300, 275, { t: { offers: [club(225)] } }),
  row('food-cupboard', 'Heinz', 'Baked Beans in Tomato Sauce 415g', 140, 130),
  row('food-cupboard', 'Heinz', 'Baked Beans in Tomato Sauce 4 x 415g', 410, 430, { t: { offers: [club(330)] } }),
  row('food-cupboard', 'Branston', 'Baked Beans in Tomato Sauce 410g', 95, 100, { t: { offers: [multi(3, 240)] } }),
  row('food-cupboard', null, 'Baked Beans in Tomato Sauce 400g', 42, 45),
  row('food-cupboard', null, 'Penne Pasta 500g', 75, 75),
  row('food-cupboard', null, 'Basmati Rice 1kg', 185, 195),
  row('food-cupboard', null, 'Chopped Tomatoes 400g', 47, 45),
  row('food-cupboard', null, 'Plain Flour 1.5kg', 85, 80),
  row('food-cupboard', "Kellogg's", 'Corn Flakes 500g', 260, 250, { s: { offers: [multi(2, 400)] } }),
  row('food-cupboard', 'Weetabix', 'Cereal 24 Pack', 325, 335),
  row('food-cupboard', 'Napolina', 'Olive Oil 500ml', 650, 625, { t: { offers: [club(500)] } }),
  // Close wording and no barcodes: should land in the review queue.
  {
    category: 'food-cupboard', brand: 'Heinz',
    tesco: { name: 'Heinz Tomato Ketchup 460g', price: 330, noGtin: true },
    sainsburys: { name: 'Heinz Squeezy Tomato Ketchup 460g', price: 315, noGtin: true },
  },
  row('frozen', 'Birds Eye', 'Garden Peas 800g', 300, 290, { s: { offers: [nectar(220)] } }),
  row('frozen', 'McCain', 'Home Chips Straight Cut 1.4kg', 425, 450),
  row('frozen', null, 'Fish Fingers 10 Pack', 160, 155),
  row('snacks-treats', 'Cadbury', 'Dairy Milk Chocolate Bar 180g', 275, 275, { t: { offers: [multi(2, 400)] } }),
  row('snacks-treats', 'Walkers', 'Ready Salted Crisps 6 x 25g', 215, 225, { s: { offers: [nectar(165)] } }),
  row('snacks-treats', "McVitie's", 'Digestive Biscuits 360g', 185, 180),
  row('drinks', 'Yorkshire Tea', 'Tea Bags 160 Pack', 575, 550, { t: { offers: [club(450)] } }),
  row('drinks', 'Nescafé', 'Gold Blend Instant Coffee 200g', 850, 800, { s: { unavailable: true } }),
  row('drinks', 'Coca-Cola', 'Zero Sugar 2L', 215, 210, { t: { offers: [multi(2, 350)] } }),
  row('drinks', null, 'Smooth Orange Juice 1L', 145, 140),
  row('household', 'Fairy', 'Original Washing Up Liquid 654ml', 220, 200),
  row('household', 'Andrex', 'Classic Clean Toilet Tissue 9 Rolls', 625, 650, { t: { offers: [club(500)] } }),
  row('household', 'Persil', 'Bio Laundry Capsules 38 Pack', 1100, 1050, { s: { offers: [nectar(800)] } }),
  row('health-beauty', 'Colgate', 'Total Original Toothpaste 125ml', 450, 400),
  row('pets', 'Felix', 'As Good As It Looks Cat Food 12 x 85g', 525, 500, { t: { offers: [club(425)] } }),
  // Sold at one supermarket only.
  row('snacks-treats', 'Tyrrells', 'Lightly Sea Salted Crisps 150g', 240, null),
  row('food-cupboard', null, 'Wholemeal Fusilli Pasta 500g', null, 90),
];

/** Intended to stay clear of real product codes: 199 is not a prefix we have seen issued. */
function demoGtin(index: number): string {
  const body = `199${String(index).padStart(9, '0')}`;
  return body + checkDigit(body);
}

export class DemoAdapter implements StoreAdapter {
  readonly source = 'demo';
  constructor(readonly storeId: 'tesco' | 'sainsburys') {}

  async *fetchListings(): AsyncIterable<AdapterItem> {
    const ownBrand = this.storeId === 'tesco' ? 'Tesco' : "Sainsbury's";
    for (const [i, r] of DEMO_ROWS.entries()) {
      const side = r[this.storeId];
      if (!side) continue;
      yield {
        ok: true,
        listing: {
          externalId: `demo-${i + 1}`,
          name: side.name,
          brand: r.brand ?? ownBrand,
          ownLabel: r.brand === null,
          gtin: r.brand && !side.noGtin ? normaliseGtin(demoGtin(i + 1)) : null,
          size: parseSize(side.name),
          categoryId: r.category,
          url: null,
          imageUrl: null,
          pricePence: side.price,
          available: !side.unavailable,
          priceCheckedAt: new Date(),
          promotions: side.offers ?? [],
        },
      };
    }
  }
}
