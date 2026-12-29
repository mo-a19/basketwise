import type { OptimiseResult, PackSize, Promotion, UnitPrice } from '@basketwise/core';

export type { OptimiseResult };

export interface Store {
  id: string;
  name: string;
  loyaltyScheme: string | null;
  deliveryPence: number;
  minimumPence: number;
  smallBasketThresholdPence: number;
  smallBasketFeePence: number;
  enabled: boolean;
}
export interface Category {
  id: string;
  name: string;
  productCount: number;
}
export interface Catalogue {
  stores: Store[];
  categories: Category[];
  demo: boolean;
  aiList: boolean;
  staleAfterHours: number;
}
export interface User {
  id: string;
  email: string;
  name: string;
  role: 'shopper' | 'admin';
  loyaltyStoreIds: string[];
}
export interface Product {
  id: string;
  name: string;
  brand: string | null;
  ownLabel: boolean;
  description: string | null;
  gtin: string | null;
  categoryId: string | null;
  imageUrl: string | null;
  size: PackSize | null;
}
export interface Offer {
  listingId: string;
  storeId: string;
  storeName: string;
  name: string;
  tier: 'exact' | 'equivalent' | 'similar';
  confidence: number;
  pricePence: number;
  bestPence: number;
  loyaltyPence: number;
  unitPrice: UnitPrice | null;
  promotions: Promotion[];
  available: boolean;
  stale: boolean;
  checkedAt: string;
  url: string | null;
}
export interface SearchItem extends Product {
  offers: Offer[];
  cheapest: { storeId: string; pence: number; unitPrice: UnitPrice | null } | null;
}
export interface SearchPage {
  items: SearchItem[];
  total: number;
  capped: boolean;
  page: number;
  perPage: number;
}
export interface ProductDetail extends Product {
  offers: Offer[];
  similar: Offer[];
  history: { storeId: string; pricePence: number; available: boolean; recordedAt: string }[];
}
export interface ListSummary {
  id: string;
  name: string;
  updatedAt: string;
  itemCount: number;
}
export interface SavedList {
  id: string;
  name: string;
  updatedAt: string;
  items: { quantity: number; product: Product }[];
}
export interface Settings {
  loyaltyStoreIds: string[];
  allowEquivalents: boolean;
  delivery: boolean;
  maxStores: number;
}
export interface Optimised {
  id?: string;
  result: OptimiseResult;
  pricedAt: string;
}
