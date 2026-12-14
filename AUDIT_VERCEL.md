# Tugas: audit dan efisiensi bose.id (tagihan Vercel)

Balas pakai bahasa Indonesia santai.

## Latar belakang (dicek 14 Des 2026)

- Tim Vercel `rizals-projects-a039ed1a`, project `bose-id`.
- Request lewat jatah 1 juta, jadi CDN naik otomatis ke Flat Rate 10M (+$20/bulan, di luar Pro $20).
- Request 30 hari: total tim 1,29 juta, `bose-id` 1,14 juta (career-connect 105 ribu, penawaran-app 42 ribu).
- Path terbesar di `bose-id` (30 hari):

| Path | Request |
|---|---|
| `/shop` | 209 ribu |
| `/` | 44 ribu |
| `/service` | 43 ribu |
| `/warranty` | 33 ribu |
| `/bose-logo.png` | 27 ribu |
| `/login` | 25 ribu |
| `/stores` | 25 ribu |
| `/api/site-content` | 24 ribu |
| `/bose-favicon.png` | 20 ribu |
| `/api/accurate/sync-stock` | 12 ribu |

- `/shop` (7 hari): 39.893 request, **35.487 (89%) adalah prefetch** Next `<Link>` (`text/x-component`).
- Seluruh project (3 hari): sekitar 46% request adalah prefetch.
- Pengunjung kebanyakan dari Indonesia, lebih ramai di hari kerja, bot sekitar 10%. Bukan serangan.

## Dugaan penyebab utama (verifikasi dulu)

Header dan Footer sudah `prefetch={false}`. Link kategori belum:
- `src/components/ShopLayout.tsx` (tab kategori dan sidebar filter)
- link kategori di beranda: `src/app/page.tsx`, `src/components/home/`
- `src/components/CategoryNav.tsx`, `src/components/ProductCard.tsx`

## Yang dikerjakan, urut prioritas

1. **Turunkan request** sampai aman di bawah 1 juta per bulan.
   - Matikan prefetch di link yang tidak perlu.
   - Cek kenapa `/bose-logo.png` dan `/bose-favicon.png` diminta sebanyak itu (header cache).
   - Cek apakah `/api/site-content` bisa di-cache di CDN, dan siapa yang memanggil `/api/accurate/sync-stock`.
   - Cek kenapa `/login`, `/service`, `/warranty` setinggi itu.
   - Cek polling dan timer yang memanggil server.
2. **Biaya lain:** Build CPU, Observability Events, Function, optimasi gambar, Fast Origin Transfer.
3. **Kecepatan:** ukuran gambar, bundle JS, halaman yang bisa statis atau ISR.
4. **Bug dan keamanan:** laporkan saja dulu, jangan diubah tanpa persetujuan.

## Aturan

- Baca `LANJUTAN.md` dan `AGENTS.md` dulu.
- **Audit dulu, laporkan temuan dan rencananya, tunggu disetujui, baru ubah kode.**
- **Jangan deploy, jangan push ke GitHub, jangan ubah paket atau setting Vercel** tanpa izin. Paket CDN jangan diturunkan.
- Folder ini punya perubahan yang belum di-commit dan mungkin belum live. Sebelum deploy, bandingkan file lokal dengan deploy yang live (lihat `LANJUTAN.md`).
- Jangan hapus fitur atau ubah tampilan.
- Jangan tampilkan isi `.env`.
- Setelah perubahan: `npx tsc --noEmit`, lalu cek toko, kategori, produk, keranjang, dan checkout di desktop dan HP.

## Cara mengukur

Jalankan satu per satu (kalau paralel sering timeout):

```bash
vercel metrics vercel.request.count --scope rizals-projects-a039ed1a --project bose-id \
  --since 7d -g 1d --group-by request_path --limit 25
vercel metrics vercel.request.count --scope rizals-projects-a039ed1a --project bose-id \
  --since 7d -g 1d -f "request_path eq '/shop'" --group-by is_prefetch_request
vercel usage --scope rizals-projects-a039ed1a --group-by project
```

Catat angka sebelum perubahan, lalu bandingkan 2–3 hari sesudah deploy.
