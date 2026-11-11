"use client";

import { useState, useEffect } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, query, where, getDocs, doc, getDoc, updateDoc, setDoc, serverTimestamp, addDoc } from 'firebase/firestore';
import { onAuthStateChanged, updateProfile } from 'firebase/auth';
import { ensureSession } from '@/lib/ticketAccess';
import { useRouter } from 'next/navigation';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { SupportHero, SupportTabs, useSupportSettings } from '@/components/SupportChrome';
import { Headphones, ShieldCheck, ChevronRight, Lock, KeyRound, Wrench, ArrowRight, ArrowLeft, Package, Clock, CheckCircle2 } from 'lucide-react';
import { PremiumAlert } from '@/lib/premiumAlert';
import { normalizePhone } from '@/lib/phone';
import { createClient } from 'next-sanity';
import { NAV_QUERY } from '@/lib/navQuery';
import ServiceProductAutocomplete from '@/components/ServiceProductAutocomplete';
import { UNCLAIMED_POLICY_VERSION, unclaimedPolicyShort, unclaimedPolicyText } from '@/lib/unclaimedPolicy';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

export default function ServiceCenter() {
  const support = useSupportSettings();
  const sc = support?.serviceCenter;
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<'NEW' | 'TRACK'>('NEW');
  const [formStep, setFormStep] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [policyAccepted, setPolicyAccepted] = useState(false);
  
  // Data Form
  const [guestEmail, setGuestEmail] = useState('');
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [formData, setFormData] = useState({ productName: '', sn: '', issue: '', kelengkapan: '', unitOrigin: 'DN' as 'DN' | 'LN' });
  // Unit yang udah "di-queue" lewat tombol "+ Tambah Unit Lain" — formData di atas
  // selalu representasiin unit yang LAGI diisi sekarang (belum masuk queue).
  const [units, setUnits] = useState<{ productName: string; sn: string; issue: string; kelengkapan: string; unitOrigin: 'DN' | 'LN' }[]>([]);
  // Non-null begitu PIN/hasil create nunjuk ke lebih dari 1 tiket — ganti tampilan form
  // jadi grid kartu (dashboard), user pilih salah satu buat masuk ke ruang chatnya.
  const [batchTickets, setBatchTickets] = useState<any[] | null>(null);

  // Data Master Produk & Riwayat Unit
  const [masterProducts, setMasterProducts] = useState<any[]>([]);
  const [savedUnits, setSavedUnits] = useState<any[]>([]);
  const [selectedUnitMode, setSelectedUnitMode] = useState('NEW');

  // Tracking Data
  const [pinArray, setPinArray] = useState(new Array(6).fill(''));
  const [trackingPin, setTrackingPin] = useState('');
  const [trackEmail, setTrackEmail] = useState('');

  // Nav Data
  const [navData, setNavData] = useState<any>(null);

  useEffect(() => {
    // Tarik Navigation Sanity
    sanityClient.fetch(NAV_QUERY).then(setNavData).catch(() => {});

    // [+] HYBRID FETCH: Tarik Produk dari Sanity + Firebase, lalu gabungkan!
    const fetchHybridProducts = async () => {
      try {
        // 1. Tarik dari Sanity (Produk yang masih dijual)
        const sanityData = await sanityClient.fetch(`*[_type == "product"] { name }`);
        const sanityProducts = sanityData.map((p: any) => p.name);

        // 2. Tarik dari Firebase (Master Service Products / Produk Jadul)
        const q = query(collection(db, "service_products"), where("brand", "==", "Bose"));
        const fbSnap = await getDocs(q);
        const fbProducts = fbSnap.docs.map(d => d.data().name);

        // 3. Gabungkan dan Buang Duplikat (Kalau di Sanity ada, di Firebase ada, jadikan satu aja)
        const mergedProducts = [...sanityProducts, ...fbProducts];
        const uniqueProducts = Array.from(new Set(mergedProducts)).map(name => ({ name }));

        // 4. Urutkan sesuai abjad A-Z
        uniqueProducts.sort((a, b) => a.name.localeCompare(b.name));

        setMasterProducts(uniqueProducts);
      } catch (err) { 
        console.warn("Gagal menarik hybrid products", err); 
      }
    };
    fetchHybridProducts();

    // Cek User Login & Tarik Riwayat Perangkat
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        setGuestName(currentUser.displayName || '');
        setGuestEmail(currentUser.email || '');

        try {
          const userSnap = await getDoc(doc(db, "users", currentUser.uid));
          if (userSnap.exists()) setGuestPhone(userSnap.data().mobile || '');
        } catch (e) {
          console.warn("Gagal menarik nomor telepon profil", e);
        }

        // Tarik data perangkat yang pernah diservis user ini
        try {
          const qUnits = query(collection(db, "customer_units"), where("userId", "==", currentUser.uid));
          const snapUnits = await getDocs(qUnits);
          const unitsData = snapUnits.docs.map(d => ({id: d.id, ...d.data()}));
          setSavedUnits(unitsData);
          if (unitsData.length > 0) {
            setSelectedUnitMode(unitsData[0].id); // Otomatis pilih unit pertama
          }
        } catch (e) {
          console.warn("Gagal menarik data customer_units", e);
        }

        }
    });

    const savedPin = localStorage.getItem('saved_pin_bose');
    if (savedPin) {
      setPinArray(savedPin.split(''));
      setTrackingPin(savedPin);
    }

    return () => unsubscribe();
  }, []);

  // Otomatisasi isi form jika memilih perangkat tersimpan
  useEffect(() => {
    if (selectedUnitMode !== 'NEW') {
      const unit = savedUnits.find(u => u.id === selectedUnitMode);
      if (unit) setFormData({ ...formData, productName: unit.productName, sn: unit.sn || '' });
    } else {
      setFormData({ ...formData, productName: '', sn: '' });
    }
  }, [selectedUnitMode, savedUnits]);

  const handlePinChange = (element: any, index: number) => {
    if (isNaN(element.value)) return;
    let newPin = [...pinArray];
    newPin[index] = element.value;
    setPinArray(newPin);
    setTrackingPin(newPin.join(''));
    if (element.nextSibling && element.value !== '') element.nextSibling.focus();
  };

  const handlePinKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, index: number) => {
    if (e.key === 'Backspace' && !pinArray[index] && (e.target as any).previousSibling) {
      (e.target as any).previousSibling.focus();
    }
  };

  // Nomor tiket urut per bulan (cth BS0826001), reset otomatis tiap ganti bulan.
  // Direservasi lewat Admin SDK di server (bypass Firestore rules yang ngeblok
  // customer baca/tulis collection lain) — lihat src/app/api/service/reserve-ticket-id/route.ts.
  const reserveTicketIds = async (count: number): Promise<string[]> => {
    const res = await fetch('/api/service/reserve-ticket-id', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brand: 'Bose', count })
    });
    if (!res.ok) throw new Error('Gagal membuat nomor tiket');
    const data = await res.json();
    return data.ids as string[];
  };

  // Satu PIN dipakai bareng buat SEMUA unit dalam satu pengajuan (batch) — biar
  // pelanggan yang servis banyak barang sekaligus cukup inget 1 PIN buat lacak semuanya.
  const generatePin = () => Math.floor(100000 + Math.random() * 900000).toString();

  // Simpen unit yang lagi diisi ke antrean, lalu balik ke Step 2 buat isi unit berikutnya.
  const handleAddAnotherUnit = () => {
    if (!formData.productName) return PremiumAlert.fire({ title: 'Invalid', text: 'Pilih perangkat dari daftar', icon: 'warning' });
    if (!formData.issue.trim()) return PremiumAlert.fire({ title: 'Invalid', text: 'Isi keluhan/kerusakan dulu', icon: 'warning' });
    setUnits(prev => [...prev, formData]);
    setFormData({ productName: '', sn: '', issue: '', kelengkapan: '', unitOrigin: 'DN' });
    setSelectedUnitMode('NEW');
    setFormStep(2);
  };

  const handleRemoveQueuedUnit = (index: number) => {
    setUnits(prev => prev.filter((_, i) => i !== index));
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formStep < 3) {
      if (formStep === 1 && (!guestEmail || !guestName || !guestPhone)) return PremiumAlert.fire({ title: 'Invalid', text: 'Nama, email, dan nomor telepon wajib diisi', icon: 'warning' });

      if (formStep === 1 && guestEmail) {
        setIsSubmitting(true);
        try {
          const res = await fetch('/api/service/lookup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'check_duplicate', value: guestEmail, brand: 'Bose' }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.found) {
              const result = await PremiumAlert.fire({
                title: 'TIKET AKTIF DITEMUKAN!',
                html: `
                  <p style="font-size:11px; font-weight:700; color:#888; text-transform:uppercase; letter-spacing:1px; margin-bottom:14px;">Email ini sudah memiliki tiket aktif:</p>
                  <div style="background:#131317; color:#fff; border-radius:18px; padding:18px; text-align:left; border:1px solid rgba(255,255,255,0.1); box-shadow:0 10px 25px rgba(0,0,0,0.15); margin-bottom:12px;">
                    <div style="font-size:10px; font-weight:800; color:#aaa; letter-spacing:1.5px; text-transform:uppercase; margin-bottom:4px;">${data.ticketId}</div>
                    <div style="font-size:14px; font-weight:900; color:#fff; line-height:1.2;">${data.productName}</div>
                    <div style="font-size:11px; font-weight:700; color:#3b82f6; margin-top:8px; text-transform:uppercase; letter-spacing:1px; display:flex; items-center:center; gap:6px;">
                      <span style="display:inline-block; width:6px; height:6px; border-radius:50%; background:#3b82f6;"></span> ${data.status}
                    </div>
                  </div>
                `,
                showCancelButton: true,
                confirmButtonText: 'KIRIM PIN KE EMAIL',
                cancelButtonText: 'BUAT TIKET BARU',
                buttonsStyling: false,
                customClass: {
                  popup: 'rounded-[28px] p-6 shadow-2xl border border-gray-100 bg-white',
                  title: 'text-lg font-black uppercase tracking-tight text-[#131317] pt-2 mb-2',
                  actions: 'flex flex-row gap-3 w-full mt-4 justify-center items-center',
                  confirmButton: 'flex-1 bg-[#131317] hover:bg-black text-white py-3.5 px-3 rounded-xl font-black text-[10px] uppercase tracking-widest shadow-md transition-all active:scale-95 text-center',
                  cancelButton: 'flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 py-3.5 px-3 rounded-xl font-black text-[10px] uppercase tracking-widest transition-all active:scale-95 border border-gray-200 text-center'
                },
                reverseButtons: false,
              });
              // Buka tiket lama butuh PIN (rules nolak tanpa itu) — kirim PIN ke email
              // pemilik tiket, bukan langsung lompat ke ruang chat.
              if (result.isConfirmed) {
                await sendPinToEmail(guestEmail);
                setActiveTab('TRACK');
                return;
              }
            }
          }
        } catch {
          // Gagal cek — lanjut buat tiket baru
        } finally {
          setIsSubmitting(false);
        }
      }

      if (formStep === 2 && !formData.productName) return PremiumAlert.fire({ title: 'Invalid', text: 'Pilih perangkat dari daftar', icon: 'warning' });
      setFormStep(prev => prev + 1);
      return;
    }

    if (!policyAccepted) return PremiumAlert.fire({ title: 'Persetujuan Diperlukan', text: 'Mohon centang persetujuan ketentuan pengambilan unit terlebih dahulu.', icon: 'warning' });

    setIsSubmitting(true);
    try {
      let currentUser = user;
      // Jika Guest, SignIn Anonymously
      if (!currentUser) {
        currentUser = await ensureSession();
        await updateProfile(currentUser, { displayName: guestName });
        setUser(currentUser);
      }

      // Semua unit yang udah di-antre + unit yang lagi diisi sekarang (formData) — pengajuan
      // banyak barang sekaligus jadi tiket TERPISAH per unit, tapi berbagi 1 PIN & batchId
      // yang sama biar pelanggan cukup lacak sekali buat lihat semuanya.
      const allUnits = [...units, formData];
      const pin = generatePin();
      const batchId = `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const createdTickets: { id: string; productName: string }[] = [];
      const ticketIds = await reserveTicketIds(allUnits.length);

      for (let unitIndex = 0; unitIndex < allUnits.length; unitIndex++) {
        const unit = allUnits[unitIndex];
        const customId = ticketIds[unitIndex];

        // [+] BYPASS ERROR CUSTOMER_UNITS: Gunakan try-catch agar jika rules Firestore belum ada, tiket tetap dibuat.
        try {
          await addDoc(collection(db, "customer_units"), {
            userId: currentUser.uid,
            pin: pin,
            productName: unit.productName,
            sn: unit.sn,
            createdAt: serverTimestamp()
          });
        } catch (unitErr) {
          console.warn("Abaikan error ini. customer_units belum diatur rules nya:", unitErr);
        }

        // Simpan Tiket
        await setDoc(doc(db, "tickets", customId), {
          userId: currentUser.uid,
          userName: guestName || currentUser.displayName || 'Pelanggan',
          userEmail: guestEmail.toLowerCase(),
          phone: guestPhone ? normalizePhone(guestPhone) : '',
          productName: unit.productName,
          serialNumber: unit.sn || '-',
          issueSummary: unit.issue,
          kelengkapan: unit.kelengkapan,
          unitOrigin: unit.unitOrigin || 'DN',
          brand: 'Bose',
          unclaimedPolicyAccepted: true,
          unclaimedPolicyVersion: UNCLAIMED_POLICY_VERSION,
          unclaimedPolicyAcceptedVia: 'online_form',
          trackingPin: pin,
          batchId,
          status: 'Consultation', // [+] FIX: Masuk ke tahap Konsultasi dulu (Biar bisa ngobrol sama Front Desk)
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          totalCost: 0,
          unreadAdmin: true,
          unreadCustomer: true,
          lastMessage: "Pendaftaran Layanan Perbaikan"
        });

        // Sistem menyapa di chat room
        await addDoc(collection(db, `tickets/${customId}/messages`), {
          text: `✨ Halo ${guestName}! Laporan untuk perangkat ${unit.productName} Anda telah kami terima.\n\nSaat ini tiket Anda berada di tahap "Konsultasi". Silakan sampaikan keluhan Anda lebih detail di sini, dan tim ahli kami akan segera merespon.\n\nJika tim kami menyarankan Anda untuk mengirimkan unit fisik, silakan gunakan tombol "Kirim Perangkat" yang ada di layar atas.\n\nKetentuan: ${unclaimedPolicyShort()}`,
          senderId: 'system',
          senderName: `Bose Concierge`,
          isSystem: true,
          createdAt: serverTimestamp()
        });

        createdTickets.push({ id: customId, productName: unit.productName });
      }

      // [+] FIX: Simpan nomor HP ke profil user agar otomatis terisi di kemudian hari
      if (currentUser && guestPhone) {
        try {
          await updateDoc(doc(db, "users", currentUser.uid), { mobile: guestPhone });
        } catch (err) {
          console.warn("Gagal update profil HP", err);
        }
      }

      // Salinan tertulis buat customer — nggak di-await, gagal kirim jangan ganggu tiketnya.
      fetch('/api/send-service-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: guestEmail, ticketId: createdTickets[0].id, action: 'TICKET_CREATED', pin }),
      }).catch(err => console.warn('Gagal kirim email konfirmasi tiket:', err));

      localStorage.setItem('saved_pin_bose', pin);
      setUnits([]);

      if (createdTickets.length === 1) {
        await PremiumAlert.fire({ title: 'Tiket Berhasil Dibuat!', html: `ID Tiket: <b>${createdTickets[0].id}</b><br>PIN Tracking: <b style="font-size:24px; letter-spacing:4px;">${pin}</b><br><br><small>Simpan PIN ini. Silakan kirimkan perangkat Anda ke cabang terdekat.</small>`, icon: 'success' });
        router.push(`/service/${createdTickets[0].id}`);
      } else {
        const listHtml = createdTickets.map(t => `<div style="font-size:11px; font-weight:700; margin-top:4px;">${t.id} — ${t.productName}</div>`).join('');
        await PremiumAlert.fire({ title: `${createdTickets.length} Tiket Berhasil Dibuat!`, html: `PIN Tracking (berlaku buat semua unit): <b style="font-size:24px; letter-spacing:4px;">${pin}</b><br><br>${listHtml}<br><br><small>Simpan PIN ini. Silakan kirimkan semua perangkat ke cabang terdekat.</small>`, icon: 'success' });
        setBatchTickets(createdTickets.map(t => ({ ...t, status: 'Consultation' })));
      }

    } catch (error) {
      PremiumAlert.fire({ title: 'Error', text: 'Gagal membuat permintaan layanan. Hubungi Admin.', icon: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTrackTicket = async (e: React.FormEvent | null, forcePin?: string) => {
    if (e) e.preventDefault();

    const finalPin = forcePin || trackingPin || pinArray.join('');
    if (finalPin.length < 6) return PremiumAlert.fire({ title: 'Invalid PIN', text: 'PIN harus 6 digit angka.', icon: 'warning' });

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/service/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'pin', value: finalPin }),
      });
      const data = await res.json();

      if (!res.ok || !data.tickets || data.tickets.length === 0) {
        PremiumAlert.fire({ title: 'Tidak Ditemukan', text: 'Kredensial PIN tidak valid atau tiket tidak ada.', icon: 'error' });
        return;
      }

      localStorage.setItem('saved_pin_bose', finalPin);
      if (data.tickets.length === 1) {
        PremiumAlert.fire({ title: 'Akses Berhasil', text: 'Membuka ruang konsultasi Anda...', icon: 'success', timer: 1500 });
        router.push(`/service/${data.tickets[0].id}`);
      } else {
        setBatchTickets(data.tickets);
      }
    } catch {
      PremiumAlert.fire({ title: 'Error', text: 'Terjadi kesalahan sistem.', icon: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Hasil cari tiket via email nggak bisa dipakai buka ruang chat tanpa PIN — jadi
  // PIN-nya dikirim ke email pemilik tiket (server yang kirim, respons selalu sama).
  const sendPinToEmail = async (email: string) => {
    await fetch('/api/service/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'resend_pin', value: email, brand: 'Bose' }),
    }).catch(() => {});
    PremiumAlert.fire({ title: 'Cek Email Anda', text: `Jika ada tiket yang terdaftar dengan ${email}, PIN tracking-nya sudah kami kirim ke email tersebut.`, icon: 'success' });
  };

  const handleTrackByEmail = async () => {
    if (!trackEmail.trim()) return PremiumAlert.fire({ title: 'Email kosong', text: 'Masukkan alamat email kamu.', icon: 'warning' });
    setIsSubmitting(true);
    try {
      await sendPinToEmail(trackEmail.trim());
    } finally {
      setIsSubmitting(false);
    }
  };

  // [+] TAMBAHAN: Auto-Track dari parameter URL My Devices
  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const urlTab = searchParams.get('tab');
    const urlPin = searchParams.get('pin');

    // Paksa buka tab TRACK
    if (urlTab === 'TRACK') {
      setActiveTab('TRACK');
    }
    
    // Auto-isi PIN dan otomatis jalankan pelacakan
    if (urlPin && urlPin.length === 6) {
      setPinArray(urlPin.split(''));
      setTrackingPin(urlPin);
      
      // Beri jeda sangat singkat agar UI pindah tab dulu, baru nembak database
      setTimeout(() => {
        handleTrackTicket(null, urlPin);
      }, 500);
    }
  }, []);

  return (
    <div className="min-h-screen bg-white flex flex-col font-sans">
      <Header navData={navData} />
      <SupportHero subtitle="Perbaikan resmi dengan suku cadang asli." />

      {/* Info Service Center (pola 서비스 센터 bose.co.kr) */}
      <div className="kr-ui w-full max-w-[1440px] mx-auto px-[20px] md:px-[70px] pt-[28px] md:pt-[67px] text-[#181818]">
        <SupportTabs active="/service" />
        <section className="mt-[50px] md:mt-[80px] text-center">
          <h2 className="text-[26px] md:text-[36px] leading-[1.3] font-bold">Service Center</h2>
          <p className="mt-[20px] mx-auto max-w-[760px] text-[14px] md:text-[15px] leading-[1.9] text-[rgba(24,24,24,0.65)]">
            Bose Indonesia melayani klaim garansi dan perbaikan produk Bose lewat jaringan servis resmi.
            Ajukan servis secara online, lalu pantau perkembangan unit Anda kapan saja dengan nomor tiket.
          </p>
        </section>
        <ol className="mt-[40px] md:mt-[64px] grid grid-cols-1 md:grid-cols-3 gap-[28px] md:gap-[40px] border-t border-[#181818] pt-[32px] md:pt-[44px]">
          {[
            { n: '01', t: 'Ajukan servis', d: 'Isi formulir di bawah: data kontak, produk, nomor seri, dan keluhan yang dialami.' },
            { n: '02', t: 'Serahkan unit', d: 'Ikuti arahan pengiriman atau penyerahan unit yang diberikan tim kami setelah pengajuan.' },
            { n: '03', t: 'Pantau status', d: 'Lacak progres perbaikan lewat tab Track Status atau halaman Lacak Pesanan kapan saja.' },
          ].map((x) => (
            <li key={x.n}>
              <p className="text-[13px] text-[rgba(24,24,24,0.4)]">{x.n}</p>
              <h3 className="mt-[6px] text-[18px] md:text-[22px] font-bold">{x.t}</h3>
              <p className="mt-[10px] text-[14px] leading-[1.8] text-[rgba(24,24,24,0.65)]">{x.d}</p>
            </li>
          ))}
        </ol>

        {(sc?.address || sc?.name) && (
          <section className="mt-[40px] md:mt-[64px] mx-auto w-full max-w-[860px] border-t border-b border-[#181818] py-[10px]" aria-label="Lokasi Service Center">
            <dl>
              {sc?.name && (
                <div className="flex gap-[20px] py-[16px] md:py-[18px] border-b border-[#e5e5e5] text-[14px] md:text-[16px]">
                  <dt className="w-[110px] md:w-[160px] shrink-0 font-bold">Lokasi</dt>
                  <dd className="flex-1 text-[rgba(24,24,24,0.75)]">{sc.name}</dd>
                </div>
              )}
              {sc?.address && (
                <div className="flex gap-[20px] py-[16px] md:py-[18px] border-b border-[#e5e5e5] text-[14px] md:text-[16px]">
                  <dt className="w-[110px] md:w-[160px] shrink-0 font-bold">Alamat</dt>
                  <dd className="flex-1 text-[rgba(24,24,24,0.75)] whitespace-pre-line">{sc.address}</dd>
                </div>
              )}
              {support?.openingHours && (
                <div className="flex gap-[20px] py-[16px] md:py-[18px] text-[14px] md:text-[16px]">
                  <dt className="w-[110px] md:w-[160px] shrink-0 font-bold">Jam layanan</dt>
                  <dd className="flex-1 text-[rgba(24,24,24,0.75)]">{support.openingHours}</dd>
                </div>
              )}
            </dl>
          </section>
        )}
        {sc?.mapsUrl && (
          <div className="mt-[28px] flex justify-center">
            <a href={sc.mapsUrl} target="_blank" rel="noopener noreferrer" className="h-[46px] leading-[46px] px-[36px] bg-[#181818] text-white text-[14px] hover:bg-black/80">Lihat peta</a>
          </div>
        )}
      </div>

      <main id="ajukan-servis" className="flex-1 flex items-center justify-center py-12 px-4 md:px-8 scroll-mt-[120px] bg-[#f4f4f5] mt-[50px] md:mt-[80px]">
        <div className="w-full max-w-6xl bg-white shadow-2xl rounded-[2.5rem] overflow-hidden flex flex-col md:flex-row border border-gray-100">
          
          {/* BAGIAN KIRI - INFO & BRANDING */}
          <div className="w-full md:w-5/12 bg-[#131317] text-white p-10 flex flex-col justify-between relative overflow-hidden">
            <div className="absolute top-0 right-0 w-64 h-64 bg-white/5 rounded-full blur-3xl -mr-20 -mt-20"></div>
            <div className="relative z-10">
              <div className="w-14 h-14 bg-white/10 rounded-2xl flex items-center justify-center mb-8 border border-white/20">
                <Headphones size={28} />
              </div>
              <h1 className="text-3xl font-black uppercase tracking-tighter mb-4">Layanan Servis Resmi</h1>
              <p className="text-sm font-medium text-gray-400 leading-relaxed">
                Platform perbaikan eksklusif. Klaim garansi, perbaikan, dan pelacakan unit Anda dengan mudah dalam satu pintu.
              </p>
            </div>
            
            <div className="relative z-10 mt-12 space-y-4">
              <div className="flex items-center gap-3">
                <ShieldCheck size={20} className="text-green-400" />
                <span className="text-xs font-bold uppercase tracking-widest text-gray-300">Perbaikan resmi</span>
              </div>
              <div className="flex items-center gap-3">
                <Wrench size={20} className="text-blue-400" />
                <span className="text-xs font-bold uppercase tracking-widest text-gray-300">Suku cadang asli</span>
              </div>
            </div>
          </div>

          {/* BAGIAN KANAN - FORM */}
          <div className="w-full md:w-7/12 p-8 md:p-12">

            {batchTickets ? (
              // DASHBOARD BATCH — 1 PIN nunjuk ke banyak tiket (pengajuan banyak barang
              // sekaligus). Guest nggak perlu daftar akun buat lihat semuanya.
              <div className="animate-in fade-in zoom-in-95">
                <button onClick={() => setBatchTickets(null)} className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-gray-500 hover:text-black transition-colors mb-6 w-max">
                  <ArrowLeft size={14} /> Kembali
                </button>
                <h3 className="text-lg font-black uppercase tracking-widest text-[#131317] mb-1">{batchTickets.length} Unit Servis Anda</h3>
                <p className="text-[11px] font-medium text-gray-500 mb-6">Pilih salah satu unit untuk membuka ruang konsultasinya.</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {batchTickets.map((t: any) => (
                    <div
                      key={t.id}
                      onClick={() => router.push(`/service/${t.id}`)}
                      className="relative bg-[#131317] rounded-3xl p-6 overflow-hidden group cursor-pointer shadow-xl hover:shadow-2xl transition-all duration-500 border border-white/10"
                    >
                      <div className="absolute -top-16 -right-16 w-40 h-40 bg-white/5 rounded-full blur-3xl group-hover:bg-white/10 transition-colors"></div>
                      <div className="flex justify-between items-start mb-5 relative z-10">
                        <div className="flex items-center gap-2 bg-white/10 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/10">
                          <span className="relative flex h-2 w-2">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500"></span>
                          </span>
                          <span className="text-[9px] text-white font-bold uppercase tracking-widest">{t.status}</span>
                        </div>
                        <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-white backdrop-blur-md border border-white/20 group-hover:bg-white group-hover:text-black transition-all shrink-0">
                          <ArrowRight size={14} />
                        </div>
                      </div>
                      <h3 className="text-lg font-black text-white tracking-tighter mb-1 line-clamp-1 relative z-10">{t.productName}</h3>
                      <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest font-mono relative z-10">ID: {t.id}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
            <>
            <button onClick={() => router.push('/account')} className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-gray-500 hover:text-black transition-colors mb-6 w-max mx-auto md:mx-0">
              <ArrowLeft size={14} /> Kembali ke Akun
            </button>

            {/* [+] FIX: Tombol Toggle Kiri-Kanan Lebar Penuh agar nyaman ditekan */}
            <div className="flex bg-gray-100 p-1 rounded-xl mb-10 w-full max-w-md mx-auto md:mx-0 relative">
              <button onClick={() => setActiveTab('NEW')} className={`flex-1 py-3 rounded-lg text-[11px] font-bold uppercase tracking-widest transition-all duration-300 relative z-10 ${activeTab === 'NEW' ? 'text-black shadow-sm bg-white' : 'text-gray-500 hover:text-black'}`}>
                Ajukan Servis
              </button>
              <button onClick={() => setActiveTab('TRACK')} className={`flex-1 py-3 rounded-lg text-[11px] font-bold uppercase tracking-widest transition-all duration-300 relative z-10 ${activeTab === 'TRACK' ? 'text-black shadow-sm bg-white' : 'text-gray-500 hover:text-black'}`}>
                Lacak Status
              </button>
            </div>

            {activeTab === 'NEW' ? (
              <form onSubmit={handleCreateTicket} className="space-y-6">
                
                {/* PROGRESS BAR */}
                <div className="flex gap-2 mb-8">
                  {[1,2,3].map(step => (
                    <div key={step} className={`h-1.5 rounded-full flex-1 transition-all duration-500 ${formStep >= step ? 'bg-black' : 'bg-gray-200'}`}></div>
                  ))}
                </div>

                {/* UNIT YANG UDAH DI-ANTRE — servis lebih dari 1 barang dalam satu pengajuan */}
                {units.length > 0 && formStep > 1 && (
                  <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 mb-2 space-y-2">
                    <p className="text-[10px] font-bold text-blue-600 uppercase tracking-widest">{units.length} Unit Siap Diajukan</p>
                    {units.map((u, i) => (
                      <div key={i} className="flex items-center justify-between bg-white rounded-lg px-3 py-2 border border-blue-100">
                        <span className="text-xs font-bold text-black line-clamp-1">{u.productName}</span>
                        <button type="button" onClick={() => handleRemoveQueuedUnit(i)} className="text-[10px] font-bold text-red-400 hover:text-red-600 uppercase tracking-widest shrink-0 ml-2">Hapus</button>
                      </div>
                    ))}
                  </div>
                )}

                {formStep === 1 && (
                  <div className="space-y-5 animate-in fade-in slide-in-from-right-4">
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 block">Email Kustomer</label>
                      <input type="email" required value={guestEmail} onChange={e => setGuestEmail(e.target.value)} placeholder="nama@email.com" className="w-full border-b-2 border-gray-200 py-3 outline-none focus:border-black font-medium text-sm transition-colors" />
                      {user && <p className="text-[9px] text-green-600 mt-1 font-bold tracking-widest uppercase">Member Logged In</p>}
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 block">Nama Lengkap</label>
                      <input type="text" required value={guestName} onChange={e => setGuestName(e.target.value)} placeholder="Bose Member" className="w-full border-b-2 border-gray-200 py-3 outline-none focus:border-black font-bold text-sm transition-colors" />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 block">No. Telepon / WhatsApp</label>
                      <input type="text" required value={guestPhone} onChange={e => setGuestPhone(e.target.value.replace(/[^0-9]/g, ''))} placeholder="0812xxxxxxxx" className="w-full border-b-2 border-gray-200 py-3 outline-none focus:border-black font-bold text-sm transition-colors" />
                    </div>
                    <div className="pt-2 text-center">
                      <button type="button" onClick={() => setActiveTab('TRACK')} className="text-[11px] font-bold text-gray-400 hover:text-black transition-colors underline underline-offset-2">
                        Sudah pernah service? Cek status tiket →
                      </button>
                    </div>
                  </div>
                )}

                {formStep === 2 && (
                  <div className="space-y-5 animate-in fade-in slide-in-from-right-4">
                    
                    {user && savedUnits.length > 0 && (
                      <div>
                        <label className="text-[10px] font-bold text-blue-500 uppercase tracking-widest mb-2 block">Riwayat Perangkat Anda</label>
                        <select value={selectedUnitMode} onChange={e => setSelectedUnitMode(e.target.value)} className="w-full border border-blue-200 bg-blue-50/50 py-3 px-4 rounded-xl outline-none focus:border-blue-500 font-bold text-sm transition-colors cursor-pointer">
                          <option value="NEW">+ Daftarkan Perangkat Baru</option>
                          {savedUnits.map(u => (
                            <option key={u.id} value={u.id}>{u.productName} (SN: {u.sn || 'No SN'})</option>
                          ))}
                        </select>
                      </div>
                    )}

                    {selectedUnitMode === 'NEW' && (
                      <div className="animate-in fade-in slide-in-from-top-2">
                        <div className="mb-5">
                          <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 block">Pilih Perangkat Bermasalah</label>
                          <ServiceProductAutocomplete
                            required
                            products={masterProducts}
                            value={formData.productName}
                            onChange={name => setFormData({ ...formData, productName: name })}
                            placeholder="Ketik nama model (cth: SoundLink Flex)..."
                            inputClassName="w-full border-b-2 border-gray-200 py-3 outline-none focus:border-black font-bold text-sm transition-colors bg-white"
                          />
                          <p className="text-[10px] text-gray-400 font-medium mt-1.5">Tidak menemukan produk Anda? Cukup ketik nama modelnya secara manual.</p>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 block">Serial Number (SN) - Opsional</label>
                          <input type="text" value={formData.sn} onChange={e => setFormData({...formData, sn: e.target.value.toUpperCase()})} placeholder="Kosongkan jika pudar/hilang" className="w-full border-b-2 border-gray-200 py-3 outline-none focus:border-black font-mono text-sm uppercase tracking-widest transition-colors" />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {formStep === 3 && (
                  <div className="space-y-5 animate-in fade-in slide-in-from-right-4">
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Diagnostic Notes</label>
                      <textarea 
                        required 
                        rows={4} 
                        value={formData.issue} 
                        onChange={e => setFormData({...formData, issue: e.target.value})} 
                        placeholder="Deskripsikan kerusakan secara detail (cth: Baterai boros, noise sebelah kiri)..."
                        className="w-full bg-gray-50 border border-gray-200 rounded-xl p-4 outline-none focus:border-black focus:ring-1 focus:ring-black font-medium text-sm resize-none transition-all"
                      ></textarea>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Kelengkapan yang Disertakan (Opsional)</label>
                      <input
                        type="text"
                        value={formData.kelengkapan}
                        onChange={e => setFormData({...formData, kelengkapan: e.target.value})}
                        placeholder="Cth: Charger, kabel USB-C, tanpa box"
                        className="w-full bg-gray-50 border border-gray-200 rounded-xl p-4 outline-none focus:border-black focus:ring-1 focus:ring-black font-medium text-sm transition-all"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Unit Dibeli Dimana?</label>
                      <div className="grid grid-cols-2 gap-2 bg-gray-50 border border-gray-200 rounded-xl p-1.5">
                        <button
                          type="button"
                          onClick={() => setFormData({ ...formData, unitOrigin: 'DN' })}
                          className={`py-2.5 rounded-lg text-xs font-bold uppercase tracking-widest transition-all ${formData.unitOrigin === 'DN' ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}
                        >
                          Dalam Negeri
                        </button>
                        <button
                          type="button"
                          onClick={() => setFormData({ ...formData, unitOrigin: 'LN' })}
                          className={`py-2.5 rounded-lg text-xs font-bold uppercase tracking-widest transition-all ${formData.unitOrigin === 'LN' ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}
                        >
                          Luar Negeri
                        </button>
                      </div>
                      <p className="text-[10px] text-gray-400 font-medium mt-1.5">Unit resmi Indonesia (DN) atau dibeli/dibawa dari luar negeri (LN)?</p>
                    </div>
                  </div>
                )}

                {formStep === 3 && (
                  <label className="flex items-start gap-3 bg-gray-50 border border-gray-200 rounded-xl p-4 cursor-pointer select-none">
                    <input type="checkbox" checked={policyAccepted} onChange={e => setPolicyAccepted(e.target.checked)} className="accent-black w-4 h-4 mt-0.5 shrink-0" />
                    <span className="text-[10px] text-gray-500 font-medium leading-relaxed"><b className="text-black">Saya menyetujui ketentuan pengambilan unit:</b> {unclaimedPolicyText('Bose')}</span>
                  </label>
                )}

                {formStep === 3 && (
                  <button type="button" onClick={handleAddAnotherUnit} disabled={isSubmitting} className="w-full border-2 border-dashed border-gray-300 text-gray-500 rounded-xl py-3 text-[11px] font-bold uppercase tracking-widest hover:border-black hover:text-black transition disabled:opacity-50">
                    + Tambah Unit Servis Lain
                  </button>
                )}

                <div className="flex gap-3 pt-2">
                  {formStep > 1 && (
                    <button type="button" onClick={() => setFormStep(prev => prev - 1)} className="w-14 h-14 bg-white border border-gray-200 rounded-xl flex items-center justify-center text-gray-500 hover:text-black hover:border-black transition-colors shrink-0">
                      <ArrowLeft size={20}/>
                    </button>
                  )}
                  <button type="submit" disabled={isSubmitting} className="flex-1 bg-black text-white h-14 font-bold text-xs uppercase tracking-widest rounded-xl hover:bg-gray-800 transition-all shadow-md active:scale-95 flex items-center justify-center gap-3 disabled:opacity-50">
                    {isSubmitting ? 'Memproses...' : formStep < 3 ? 'Lanjut' : units.length > 0 ? `Kirim Semua (${units.length + 1} Unit)` : 'Kirim Pengajuan'}
                    {!isSubmitting && formStep < 3 && <ArrowRight size={16} />}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleTrackTicket} className="space-y-8 animate-in fade-in zoom-in-95">
                <div className="text-center mb-6">
                  <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4 text-gray-400"><KeyRound size={28} /></div>
                  <h3 className="text-lg font-black uppercase tracking-widest text-[#131317]">Authorization PIN</h3>
                  <p className="text-[11px] font-medium text-gray-500 mt-2">Masukkan 6-digit PIN yang Anda dapatkan saat membuat tiket.</p>
                </div>

                <div className="flex justify-center gap-2 sm:gap-3" onPaste={(e) => {
                    e.preventDefault();
                    const pasted = e.clipboardData.getData('text').slice(0,6).replace(/\D/g, '').split('');
                    if(pasted.length > 0) {
                      const newPin = [...pinArray];
                      pasted.forEach((char, i) => newPin[i] = char);
                      setPinArray(newPin);
                      setTrackingPin(newPin.join(''));
                    }
                  }}>
                  {pinArray.map((data, index) => (
                    <input 
                      key={index} type="text" maxLength={1} value={data} 
                      onChange={e => handlePinChange(e.target, index)} 
                      onKeyDown={e => handlePinKeyDown(e, index)} 
                      onFocus={e => e.target.select()} 
                      className="w-10 h-14 sm:w-14 sm:h-16 text-center text-xl sm:text-2xl font-black bg-gray-50 border border-gray-200 rounded-xl outline-none focus:border-black focus:ring-1 focus:ring-black transition-all text-[#131317]" 
                    />
                  ))}
                </div>

                <button type="submit" disabled={isSubmitting || trackingPin.length < 6} className="w-full bg-[#131317] text-white h-14 rounded-xl font-bold text-xs uppercase tracking-widest hover:bg-black transition-all shadow-md active:scale-95 flex items-center justify-center gap-3 disabled:opacity-50 mt-4">
                  {isSubmitting ? 'Verifying...' : 'Secure Access'} <Lock size={16} />
                </button>

                <div className="relative my-6">
                  <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-gray-100"></div></div>
                  <div className="relative text-center"><span className="bg-white px-4 text-[10px] font-bold text-gray-400 uppercase tracking-widest">atau</span></div>
                </div>

                <div className="space-y-3">
                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest text-center">Lupa PIN? Kirim ke Email</p>
                  <input
                    type="email"
                    value={trackEmail}
                    onChange={e => setTrackEmail(e.target.value)}
                    placeholder="nama@email.com"
                    className="w-full border-b-2 border-gray-200 py-3 outline-none focus:border-black font-medium text-sm transition-colors text-center"
                  />
                  <button
                    type="button"
                    onClick={handleTrackByEmail}
                    disabled={isSubmitting || !trackEmail.trim()}
                    className="w-full bg-gray-100 text-black h-12 rounded-xl font-bold text-xs uppercase tracking-widest hover:bg-gray-200 transition-all active:scale-95 flex items-center justify-center gap-3 disabled:opacity-50"
                  >
                    Kirim PIN ke Email
                  </button>
                </div>
              </form>
            )}
            </>
            )}
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}