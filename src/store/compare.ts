import { create } from 'zustand';

export interface CompareProduct {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  image: string;
  slug: string;
  category?: string;
  filterFeatures?: { title: string }[];
  miniFeatures?: { title: string; subtitle?: string }[];
}

interface CompareState {
  items: CompareProduct[];
  isOpen: boolean;
  addItem: (product: CompareProduct) => void;
  removeItem: (id: string) => void;
  toggle: (product: CompareProduct) => void;
  clearAll: () => void;
  openPanel: () => void;
  closePanel: () => void;
}

export const useCompareStore = create<CompareState>((set, get) => ({
  items: [],
  isOpen: false,

  addItem: (product) => {
    const { items } = get();
    if (items.length >= 3 || items.find(i => i.id === product.id)) return;
    set({ items: [...items, product], isOpen: true });
  },

  removeItem: (id) => {
    const newItems = get().items.filter(i => i.id !== id);
    set({ items: newItems, isOpen: newItems.length > 0 });
  },

  toggle: (product) => {
    const { items } = get();
    if (items.find(i => i.id === product.id)) {
      get().removeItem(product.id);
    } else {
      get().addItem(product);
    }
  },

  clearAll: () => set({ items: [], isOpen: false }),
  openPanel: () => set({ isOpen: true }),
  closePanel: () => set({ isOpen: false }),
}));
