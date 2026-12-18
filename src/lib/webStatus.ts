"use client";

import { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { getStoresCached } from '@/lib/storesCache';
import { availableQty, isOffOnWeb, WEB_MIN_STOCK } from '@/lib/webOff';

// Dibagi ke semua kartu produk supaya hanya satu query per kunjungan (disegarkan tiap 1 menit).
let hiddenCache: { at: number; ids: Promise<Set<string>> } | null = null;
function loadHidden() {
  if (!hiddenCache || Date.now() - hiddenCache.at > 60_000) {
    hiddenCache = {
      at: Date.now(),
      ids: getDocs(query(collection(db, 'products'), where('webHidden', '==', true)))
        .then((s) => new Set(s.docs.map((d) => d.id)))
        .catch(() => new Set<string>()),
    };
  }
  return hiddenCache.ids;
}

export function useHiddenProducts(): Set<string> {
  const [ids, setIds] = useState<Set<string>>(() => new Set());
  useEffect(() => { loadHidden().then(setIds); }, []);
  return ids;
}

/** Boleh masuk keranjang? Kalau status tidak bisa dibaca, biarkan lewat: checkout memeriksa lagi di server. */
export async function canAddToCart(productId: string, color: string, preorder: boolean): Promise<boolean> {
  try {
    const [config, snap] = await Promise.all([getDoc(doc(db, 'settings', 'global_config')), getDoc(doc(db, 'products', productId))]);
    if (isOffOnWeb(snap.data(), color)) return false;
    if (preorder || !config.data()?.isLive) return true;
    const stores = await getStoresCached();
    return availableQty(snap.data(), stores.map((s) => s.id), color) >= WEB_MIN_STOCK;
  } catch {
    return true;
  }
}
