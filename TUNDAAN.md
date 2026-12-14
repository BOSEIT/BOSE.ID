# Daftar tundaan dari audit 14 Des 2026

Untuk sesi berikutnya. Semua di bawah ini **sengaja belum diubah**. Nomor baris sesuai kondisi 14 Des; cek ulang sebelum mengedit.

## Aturan kerja

- Deploy hanya kalau Rizal minta. Commit lokal saja, jangan push.
- `bose-store/.env.local` berisi kunci Midtrans **production** dan database **live**. Jangan bikin transaksi uji pakai kunci ini; pakai sandbox atau emulator.
- Sering ada sesi lain yang mengerjakan folder yang sama. Sebelum mulai: cek `git status`, sesi aktif, dan bandingkan file lokal dengan deploy live. Pakai `git worktree` kalau ada yang sedang kerja.
- 14 Des 11.12 muncul `src/lib/warrantyTerms.ts` (belum di-commit, bukan bagian audit ini). Jangan ikut di-commit atau dihapus.
- Ikuti `AGENTS.md`: baca dokumen Next di `node_modules/next/dist/docs/` sebelum menulis kode.

---

## A. Keamanan bose.id (folder `bose-store`)

Temuan dari membaca kode dan rules live. Belum dicoba dieksploit.

### A1. Potongan tagihan dari browser — KRITIS, mudah diperbaiki
- **Di mana:** `src/app/api/checkout/route.ts` baris 106 (diambil dari body), 212–213 (jadi item minus), 252 (mengurangi `grossAmount`).
- **Risiko:** siapa pun bisa mengirim `splitCashDeduction` sebesar hampir total belanja.
- **Perbaikan:** buang field itu dan perhitungannya. Checkout web dan POS tidak mengirimnya (POS mengirim `splitCashAmount: 0`, field lain).
- **Tes:** request dengan `splitCashDeduction` tidak mengubah total; checkout biasa dan POS tetap jalan.

### A2. Ongkir dipercaya dari browser — TINGGI
- **Di mana:** `api/checkout/route.ts` baris 186–188, 202, 206, 252. Sumber di `src/app/checkout/page.tsx` sekitar baris 112 (subsidi).
- **Risiko:** ongkir bisa dikirim 0.
- **Perbaikan:** server menghitung ulang ongkir (logika `api/shipping`) dan subsidinya; nilai dari browser hanya dipakai untuk memilih layanan.
- **Hati-hati:** kalau beda pembulatan atau kurir gagal dijawab, pesanan sah bisa ditolak. Tes beberapa kota, dengan dan tanpa subsidi.

### A3. Webhook tidak mencocokkan nominal — KRITIS, perlu desain
- **Di mana:** order ditulis browser (`checkout/page.tsx` baris 561, `addDoc` ke `orders`); `api/webhook/midtrans/route.ts` memeriksa tanda tangan (baris 15–17) tapi tidak membandingkan `gross_amount` dengan isi order.
- **Risiko:** bayar nominal kecil, isi order barang mahal dengan `orderId` yang sama.
- **Perbaikan:** `api/checkout` menyimpan catatan resmi (total + item) yang hanya bisa ditulis server; webhook mencocokkan dengannya. Lebih bersih lagi: order dibuat di server, bukan di browser. Yang tidak cocok **ditandai untuk dicek**, jangan dibuang.
- **Perhatikan:** `api/admin/orders/reconcile-payment` juga menandai lunas, beri pemeriksaan yang sama.

### A4. Bose Points bisa diisi sendiri — TINGGI, jangan hanya ubah rules
- **Di mana:** `firestore.rules` baris 54–55 (pemilik boleh mengubah field selain daftar terlarang, `bosePoints` tidak ada di daftar). Server menerima `pointsUsed` sesuai saldo itu (`api/checkout` baris 225–244) walau tombolnya sudah dimatikan (`POINTS_REDEEM_ENABLED`).
- **Browser masih menulis poin:** `checkout/page.tsx` 586, 624, 645; `admin9726/pos/page.tsx` 446, 504, 524. Mengunci rules dulu akan membuat keduanya error.
- **Urutan:** (1) pindahkan potong/kembalikan poin ke server, (2) deploy Vercel, (3) baru tambahkan `bosePoints` ke daftar terlarang di rules dan deploy rules.
- **Sekalian:** ini juga membereskan poin POS yang gagal untuk role selain Superadmin.

### A5. Tier dan ID pengguna untuk promo dari browser — SEDANG
- **Di mana:** `src/lib/promoValidation.ts` baris 34 (batas pakai per akun hanya dicek kalau `userId` dikirim), 54–57 (promo khusus tier memakai `userTier` kiriman); dipanggil dari `api/promo` dan `api/checkout`.
- **Risiko:** promo khusus tier bisa dipakai siapa saja; batas per akun bisa dilewati dengan tidak mengirim `userId`.
- **Perbaikan:** `userId` diambil dari token Firebase, tier dihitung di server.

### A6. Draft Sanity terbuka untuk umum — SEDANG
- **Di mana:** `src/lib/sanityServer.ts` baris 70 (`?preview=1|draft` memakai token draft); `api/draft-mode/enable/route.ts` tanpa rahasia.
- **Risiko:** produk atau harga yang belum dipublish bisa dilihat.
- **Perbaikan:** hapus jalur `?preview=` tanpa verifikasi, beri rahasia pada route enable.
- **Hati-hati:** Sanity Studio memakainya (`bose/sanity.config.ts` baris 38, `bose/components/DraftPreviewPane.tsx` sekitar 130–138). Studio harus ikut diubah dan di-deploy, kalau tidak preview mati.
- **Bonus:** setelah ini halaman publik bisa dibuat ISR (lihat D1).

### A7. Pencarian tiket servis — SEDANG
- **Di mana:** `api/service/lookup/route.ts`: mode `pin` (baris 96) tanpa batas percobaan; `email` (133), `phone` (155), `serial` (178), `check_duplicate` (203) mengembalikan daftar tiket ke siapa saja.
- **Perbaikan:** batas percobaan per IP (longgar, supaya salah ketik tidak terblokir; memori per instance saja tidak cukup); batasi isi balasan mode email/HP/serial.
- **Hati-hati:** dipakai halaman `/service` dan `/breville/service`.

### A8. Route lama tanpa pengaman — RENDAH
- `api/webhook/route.ts`: menulis status order di Sanity tanpa cek tanda tangan (1 hit dalam 30 hari).
- `api/core-charge/route.ts`: charge Midtrans publik ke URL sandbox, tidak dipakai UI.
- **Perbaikan:** pastikan dashboard Midtrans menunjuk `/api/webhook/midtrans`, lalu hapus keduanya.
- `api/service/reserve-ticket-id`: publik, penghitung nomor tiket bisa dihabiskan (maks 50 per panggilan).

### A9. Sisa audit 12 Nov
- Role `CASHIER` ada di UI tapi tidak di `isStaff()` (`firestore.rules` baris 28–34).
- `/admin9726/register` masih publik (akun baru berstatus pending).

---

## B. Bug bose.id

### B1. Index Firestore kurang — cron batal otomatis gagal tiap hari
- `api/cron/cancel-unpaid-orders` (baris 142–143): butuh index `orders` (`status`, `createdAt`).
- `api/admin/orders/reconcile-payment` GET (baris 206–208): butuh index `order_audit_log` (`orderId`, `timestamp` desc). 44 error dalam 7 hari.
- **Perbaikan:** tambahkan ke `firestore.indexes.json`, deploy index saja.
- **Hati-hati:** bandingkan dulu dengan index live supaya tidak ada yang terhapus. Begitu cron jalan, email pengingat 24 jam dan pembatalan 48 jam **hidup lagi**: cek order `PENDING` lama dulu dan kabari Rizal.

### B2. Halaman sukses bisa mendahului webhook
- `app/success/page.tsx` baris 34–42 memanggil `api/verify-payment`, yang menandai `PAID` (baris 32). Webhook lalu menganggap sudah diproses (`webhook/midtrans` baris 45–46) sehingga potong stok, email, poin, dan unit pelanggan terlewat.
- **Perbaikan:** `verify-payment` jangan mengubah status (cukup baca), atau jalankan proses yang sama dengan webhook lewat satu fungsi bersama yang idempoten.
- Order 26 Okt berpola ini (status maju tanpa `webhookProcessed`), bisa juga diubah manual. Cek.

### B3. Lain-lain
- `api/cron/serial-sync`: 2 error 500 dalam 7 hari, pesan log kosong, belum ditelusuri.
- Rules live beda 1 blok dari repo (`sparepart_po`): live `read, write: isAdmin()`, repo `read: isStaff()`. Deploy rules akan membawa versi repo.

---

## C. penawaran-app (`/home/fahrezy/Kantor-Project/penawaran-app`)

Sudah live 14 Des: tanda tangan ditutup, prefetch mati, hapus jadwal ganda tidak error (commit `43b5ff4`).

### C1. Belum dites
- Tanda tangan muncul saat login **sales pakai PIN** dan lewat **Penawaran di admin bose.id**. Yang sudah dites: tampilan admin (PRO dan CE) dan URL berkunci tanpa login.
- Link berkunci berlaku ±24 jam; tab yang dibuka lebih lama perlu dimuat ulang.

### C2. "Harus login" muncul sebagai error 500 — RENDAH
- Badge di `src/app/admin/AdminActionCenter.tsx` (baris 77–104) memanggil server action saat tab difokus; kalau sesi habis, action melempar error. Sudah ditangkap di browser, tidak terasa oleh pemakai, hanya mengotori log.
- **Perbaikan bila mau:** action daftar badge mengembalikan kosong saat belum login, atau arahkan ke halaman PIN.

### C3. Error 502 — belum ditelusuri
- 7 hari: `ai-schedule` 4 kali (pesan log kosong), `ai-quotation` 2, `bose/items` 1, `bose/sale` 1.
- Route `bose/*` sengaja menjawab 502 saat layanan di belakangnya (mis. Accurate) gagal. Penyebab kegagalan AI belum diketahui; cek kuota kunci AI dulu.

### C4. Keamanan lain
- Tanda tangan sempat bisa diunduh publik. Tidak bisa diketahui apakah pernah diambil orang.
- Batas percobaan PIN (`src/lib/pinThrottle.ts`) disimpan di memori per instance, jadi lemah di Vercel.
- Selain tanda tangan, keamanan app ini **belum diaudit**.

---

## D. Efisiensi (opsional, tidak mendesak)

- **D1.** `/`, `/shop`, produk, `/about`, `/faq`, `/login` dirender tiap request (`cookies()` lewat `getSanityClient`, dan `searchParams`). Bisa ISR setelah A6. Mengurangi biaya Function, bukan jumlah request.
- **D2.** Klik kartu produk kini +0,3 detik (0,36 → 0,65). Opsi: prefetch hanya saat kursor/jari menyentuh link. Rizal 14 Des: tidak terlalu terasa, biarkan.
- **D3.** Font BoseText Medium dan Poppins 500 di-preload padahal jarang dipakai; 404 untuk `favicon.ico` dan `apple-touch-icon*.png`. Hematnya kecil.
- **D4.** `career-connect`: `/assets/logo-ibj.png` ±9.800 request per 30 hari, kemungkinan cache; belum dicek.
- **D5.** Bot AI dan Facebook ±6 ribu request per minggu. Memblokir bot AI adalah keputusan bisnis.

## E. Jadwal

- **±17 Des:** ukur ulang request (perintah di `AUDIT_VERCEL.md`, tambah `--all --group-by project_name` untuk total tim). Perkiraan: tim 750–800 ribu per 30 hari.
- **Sebelum 10 Jan 2027 15.00 WIB:** kalau proyeksi di bawah 1 juta, Rizal turunkan Flat Rate CDN ke jatah bawaan Pro (manual, Billing). Turun tidak otomatis.
- Admin bose.id belum diuji dengan login sesudah deploy 14 Des.
