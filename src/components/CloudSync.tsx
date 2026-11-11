"use client";

import { useEffect } from 'react';
import { auth, db } from '@/lib/firebase';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useCartStore } from '@/store/cart';
import { useWishlistStore } from '@/store/wishlist';
import { LOYALTY_ENABLED } from '@/lib/features';

export default function CloudSync() {
  const { setCart } = useCartStore();
  const { setWishlist } = useWishlistStore();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user && !user.isAnonymous) {
        try {
          const docRef = doc(db, 'user_data', user.uid);
          const docSnap = await getDoc(docRef);

          if (docSnap.exists()) {
            const data = docSnap.data();
            if (data.cart && Array.isArray(data.cart)) setCart(data.cart);
            if (data.wishlist && Array.isArray(data.wishlist)) setWishlist(data.wishlist);
          }

          // Kupon selamat datang untuk akun baru (sekali per sesi; server yang menentukan layak/tidaknya).
          try {
            if (LOYALTY_ENABLED && !sessionStorage.getItem('couponClaimed')) {
              const t = await user.getIdToken();
              await fetch('/api/coupons', { method: 'POST', headers: { Authorization: `Bearer ${t}` } });
              sessionStorage.setItem('couponClaimed', '1');
            }
          } catch { /* tidak mengganggu sinkron keranjang */ }

          // Link guest orders ke akun jika belum pernah dilakukan (via API — Admin SDK bypass rules)
          if (user.email) {
            const userDocSnap = await getDoc(doc(db, 'users', user.uid));
            const alreadyLinked = userDocSnap.data()?.guestOrdersLinked === true;
            if (!alreadyLinked) {
              const token = await user.getIdToken();
              await fetch('/api/link-guest-orders', {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
              });
              // Flag di-set oleh API, tapi fallback set di sini juga jika user doc ada
              if (userDocSnap.exists()) {
                await updateDoc(doc(db, 'users', user.uid), { guestOrdersLinked: true });
              }
            }

            // Sama kayak di atas tapi buat tiket servis guest (Ajukan Servis / Breville) —
            // beda flag karena beda API & scope datanya.
            const alreadyLinkedService = userDocSnap.data()?.guestServiceLinked === true;
            if (!alreadyLinkedService) {
              const token = await user.getIdToken();
              await fetch('/api/link-guest-service', {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
              });
              if (userDocSnap.exists()) {
                await updateDoc(doc(db, 'users', user.uid), { guestServiceLinked: true });
              }
            }
          }
        } catch (error) {
          console.error('Gagal memuat Cloud Sync:', error);
        }
      }
    });

    return () => unsubscribe();
  }, [setCart, setWishlist]);

  return null;
}