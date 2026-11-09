import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { auth, db } from '@/lib/firebase';
import { doc, setDoc } from 'firebase/firestore';

export interface CartItem {
  id: string;
  name: string;
  price: number;
  image: string;
  quantity: number;
  color?: string;
  bundleTitle?: string; // set when item was added as part of a bundle deal
}

interface CartState {
  cart: CartItem[];
  isOpen: boolean; 
  toggleCart: () => void;
  setCart: (cart: CartItem[]) => void; // Fungsi untuk load dari Cloud
  addToCart: (item: CartItem) => void;
  removeFromCart: (id: string) => void;
  updateQuantity: (id: string, quantity: number) => void; 
  clearCart: () => void;
  syncToFirebase: (newCart: CartItem[]) => void; // Fungsi nembak ke Cloud
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      cart: [],
      isOpen: false, 
      
      toggleCart: () => set((state) => ({ isOpen: !state.isOpen })),
      
      setCart: (cart) => set({ cart }),

      syncToFirebase: (newCart) => {
        const user = auth.currentUser;
        if (user) {
          const payload: Record<string, any> = { cart: newCart };
          if (newCart.length > 0) payload.lastCartActivity = new Date().toISOString();
          setDoc(doc(db, 'user_data', user.uid), payload, { merge: true })
            .catch(err => console.error("Gagal sync cart ke cloud:", err));
        }
      },

      addToCart: (item) => {
        const currentCart = get().cart;
        const existingItem = currentCart.find((i) => i.id === item.id);
        let newCart;

        if (existingItem) {
          newCart = currentCart.map((i) => 
            i.id === item.id ? { ...i, quantity: i.quantity + (item.quantity || 1) } : i
          );
        } else {
          newCart = [...currentCart, { ...item, quantity: item.quantity || 1 }];
        }

        set({ cart: newCart });
        get().syncToFirebase(newCart); // Sync background
      },

      removeFromCart: (id) => {
        const newCart = get().cart.filter((item) => item.id !== id);
        set({ cart: newCart });
        get().syncToFirebase(newCart);
      },

      updateQuantity: (id, quantity) => {
        const newCart = get().cart.map((item) => 
          item.id === id ? { ...item, quantity: Math.max(1, quantity) } : item
        );
        set({ cart: newCart });
        get().syncToFirebase(newCart);
      },

      clearCart: () => {
        set({ cart: [] });
        get().syncToFirebase([]);
      },
    }),
    { name: 'bose-cart-storage' }
  )
);