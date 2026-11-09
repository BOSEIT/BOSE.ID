import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { auth, db } from '@/lib/firebase';
import { doc, setDoc } from 'firebase/firestore';

export interface WishlistItem {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  image: string;
  subtitle?: string; 
}

interface WishlistState {
  items: WishlistItem[];
  setWishlist: (items: WishlistItem[]) => void;
  toggleWishlist: (item: WishlistItem) => void;
  removeFromWishlist: (id: string) => void;
  syncToFirebase: (newItems: WishlistItem[]) => void;
}

export const useWishlistStore = create<WishlistState>()(
  persist(
    (set, get) => ({
      items: [],
      
      setWishlist: (items) => set({ items }),

      syncToFirebase: (newItems) => {
        const user = auth.currentUser;
        if (user) {
          setDoc(doc(db, 'user_data', user.uid), { wishlist: newItems }, { merge: true })
            .catch(err => console.error("Gagal sync wishlist ke cloud:", err));
        }
      },

      toggleWishlist: (newItem) => {
        const currentItems = get().items;
        const exists = currentItems.some((item) => item.id === newItem.id);
        let newItems;

        if (exists) {
          newItems = currentItems.filter((item) => item.id !== newItem.id);
        } else {
          newItems = [...currentItems, newItem];
        }

        set({ items: newItems });
        get().syncToFirebase(newItems);
      },

      removeFromWishlist: (id) => {
        const newItems = get().items.filter((item) => item.id !== id);
        set({ items: newItems });
        get().syncToFirebase(newItems);
      },
    }),
    { name: 'bose-wishlist-storage' }
  )
);