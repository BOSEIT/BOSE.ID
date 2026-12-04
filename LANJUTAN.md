# Serah terima — bose-store (per 2 Des 2026)

## Aturan dari Rizal
- Balas bahasa Indonesia santai. Tidak pakai GitHub: commit lokal saja, jangan push.
- Deploy hanya kalau diminta. Sebelum deploy: bandingkan sha1 file lokal dengan deploy live (`vercel api /v6/deployments/{id}/files`).
- Cek garansi: Accurate HANYA DIBACA. Retur/tukar diurus di aplikasi. (Kirim faktur web/POS yang lama boleh tetap menulis.)
- Ganti unit: saklar MATI sampai Rizal selesai membuat user guide. Jangan dinyalakan tanpa diminta.
- Pencarian jalan saat Enter, 10 data per halaman. Tampilan hitam putih; Beranda gaya "C Showroom" putih.

## 2 Des sore — Lepas Tiket dihapus, tiket yatim bisa dipegang (LIVE bose-o5ey1y5lo)
- Bug BV1126032: "Lepas Tiket" cuma menghapus teknisi tanpa mengembalikan status ke In Queue, jadi tiket yatim (tanpa teknisi, bukan di antrean) dan "Request Ambil Duluan" selalu gagal (NOT_IN_QUEUE).
- Perbaikan di `TicketProcessView.tsx`: tombol & fungsi Lepas Tiket DIHAPUS (kembali ke tahap sebelumnya lewat "Mundur"). Tiket tanpa teknisi di status selain In Queue kini punya tombol "Pegang Tiket" (tanpa ubah status, tanpa ACC).
- Tiket yatim lain di database: BS0926273 (On Check, PIK) — bisa dipegang lewat tombol baru.

## 2 Des — DOKU Service Center + rombak chatroom customer (commit lokal eb1683f)
- DOKU hanya untuk Service Center (checkout toko tetap Midtrans). Kode sudah diperkuat: bayar ganda ditandai `dokuDuplicate` (banner "Perlu refund DOKU" di Payment Monitor), overpay dicatat, webhook tanpa invoice masuk `doku_orphans`, cron `/api/cron/doku-reconcile` tiap 6 jam untuk transaksi PENDING, nama customer disanitasi (tanda kurung bikin DOKU VA gagal).
- Status: DOKU DIMATIKAN lagi di production (`DOKU_ENABLED` & `NEXT_PUBLIC_DOKU_ENABLED` = false) karena QRIS & BCA VA di dashboard DOKU masih "Updating"/pending. Customer tetap bisa "Bayar di Toko". Alur webhook -> lunas BELUM terbukti di production.
- Menyalakan lagi: set kedua flag ke true di Vercel production + deploy ulang (flag NEXT_PUBLIC dibaca saat build). Lalu tes Rp 10.000 di tiket `TESTDOKU01` (PIN 867563), cek `source: 'webhook'`, lalu HAPUS tiket tes + pesan/log + `doku_transactions`-nya, dan refund Rp 10.000 di dashboard DOKU.
- Chatroom customer (`ServiceTicketRoom.tsx`, `ServiceChatModeBar.tsx`) dirombak: header & composer ringkas, pemisah hari, bubble berkelompok dengan jam di dalam. LIVE (bose-r45j508nx), dicek di HP; belum dicek: gambar/video di chat, versi Breville (`/breville/service/...`).
- Sudut kotak di bubble itu memang aturan brand (globals.css), bukan bug.

## 1 Des — Rombak semua email, LIVE (bose-fa0e9z6fu), belum commit
- Semua email (13 route + `lib/replacementMail.ts`) pakai satu desain: `src/lib/email/layout.ts`. Bahasa Indonesia, footer Bose = PT Prima Audio Indonesia (Breville masih PT Inti Berkat Jaya).
- Gaya pilihan Rizal: putih polos, tanpa kartu/kotak berlatar, label warna, emoji, atau pemisah titik tengah.
- Dites dengan pengirim & database tiruan (37 email: penerima/BCC sama, data & link tidak hilang). Belum dilihat di Gmail/Outlook asli.
- Rollback: `dpl_4JNgyvy6vLKa4ZJiho8ysS44XS3E`. Saat deploy, bot/konsultasi di folder sudah sama dengan live.
- Terbuka: kode COA masih tampil di email invoice servis; halaman `/receipt` & `/zreport` masih menulis PT Inti Berkat Jaya.

## Sesi 30 Nov sore — Minta Staf kedaluwarsa, BELUM deploy, belum commit
- Pelanggan diam 2 hari kerja → tanda "Minta Staf" (dan eskalasi chat non-teknisi) dilepas oleh cron harian `consultation-cleanup` (03.00 UTC = 10.00 WIB). Aturan di `lib/staffRequestExpiry.ts`.
- Tetap di "Wajib Balas" bila belum dibalas staf. Tidak ada pesan ke pelanggan, tidak memberi poin KPI.

## Sesi 30 Nov sore — Tutup Tiket cepat, LIVE (bose-cohkbp0rl), belum commit
- Ticket Manager: tombol di kolom PIK & Kirim ke Cabang + menu Aksi → `QuickCloseModal.tsx` (aturan `lib/quickClose.ts`).
- Belum lunas wajib catat Cash/Transfer; DOKU menggantung & tukar unit tetap lewat Proses. Tidak kirim email/WA/ulasan. Jejak: `closeMethod`, `statusBeforeClose`.
- Opsi "Serahkan & Tutup" lama di serah massal sudah DIHAPUS (penutupan massal hanya lewat Tutup Tiket).
- (LIVE bose-p8hkuzf6h) Hitungan "chat menunggu staf" diperbaiki: semua `humanRequested` terbuka dihitung (dulu hanya yang punya `staffWaitSince` → tampil 0). Chip "Minta Staf" di Ticket Manager masih ikut menghitung `aiManagerEscalated`.

## Sesi 30 Nov sore — Area Manager, LIVE (bose-hvi32rv00), belum commit
- PIC tab After Sales tidak lagi nama teknisi; merah selalu di atas oranye; singkatan hari ditulis penuh; headline chat diringkas + lama tunggu jam kerja.
- Part telat >10 hari kerja kini juga muncul di tab After Sales (`AS_PART_UPDATE`).
- Panel baru `AreaManagerInsights.tsx` + `lib/areaManagerInsights.ts`: chat menunggu, batas 90 hari, uang tertahan, rekap mingguan & balas chat (baca semua tiket hanya saat tombol diklik).
- Hasil Push dari `tickets.managerPush` (hanya push sesudah deploy). Riwayat toleransi di `settings/area_manager.history`.
- Grafik 14 hari memang hanya berisi tiket terbuka; judul diganti, label backlog dibuang.
- Penanggung jawab masih label "After Sales" (tiket belum menyimpan nama AS).

## Sesi 30 Nov siang (lanjutan) — LIVE (bose-2vyd3ysmq), belum commit
- Menyusul (bose-aq1b71soc): daftar kiriman/siap serah maks 5 + tombol ke pencarian atas; bagian antrean check-in disembunyikan bila kosong.
- AI chat tiket: tidak bisa jawab → otomatis "Minta Staf"; >10 mnt AI ambil alih tanpa menghapus status; `staffWaitSince` = awal hitung KPI.
- KPI After Sales = waktu respons (`src/lib/staffResponseKpi.ts`, data di `tickets.staffResponses`); Team Performance & Performa CS dirombak. Data mulai dari saat deploy. Libur nasional belum dikecualikan. "Tandai Selesai" menutup permintaan tanpa poin.
- Resepsionis: "Kirim ke Toko" dicabut (tugas After Sales di Ticket Manager). Meja PIK hanya serah ke customer.
- Fix: terima kiriman cabang di meja PIK tidak lagi menimpa `location` toko asal. Tiket lama yang sudah tertimpa belum diperbaiki.
- Video panduan sudah direkam ulang (toko kini ada bagian buat tiket).

## Sesi 30 Nov siang — LIVE (deploy bose-cfxeiwqlg, belum commit)
- Meja Resepsionis: kartu "Barang Datang di Toko" + daftar Dalam Perjalanan / Siap Diserahkan (`StoreDeliveries.tsx`).
- Izin baru `branchTransit` (Paket Cabang) di User & Staf. Tanpa kunci: After Sales & Superadmin boleh, lainnya tidak.
- Video panduan: `panduan/video/*.mp4`. Sumber di `panduan/video/sumber/` (rekam `cap.mjs resep|toko`, render `render.mjs`; butuh sandbox emulator `demo-bose`, path di skrip masih mengarah ke scratchpad sesi).

## Sudah live
| Isi | Catatan |
|---|---|
| Navigasi admin baru | menu & akses satu sumber: `src/lib/adminNav.ts` (urutan mengikuti pemakai) |
| Cek garansi SN (PAI+SIM) | Info & Cetak. Data sejak Nov 2025 selesai ditarik 27 Nov + sinkron susulan |
| Alur ganti unit | `/admin9726/ganti-unit`, saklar MATI; aturan di `src/lib/replacement*.ts` |
| Faktur web ↔ faktur manual toko | `penawaran-app/src/lib/boseInvoiceMatch.ts`; 6 dari 7 tersambung |
| Hemat baca Firestore | `firestoreSaver.ts`, `archiveQuery.ts`, `serverCache.ts`, `storesCache.ts` |
| Arsip dipaginasi, cari pakai Enter | POS sengaja tetap cari langsung |

Commit terakhir: `ad1ec1f` (lokal). Rollback bose: `dpl_Fw2LsGARFjrcRJbvR6EXbBJa4tsA` (sebelum deploy 27 Nov).
Paket Firebase: Blaze. Proyek `bose-4f566`, database di asia-southeast2.

## Sesi 27 Nov siang — commit lokal, BELUM deploy
- SN pengganti "Tukar Baru": diminta saat "Selesai (Arsip)", tiket lama bisa diisi dari Arsip ("Isi SN pengganti"), cek garansi membaca `tickets.replacementSerial`.
- Admin lama putaran 1: judul seragam (`components/admin/AdminPageTitle.tsx`) + warna hiasan dibuang. Tata letak, tabel, tombol, modal, POS belum dirombak.
- Tes di sandbox emulator dengan data palsu (proyek `demo-bose`, `firebase.ts` dipatch di salinan): akses menu 5 role, POS PIN → shift → SN → cari pelanggan → bayar (Midtrans DIPALSUKAN) → QC → halaman struk, kotak masuk, balas chat, cari arsip, alur SN pengganti, `next build`. Rules Firestore yang dipakai = repo (beda sedikit dari live).

## PPN POS — sudah diperbaiki (commit lokal, BELUM deploy)
Rizal konfirmasi 27 Nov: harga barang sudah termasuk PPN. POS tidak lagi menambah 11%; subtotal struk/invoice/email = jumlah harga barang (`lib/orderAmounts.ts`). Dites di sandbox: layar, order, total shift, struk (invoice & email belum dilihat tampilannya).
Order POS lama TIDAK diubah: kalau versi live sama dengan kode lama, `totalAmount`, `taxAmount`, dan total shift lama kelebihan ±11% dan ikut terbaca di laporan. Data live belum dicek.

## Belum dicek / belum dites di live
1. Admin pakai akun asli per role: menu, **POS + cetak struk**, Ticket Manager, chat, notifikasi, Arsip + pencarian, pencarian pelanggan di POS.
2. Cek garansi: klik **Cek** lalu **Perbarui** (jalur live Penawaran → Accurate belum pernah dites dengan kunci asli).
3. Cron `/api/cron/serial-sync` (05.30 WIB, lanjut otomatis belum teruji): 28 Nov cek jam "Data s.d." sudah maju.
4. Akun pelanggan di HP: foto profil, chat servis, posisi tombol live chat, form servis di live chat.
5. Perubahan 26 Nov siang yang ikut naik (bukan dibuat sesi ini): bot "invoice hilang", halaman Cek Garansi, chat servis di akun.
6. Email ganti unit belum pernah dites kirim.

## Perlu keputusan / cek orang
- Order **BOSE-10263419** vs faktur **PP2610-00043**: pembeli beda.
- Tiket **BS1026080** (SN 085529M42250200A2, QC Ultra Earbuds 1st Gen, bertanda Garansi): SN tidak ada di 44.218 baris SN penjualan sejak Nov 2025. Cek bukti beli.
- Finance: faktur PAI klaim ganti unit (contoh XI2611-0214) berstatus Belum Lunas, apakah wajar.
- Cek tagihan di Usage and billing dan pasang budget alert.
- ±911 tiket belum ditutup (angka 26 Nov): cek tiket lama yang lupa ditutup.
- Sebelum menyalakan ganti unit: user guide, isi Email gudang, centang izin "ACC Ganti Unit Baru" & "Gudang Ganti Unit" di User & Staf. Gudang perlu akun admin.

## Pekerjaan berikutnya
1. **Ukur baca Firestore** setelah 2–3 hari kerja (mulai ±1 Des). Pembanding hari kerja sebelum perubahan: ±300–555 ribu/hari. Deploy hemat: 26 Nov 16.33 dan 27 Nov ±08.50. Sumber: Cloud Monitoring `firestore.googleapis.com/document/read_count` pakai service account di `.env.local`.
2. Kalau masih tinggi: cache sparepart di browser (934; pastikan semua jalur ubah stok memperbarui penanda), lalu rekap Dashboard/laporan (±3.874 tiket per muat), baru papan tiket.
3. Rombak admin lama putaran 2 (tata letak/tabel/tombol/modal) kalau diminta.
4. Belakangan: push DIP ke Accurate PAI (belum dites tulis; perlu sepakat dengan gudang).

## Info alur klaim (temuan)
- DIPxxxx = Pesanan Penjualan Accurate PAI ("ganti baru") → faktur PAI XI berisi SN pengganti. DO gudang dibuat di Prieds.
- Accurate: pencarian per SN yang dicoba tidak jalan, jadi SN disalin ke Firestore `serial_sales_docs`.

## Hati-hati
- `penawaran-app` tidak dilacak git dan folder lokalnya berisi fitur **INAPROC** yang belum live. Deploy Penawaran harus dari salinan bersih (versi live + file yang diubah).
- Rules Firebase live beda sedikit dari repo (baca `sparepart_po` untuk staf); belum di-deploy.
- Lokal (`npx next dev -p 3000`) memakai database LIVE; email bisa benar-benar terkirim.
- `.env.development.local` dibuat untuk uji cek garansi (mengarah ke emulator :8686 dan Penawaran lokal :3955). Hapus file itu kalau mau cek garansi di lokal membaca data live; jalur Penawaran live butuh `BOSE_LINK_SECRET` yang hanya ada di Vercel.

## 3 Des 2026 — Service Center (lokal, BELUM commit/deploy)
- AI ambil alih hanya untuk pesan < 24 jam; susulan pelanggan setelah staf balas ikut dipasangi timer.
- Invoice: nomor terbit lewat kalender di halaman invoice (kapan saja); tanggal itu dipakai cetak/laporan/XERO. Export XERO masih auto-isi tiket berbiaya tanpa nomor.
- Izin baru `summaryService` (User & Staf). Drag kanban dimatikan.
- Gaya kaca (globals.css `body[data-svc-glass]`), Proses jadi panel samping, chip fokus diringkas, 2 celah "Mundur" ditutup.
- SISA: uji di aplikasi asli (menu ⋮, dropdown, Walk-In), audit UI halaman Sparepart/Laporan/Performa/Resepsionis/Pengaturan, audit tagihan Vercel (CDN request).
- Sebelum deploy: bandingkan dengan live, repo punya perubahan lain yang belum di-commit.
- (lanjutan) Ticket Manager & Workspace: "Pilih" pindah ke menu Aksi; Workspace punya menu "Tampilan"; kolom dipersempit; tombol utama panel Proses dibesarkan. Audit halaman lain ditunda sampai dua ini beres.
- (lanjutan) Tipografi/bentuk ala iOS (Plus Jakarta Sans) di Service Center, emoji kartu Workspace dibuang. Baru dicek di replika, belum di aplikasi asli.
- (lanjutan) SLA berhenti di completedAt + rekap SLA per teknisi; baris Waiting Pricing (Admin) di Summary; kaca lebih bening; chatroom dirapikan.
- (lanjutan) SLA per teknisi dihitung sejak assignedAt; pesan sistem di chat jadi kartu berpembatas + jam. Menunggu keputusan: jam kerja vs 24 jam kalender.
- (lanjutan) Kaca ditulis ulang: popup putih bersih, panel samping bening dengan halaman belakang tetap tajam & bisa diklik (desktop).
- (lanjutan) Bug Summary: Completed+Needs Pricing (101 tiket) dulu dihitung selesai, sekarang Waiting Pricing. Panel kaca dibuat lebih tembus.
- (lanjutan) Chatroom pelanggan (ServiceTicketRoom) bergaya kaca + kartu info sistem; popup Summary menandai 'Harga belum diajukan'.

### Posisi berhenti (3 Des sore) — user: "lanjut nanti", BELUM deploy
- User sudah minta "deploy aja dulu", lalu menunda. Konfirmasi lagi sebelum deploy.
- Live: dpl_9ijMAThvLZTHiJdcx7EDJt9tkeWR (2 Des, bose-o5ey1y5lo). Belum selesai: bandingkan file lokal vs live, build percobaan, `vercel --prod`.
- 56 file belum commit, termasuk dari sesi lain (email, cron, webhook Midtrans, mail ganti unit, Minta Staf kedaluwarsa) — semuanya ikut naik.
- Menunggu keputusan: tombol "Butuh Harga" dipakai juga untuk "sudah diperbaiki, harga belakangan" → JANGAN ubah status ke Waiting Pricing begitu saja. Usul: dua tombol ("dua tombol" / "selalu tunggu ACC").
- Pending lain: cek layar asli (chatroom pelanggan, Workspace, Walk-In, kalender invoice, akses Summary teknisi); SLA jam kerja vs 24 jam; 20 tiket keluar + 78 Closed masih "Needs Pricing" (finance); Xero auto-nomor; audit UI Resepsionis/Arsip/Pengaturan/Sparepart/Performa.
- Angka Completed & % Finish di Summary akan turun ~101 tiket: kabari pembaca laporan.
- Dev server lokal port 3001 tidak membaca perubahan CSS: restart + hapus .next/dev.

## 4 Des 2026 — DEPLOY LIVE
- Live: dpl_3p5P6uXi3EqdxLTvJdcLebBqvetz (bose-2u31x61gu). Rollback: dpl_9ijMAThvLZTHiJdcx7EDJt9tkeWR (`vercel rollback`).
- Semua kerjaan Service Center 3 Des ikut naik. BELUM commit.
- Belum diuji manual di live. Pending lain sama dengan "Posisi berhenti" (kecuali deploy).

## 4 Des — Kasir toko (POS), LOKAL, belum deploy
- PIN dihapus (kasir = akun login). Tampilan kaca putih, grid produk (hero/carousel auto-geser & tema gelap dibuang).
- Diperbaiki: voucher tetap menempel di bawah minimum; poin tanpa member/negatif/melebihi total; held cart hilang saat refresh; total order = yang ditagih.
- BELUM diperbaiki: poin member gagal untuk role selain Superadmin (rules users) → perlu pindah ke server; QRIS pending tidak masuk total shift; "Simpan ke Antrean" mengembalikan poin tapi diskon tetap; tukar unit dari jalur 3DS kirim productId kosong & hanya SN pertama; /api/checkout POS menerima role staf apa pun.
- Field PIN masih ada di halaman Cabang (tidak dipakai POS lagi).
- Latar POS netral; katalog tidak menunggu sinkron stok; gagal katalog tidak mengunci layar. Sanity CORS hanya izinkan localhost:3000 (bukan 3001).
- 4 Des siang: bug POS lain diperbaiki (total shift dihitung webhook + shiftCounted; API checkout POS hanya admin / permissions.pos; tukar unit pilih SN + productId 3DS; simpan antrean kosongkan keranjang; tukar poin dimatikan lewat POINTS_REDEEM_ENABLED). isLive=true di data asli. BELUM deploy.
- Katalog POS: pakai foto per warna (dikecilkan CDN), kartu besar, font Jakarta.

## 4 Des (lanjutan) — belum deploy
- Summary: Completed kembali dihitung Completed; yang belum ditagih jadi sub-baris "Belum Ditagih".
- Teknisi: dua tombol (Cek Dulu → Waiting Pricing; Sudah Diperbaiki → Completed + Needs Pricing).
- SLA teknisi: 15 jam kerja (Sen–Jum 08.30–12.00, 13.00–17.00), field techWaitWorkMs; scripts/test-tech-sla.ts.
- Latar Service Center netral. Prefetch Link header/footer dimatikan (Vercel: /shop 24,5k dari 137k request/3 hari).
- Daftar finance: ~/Downloads/bose-belum-ditagih-2026-12-04.csv. Tidak ada kasir lama yang terblokir aturan akses POS.

## 4 Des — Tab "KPI After Sales" (Dashboard Service), belum deploy
- API /api/service/kpi (lihat: SUPERADMIN / permissions.serviceKpi; ubah: SUPERADMIN), data di service_kpi/{tahun}, template di lib/serviceKpiTemplate.ts.
- Histori Excel Jul–Okt (24 isian) BELUM ditulis: python3 -I scripts/import-kpi.py <xlsx> data.json && npx tsx --env-file=.env.local scripts/import-kpi-write.ts data.json --apply
- Excel sumber: sheet Admin Breville kolom Oktober ke depan (R4-R6) rumusnya salah rujuk.

## 4 Des sore — rating pelanggan + saran KPI (belum deploy)
- /api/service/feedback (bintang sekali setelah selesai; keluhan kapan saja; 1–2 = komplain; SUPERADMIN tandai valid/ditolak). Data service_feedback.
- Saran KPI: lib/serviceKpiSuggest.ts (SPV 3 indikator, info komplain & tunggu part). Repeat = SN sama < 90 hari.
- Histori KPI Jul–Okt SUDAH diimpor (24 isian). Frontliner 31 akun Staff Retail dilepas; receptionist dinyalakan (backup di ~/Downloads).
- Belum: standar jadwal kirim ke toko, form opname/jam unit diterima, link rating di email.
- Ruang servis pelanggan: kaca terang netral, lembar HP tidak hitam lagi, tombol biru, font Jakarta (belum deploy).
- SLA per Teknisi punya filter bulan. Keputusan user 4 Des: gudang/input fisik/training/accounting dihitung manual, TIDAK usah dibuatkan form.

## 4 Des siang — DEPLOY LIVE (ke-2)
- Live: dpl_6up24D1ToLn5ENdG9gpR6TTY2md7 (bose-k7savm368). Rollback: dpl_3p5P6uXi3EqdxLTvJdcLebBqvetz.
- Naik: kasir toko baru, KPI After Sales, rating pelanggan, ruang servis pelanggan kaca, dua tombol teknisi, SLA jam kerja, filter bulan, prefetch dimatikan.
- Belum diuji manual di live: transaksi POS (total shift lewat webhook), kirim rating, dua tombol teknisi.

## 4 Des — Pinjaman Toko (belum deploy)
- Satu No. PJ bisa banyak sparepart; Edit semua isian (opsi sesuaikan stok); form di panel samping; gaya iOS. Aksi update_note lama masih ada di API.
- Belum diuji tulis (mengubah stok asli).
- stockDeducted: sudah di-backfill (20 true, 326 false; backup ~/Downloads/backup-pinjaman-toko-2026-12-04.json). Retur/Batal data lama menanyakan tambah stok.

## 4 Des — DEPLOY LIVE (ke-3): Pinjaman Toko
- Live: dpl_HgzxSCFH9vsRibtt2GZR2X2YoLeU. Rollback: dpl_6up24D1ToLn5ENdG9gpR6TTY2md7. Uji tulis pinjaman belum dilakukan.

## 4 Des — DEPLOY ke-4: panel Pinjaman Toko lebih buram
- Live: dpl_CFU4LKjEqCbgbPdeAxa3rWJb78g9. Rollback: dpl_HgzxSCFH9vsRibtt2GZR2X2YoLeU.
