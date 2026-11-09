import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface ViewedItem {
  _id: string;
  name: string;
  slug: string;
  price: number;
  originalPrice?: number;
  imageUrl: string;
  category?: string;
  status: string;
  variants: any[];
}

interface RecentlyViewedState {
  items: ViewedItem[];
  addViewedItem: (item: ViewedItem) => void;
  clearViewed: () => void;
}

export const useRecentlyViewedStore = create<RecentlyViewedState>()(
  persist(
    (set, get) => ({
      items: [],
      addViewedItem: (item) => {
        const currentItems = get().items;
        // Filter duplikat agar produk yang sama tidak muncul berkali-kali
        const filtered = currentItems.filter((i) => i._id !== item._id);
        // Taruh di index teratas, batasi histori maksimal 10 produk agar tidak berat
        set({ items: [item, ...filtered].slice(0, 10) });
      },
      clearViewed: () => set({ items: [] }),
    }),
    { name: 'bose-recently-viewed' }
  )
);