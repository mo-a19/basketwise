/**
 * Launch supermarkets. Delivery rules were read from the retailers' own pages in
 * December 2026 (see docs/IMPLEMENTATION_REPORT.md). `deliveryPence` is a
 * placeholder estimate, because slot prices vary. Administrators can change it.
 */
export const STORES = [
  { id: 'tesco', name: 'Tesco', loyaltyScheme: 'Clubcard', deliveryPence: 400, minimumPence: 0, smallBasketThresholdPence: 5000, smallBasketFeePence: 500 },
  // Under £50 the delivery fee is up to £7.50: the £4 estimate plus £3.50.
  { id: 'sainsburys', name: "Sainsbury's", loyaltyScheme: 'Nectar', deliveryPence: 400, minimumPence: 2500, smallBasketThresholdPence: 5000, smallBasketFeePence: 350 },
];

/** Product links may only point at the supermarket's own site. */
export const STORE_HOSTS: Record<string, string> = { tesco: 'tesco.com', sainsburys: 'sainsburys.co.uk' };

export const CATEGORIES = [
  { id: 'fruit-vegetables', name: 'Fruit & vegetables' },
  { id: 'bakery', name: 'Bakery' },
  { id: 'dairy-eggs', name: 'Dairy & eggs' },
  { id: 'meat-fish', name: 'Meat & fish' },
  { id: 'frozen', name: 'Frozen' },
  { id: 'food-cupboard', name: 'Food cupboard' },
  { id: 'snacks-treats', name: 'Snacks & treats' },
  { id: 'drinks', name: 'Drinks' },
  { id: 'household', name: 'Household' },
  { id: 'baby-toddler', name: 'Baby & toddler' },
  { id: 'pets', name: 'Pets' },
  { id: 'health-beauty', name: 'Health & beauty' },
].map((c, sortOrder) => ({ ...c, sortOrder }));
