// src/types/index.ts

export interface ProductVariant {
  colorName: string;
  colorHex: string;
  imageUrls: string[];
}

export interface Product {
  _id: string;
  name: string;
  slug: string;
  price: number;
  originalPrice?: number;
  promoEndDate?: string;
  longDescriptions?: any[];
  imageUrl: string;
  images?: string[]; // Fallback gambar hover
  category?: string; // Kategori legacy
  status: 'in-stock' | 'preorder' | 'out-of-stock';
  variants: ProductVariant[];
  filterFeatures?: string[];
  filterActivity?: string[];
  isNewItem?: boolean;
  cardHighlight?: string; // Teks strip abu-abu di kartu produk (dari Sanity)
  cardTags?: string[];    // Label manual: best | pick | hot
}

export interface StoreLocation {
  id: string;
  name: string;
  type: 'MAIN' | 'BRANCH';
  address: string;
  mapsLink?: string;
}

export interface OrderItem {
  id: string;
  productId: string;
  name: string;
  color: string;
  price: number;
  quantity: number;
  image: string;
  serialNumbers?: string[]; // Menyimpan SN yang di-scan
  isDent?: boolean; // Menandai jika ada retur dent
  dentNotes?: string; // Catatan dent
}
export interface PromoData {
  code: string;
  discountType: 'percentage' | 'fixed' | 'freeShipping';
  discountValue: number;
  maxDiscount: number;
  minPurchase: number;
  usageLimit: number;
  usedCount: number;
  applicableTo: 'ONLINE' | 'OFFLINE' | 'BOTH';
  targetTier: 'ALL' | 'SILVER' | 'PLATINUM';
  isActive: boolean;
}