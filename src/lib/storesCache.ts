import { collection, getDocs } from 'firebase/firestore';
import { db } from '@/lib/firebase';

/**
 * Daftar toko untuk halaman produk. Jarang berubah, jadi dipakai ulang 10 menit
 * (memori + sessionStorage) alih-alih dibaca ulang tiap buka produk. Hanya berisi
 * info toko — stok tetap dibaca langsung dari dokumen produk.
 */
const TTL = 10 * 60_000;
const KEY = 'bose-stores-v1';
type Row = { id: string; data: Record<string, unknown> };
let memory: { at: number; rows: Row[] } | null = null;

export async function getStoresCached(): Promise<Row[]> {
  if (!memory) {
    try { memory = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { memory = null; }
  }
  if (memory && Date.now() - memory.at < TTL) return memory.rows;
  const snap = await getDocs(collection(db, 'stores'));
  memory = { at: Date.now(), rows: snap.docs.map((d) => ({ id: d.id, data: d.data() })) };
  try { sessionStorage.setItem(KEY, JSON.stringify(memory)); } catch { /* penyimpanan penuh / diblokir */ }
  return memory.rows;
}
