/**
 * Illustrative photos, used when a listing has no image of its own.
 * The first rule that matches the product name wins, so put the narrow ones first.
 */
const RULES: [RegExp, string][] = [
  [/ketchup/i, 'ketchup'],
  [/baked beans/i, 'beans'],
  [/chopped tomato/i, 'chopped-tomatoes'],
  [/chocolate/i, 'chocolate'],
  [/yogh?urt/i, 'yogurt'],
  [/cheddar|cheese/i, 'cheese'],
  [/butter|lurpak|spreadable/i, 'butter'],
  [/\beggs?\b/i, 'eggs'],
  [/\bmilk\b/i, 'milk'],
  [/bagel/i, 'bagels'],
  [/bread|toastie|loaf/i, 'bread'],
  [/banana/i, 'bananas'],
  [/apple/i, 'apples'],
  [/carrot/i, 'carrots'],
  [/potato(es)?\b/i, 'potatoes'],
  [/tomato/i, 'tomatoes'],
  [/broccoli/i, 'broccoli'],
  [/chicken/i, 'chicken'],
  [/mince\b/i, 'mince'],
  [/bacon/i, 'bacon'],
  [/sausage/i, 'sausages'],
  [/fish/i, 'fish'],
  [/pasta|penne|fusilli|spaghetti/i, 'pasta'],
  [/\brice\b/i, 'rice'],
  [/flour/i, 'flour'],
  [/olive oil/i, 'oil'],
  [/weetabix|wheat biscuits/i, 'wheat-biscuits'],
  [/corn flakes|cereal/i, 'cereal'],
  [/\bpeas\b/i, 'peas'],
  [/\bchips\b/i, 'chips'],
  [/crisps/i, 'crisps'],
  [/biscuit|digestive/i, 'biscuits'],
  [/\btea\b/i, 'tea'],
  [/coffee/i, 'coffee'],
  [/cola\b/i, 'cola'],
  [/juice/i, 'juice'],
  [/washing up/i, 'washing-up'],
  [/toilet tissue|toilet roll/i, 'toilet-tissue'],
  [/laundry/i, 'laundry'],
  [/toothpaste/i, 'toothpaste'],
  [/cat food/i, 'cat-food'],
];

const AISLES: Record<string, string> = {
  'fruit-vegetables': 'vegetables',
  bakery: 'bread',
  'dairy-eggs': 'milk',
  'meat-fish': 'chicken',
  frozen: 'peas',
  'food-cupboard': 'pasta',
  'snacks-treats': 'crisps',
  drinks: 'juice',
  household: 'washing-up',
  pets: 'cat-food',
  'health-beauty': 'toothpaste',
};

const url = (name: string) => `/photos/${name}.webp`;

export const aislePhoto = (categoryId: string | null | undefined) => url(AISLES[categoryId ?? ''] ?? 'bags');

export function productPhoto(p: { name: string; categoryId?: string | null; imageUrl?: string | null }): string {
  if (p.imageUrl) return p.imageUrl;
  const rule = RULES.find(([pattern]) => pattern.test(p.name));
  return rule ? url(rule[1]) : aislePhoto(p.categoryId);
}
