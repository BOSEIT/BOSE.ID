  "use client";

  import TablePagination from '@/components/service-admin/TablePagination';
import { escapeHtml } from '@/lib/escapeHtml';
import AdminPageTitle from '@/components/admin/AdminPageTitle';
import EnterSearchInput from '@/components/admin/EnterSearchInput';
  import { useEffect, useState } from 'react';
  import { db, auth } from '@/lib/firebase';
  import { collection, getDocs, doc, deleteDoc, updateDoc, query, where, limit } from 'firebase/firestore';

  import { onAuthStateChanged, sendPasswordResetEmail, } from 'firebase/auth';
  import { useRouter } from 'next/navigation';
  import { normalizePhone } from '@/lib/phone';
  import { Users, Search, User, Mail, Phone, KeyRound, UserMinus, RefreshCw, Shield, Store, X, Check, Wrench, Package, ShoppingCart, LayoutDashboard, PenTool, Ticket, Star, PhoneCall, BarChart2, Gauge, ClipboardCheck, Eye, EyeOff, PackageCheck, PackagePlus, UserPlus } from 'lucide-react';
  import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';

  const ROLES = [
    { value: 'SUPERADMIN', label: 'Management Pusat', color: 'bg-black text-white', desc: 'Full access ke semua modul dan semua toko.' },
    { value: 'ADMIN',      label: 'Staff Retail',     color: 'bg-blue-600 text-white', desc: 'POS, Order, Inventory cabang sendiri.' },
    { value: 'AFTER_SALES',label: 'After Sales / CS', color: 'bg-purple-600 text-white', desc: 'Service Center: Dispatcher & Dashboard.' },
    { value: 'TECH',       label: 'Teknisi',          color: 'bg-cyan-600 text-white', desc: 'Tech Workspace & My Performance saja.' },
    { value: 'CASHIER',    label: 'Kasir',            color: 'bg-amber-600 text-white', desc: 'POS saja. Tidak bisa lihat laporan.' },
    { value: 'CUSTOMER',   label: 'Customer',         color: 'bg-gray-200 text-gray-700', desc: 'Tidak ada akses ke panel admin.' },
  ];

  const DEFAULT_PERMISSIONS: Record<string, Record<string, boolean>> = {
    SUPERADMIN:  { inventory: true,  pos: true,  orders: true,  vouchers: true,  reviews: true,  frontdesk: true,  techwork: true,  spareparts: true,  customers: true,  analytics: true,  teamPerformance: false, techAreaManager: true,  requestApprovals: false, frontliner: false, receptionist: false, sparepartApproval: true, partRequest: true, replacementApproval: false, replacementWarehouse: false, branchTransit: true, summaryService: true, serviceKpi: false },
    ADMIN:       { inventory: true,  pos: true,  orders: true,  vouchers: false, reviews: true,  frontdesk: true,  techwork: false, spareparts: false, customers: false, analytics: true,  teamPerformance: false, techAreaManager: false, requestApprovals: false, frontliner: false, receptionist: true, sparepartApproval: false, partRequest: true, replacementApproval: false, replacementWarehouse: false, branchTransit: false, summaryService: false, serviceKpi: false },
    AFTER_SALES: { inventory: false, pos: false, orders: false, vouchers: false, reviews: false, frontdesk: true,  techwork: false, spareparts: false, customers: true,  analytics: false, teamPerformance: false, techAreaManager: true,  requestApprovals: false, frontliner: false, receptionist: false, sparepartApproval: false, partRequest: false, replacementApproval: false, replacementWarehouse: false, branchTransit: true, summaryService: true, serviceKpi: false },
    TECH:        { inventory: false, pos: false, orders: false, vouchers: false, reviews: false, frontdesk: false, techwork: true,  spareparts: true,  customers: false, analytics: false, teamPerformance: false, techAreaManager: false, requestApprovals: false, frontliner: false, receptionist: false, sparepartApproval: false, partRequest: false, replacementApproval: false, replacementWarehouse: false, branchTransit: false, summaryService: false, serviceKpi: false },
    CASHIER:     { inventory: false, pos: true,  orders: false, vouchers: false, reviews: false, frontdesk: false, techwork: false, spareparts: false, customers: false, analytics: false, teamPerformance: false, techAreaManager: false, requestApprovals: false, frontliner: false, receptionist: false, sparepartApproval: false, partRequest: false, replacementApproval: false, replacementWarehouse: false, branchTransit: false, summaryService: false, serviceKpi: false },
    CUSTOMER:    { inventory: false, pos: false, orders: false, vouchers: false, reviews: false, frontdesk: false, techwork: false, spareparts: false, customers: false, analytics: false, teamPerformance: false, techAreaManager: false, requestApprovals: false, frontliner: false, receptionist: false, sparepartApproval: false, partRequest: false, replacementApproval: false, replacementWarehouse: false, branchTransit: false, summaryService: false, serviceKpi: false },
  };

  const PERM_LIST = [
    { key: 'inventory',  label: 'Inventory Stok',      icon: Package },
    { key: 'pos',        label: 'POS / Kasir',          icon: ShoppingCart },
    { key: 'orders',     label: 'Order Management',     icon: LayoutDashboard },
    { key: 'vouchers',   label: 'Voucher Campaign',     icon: Ticket },
    { key: 'reviews',    label: 'Customer Reviews',     icon: Star },
    { key: 'frontdesk',  label: 'Front Desk & CS',      icon: PhoneCall },
    { key: 'techwork',   label: 'Tech Workspace',       icon: Wrench },
    { key: 'spareparts', label: 'Master Sparepart',     icon: PenTool },
    { key: 'customers',  label: 'Data Pelanggan',       icon: Users },
    { key: 'analytics',  label: 'Analytics Dashboard',  icon: BarChart2 },
    { key: 'teamPerformance', label: 'Performa Tim (CS & Teknisi)', icon: Gauge },
    { key: 'techAreaManager', label: 'Area Manager (Semua Teknisi)', icon: Shield },
    { key: 'requestApprovals', label: 'Approval Ambil Tiket', icon: ClipboardCheck },
    // Akses Ticket Manager mode lihat-saja — bisa cek status tiket, bikin Walk-In,
    // terima barang servis yang sampai toko, dan konfirmasi pickup + pembayaran.
    // Nggak bisa chat atau ubah status lain. Cocok buat SPG/kasir toko di Front Desk.
    { key: 'frontliner', label: 'Frontliner (Lihat Tiket + Walk-In + Pickup)', icon: Eye },
    { key: 'receptionist', label: 'Mode Resepsionis & Toko (Simpel · Anti Ticket Manager)', icon: ClipboardCheck },
    { key: 'branchTransit', label: 'Paket Cabang (Transit) · Terima di Pusat', icon: Package },
    { key: 'summaryService', label: 'Dashboard Summary Service', icon: Gauge },
    { key: 'serviceKpi', label: 'KPI After Sales (berisi nominal bonus)', icon: Gauge },
    // Warehouse sparepart — satu-satunya yang boleh ACC pemakaian part dari teknisi
    // & request part dari toko (stok terpotong saat ACC). Sengaja terpisah dari
    // "Master Sparepart" yang default-nya nyala buat teknisi.
    { key: 'sparepartApproval', label: 'ACC Sparepart (Warehouse)', icon: PackageCheck },
    // Toko minta kiriman sparepart/aksesoris dari gudang pusat.
    { key: 'partRequest', label: 'Request Sparepart Toko', icon: PackagePlus },
    // Klaim ganti unit baru: ACC (Manager After Sales) dan proses gudang (DIP, DO, SN pengganti).
    { key: 'replacementApproval', label: 'ACC Ganti Unit Baru', icon: ClipboardCheck },
    { key: 'replacementWarehouse', label: 'Gudang Ganti Unit (DIP & Kirim)', icon: PackageCheck },
  ];

  export default function AdminCustomers() {
    const [users, setUsers] = useState<any[]>([]);
    const [filteredUsers, setFilteredUsers] = useState<any[]>([]);
    const [storesList, setStoresList] = useState<any[]>([]); 
    const [loading, setLoading] = useState(true);
    const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    
    // [+] STATE SUB-TAB
    const [directoryTab, setDirectoryTab] = useState<'STAFF' | 'CUSTOMERS'>('STAFF');
    const [directoryPage, setDirectoryPage] = useState(1);
    useEffect(() => { setDirectoryPage(1); }, [searchTerm, directoryTab]);

    // State untuk Modal Edit Otoritas
    const [selectedUser, setSelectedUser] = useState<any>(null);
    const [editRole, setEditRole] = useState('CUSTOMER');
    const [editName, setEditName] = useState('');
    const [editWaNumber, setEditWaNumber] = useState('');
    const [editStoreId, setEditStoreId] = useState('');
    const [editPermissions, setEditPermissions] = useState<Record<string, boolean>>(DEFAULT_PERMISSIONS['CUSTOMER']);
    const [savingAuth, setSavingAuth] = useState(false);

    // [+] FITUR BARU: CUSTOMER 360 VIEW
    const [customer360Modal, setCustomer360Modal] = useState<any>(null);
    const [c360Orders, setC360Orders] = useState<any[]>([]);
    const [c360Units, setC360Units] = useState<any[]>([]);
    const [c360Tickets, setC360Tickets] = useState<any[]>([]);
    const [c360Loading, setC360Loading] = useState(false);

    // [+] FITUR BARU: BULK SELECTION & RESET PASSWORD
    const [selectedUids, setSelectedUids] = useState<string[]>([]);
    const [resetModal, setResetModal] = useState<{
      open: boolean;
      uids: string[];
      users: { id: string; name: string; email: string }[];
      mode: 'DIRECT' | 'EMAIL';
    } | null>(null);
    const [newPasswordInput, setNewPasswordInput] = useState('boseindo26');
    const [showPasswordText, setShowPasswordText] = useState(false);
    const [isResetting, setIsResetting] = useState(false);

    // [+] TAMBAH STAF BARU — satu-satunya jalur bikin akun staf sekarang (register terbuka sudah ditutup).
    const [addStaffModal, setAddStaffModal] = useState(false);
    const [addStaffForm, setAddStaffForm] = useState({ fullName: '', email: '', role: 'ADMIN', storeId: '', isSupervisor: false, division: '' });
    const [isCreatingStaff, setIsCreatingStaff] = useState(false);

    const router = useRouter();

    useEffect(() => {
      const unsubscribe = onAuthStateChanged(auth, (user) => {
        if (!user) router.push('/admin9726/login');
        else {
          fetchUsersAndStores();
        }
      });
      return () => unsubscribe();
    }, []);

    const fetchUsersAndStores = async () => {
      try {
        const storeSnap = await getDocs(collection(db, "stores"));
        setStoresList(storeSnap.docs.map(doc => ({ id: doc.id, ...doc.data() })));

        const snapshot = await getDocs(query(collection(db, "users"), limit(500)));
        
        // Tarik SEMUA user tanpa di-filter di awal
        const usersList: any[] = snapshot.docs.map(doc => {
            const data = doc.data();
            return { id: doc.id, email: data.email || 'Email Not Synced', ...data };
        });
        
        setUsers(usersList);
      } catch (error) {
        console.error("Gagal mengambil data:", error);
      } finally {
        setLoading(false);
      }
    };

    // Filter berdasarkan Tab Aktif DAN Pencarian
    useEffect(() => {
      const filteredData = users.filter(user => {
        // 1. Filter Tab
        const isStaff = user.role && user.role !== 'CUSTOMER';
        const matchTab = directoryTab === 'STAFF' ? isStaff : !isStaff;
        if (!matchTab) return false;

        // 2. Filter Pencarian
        if (!searchTerm) return true;
        const lowercasedFilter = searchTerm.toLowerCase();
        return (
          (user.fullName && user.fullName.toLowerCase().includes(lowercasedFilter)) ||
          (user.firstName && user.firstName.toLowerCase().includes(lowercasedFilter)) ||
          (user.lastName && user.lastName.toLowerCase().includes(lowercasedFilter)) ||
          (user.email && user.email.toLowerCase().includes(lowercasedFilter))
        );
      });
      setFilteredUsers(filteredData);
    }, [searchTerm, users, directoryTab]);

    // ==========================================
    // HANDLER: APPROVE ADMIN BARU
    // ==========================================
    const handleApproveAccess = async (userId: string, name: string) => {
      const result = await PremiumConfirm.fire({
        title: 'Setujui Akses?',
        text: `Setujui akses sistem untuk staf: ${name}?`,
        icon: 'question',
        confirmButtonText: 'Ya, Setujui'
      });

      if (result.isConfirmed) {
        try {
          await updateDoc(doc(db, "users", userId), { isApproved: true });
          PremiumAlert.fire({ title: 'Disetujui', text: 'Akses berhasil disetujui! Staf sekarang bisa login ke Dashboard.', icon: 'success' });
          fetchUsersAndStores();
        } catch (error) {
          PremiumAlert.fire({ title: 'Gagal', text: 'Gagal menyetujui: ' + error, icon: 'error' });
        }
      }
    };

    // ==========================================
    // HANDLER ACTION: UBAH OTORITAS & TOKO
    // ==========================================
    const handleOpenEditAuth = (user: any) => {
      const role = user.role || 'CUSTOMER';
      setSelectedUser(user);
      setEditRole(role);
      setEditName(user.fullName || `${user.firstName || ''} ${user.lastName || ''}`.trim());
      setEditStoreId(user.storeId || '');
      setEditWaNumber(user.waNumber || '');
      const perms = user.permissions || DEFAULT_PERMISSIONS[role] || DEFAULT_PERMISSIONS['CUSTOMER'];
      // Kunci baru: centang harus sama dengan akses yang berlaku sekarang (lihat getServiceAccess).
      setEditPermissions({ ...perms, branchTransit: perms.branchTransit ?? ['SUPERADMIN', 'AFTER_SALES'].includes(role), summaryService: ['SUPERADMIN', 'AFTER_SALES'].includes(role) || !!perms.summaryService });
    };

    const handleRoleChange = (role: string) => {
      setEditRole(role);
      setEditPermissions(DEFAULT_PERMISSIONS[role] || DEFAULT_PERMISSIONS['CUSTOMER']);
    };

    const togglePerm = (key: string) => {
      setEditPermissions(prev => ({ ...prev, [key]: !prev[key] }));
    };

    const handleSaveAuthority = async () => {
      if (!selectedUser) return;
      if (!editName.trim()) return PremiumAlert.fire({ title: 'Nama Kosong', text: 'Nama tidak boleh kosong.', icon: 'warning' });
      setSavingAuth(true);
      try {
        await updateDoc(doc(db, "users", selectedUser.id), {
          fullName: editName.trim(),
          role: editRole,
          storeId: editRole === 'CUSTOMER' ? null : editStoreId,
          permissions: editPermissions,
          // Nomor WA staf — tujuan notifikasi otomatis (mis. pengingat unit belum diambil
          // ke After Sales, lihat api/cron/unclaimed-units).
          waNumber: editRole === 'CUSTOMER' ? null : (editWaNumber.trim() ? normalizePhone(editWaNumber) : null),
        });
        await PremiumAlert.fire({ title: 'Diperbarui', text: `Otoritas akun ${selectedUser.firstName || selectedUser.email} berhasil diperbarui!`, icon: 'success' });
        if (auth.currentUser?.uid === selectedUser.id) {
          window.location.reload();
        } else {
          setSelectedUser(null);
          fetchUsersAndStores();
        }
      } catch (error: any) {
        PremiumAlert.fire({ title: 'Gagal', text: 'Gagal merubah otoritas: ' + error.message, icon: 'error' });
      } finally {
        setSavingAuth(false);
      }
    };

    // ==========================================
    // HANDLER ACTION: BULK SELECTION & RESET PWD
    // ==========================================
    const toggleSelectUid = (uid: string) => {
      setSelectedUids(prev => prev.includes(uid) ? prev.filter(x => x !== uid) : [...prev, uid]);
    };

    const toggleSelectAll = () => {
      if (selectedUids.length === filteredUsers.length) {
        setSelectedUids([]);
      } else {
        setSelectedUids(filteredUsers.map(u => u.id));
      }
    };

    const openResetPasswordSingle = (user: any) => {
      setResetModal({
        open: true,
        uids: [user.id],
        users: [{ id: user.id, name: user.fullName || `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email, email: user.email }],
        mode: 'DIRECT'
      });
      setNewPasswordInput('boseindo26');
      setShowPasswordText(false);
    };

    const openResetPasswordBulk = () => {
      if (selectedUids.length === 0) {
        return PremiumAlert.fire({ title: 'Pilih Akun Terlebih Dahulu', text: 'Centang setidaknya satu akun untuk direset password-nya.', icon: 'info' });
      }
      const targetUsers = filteredUsers
        .filter(u => selectedUids.includes(u.id))
        .map(u => ({ id: u.id, name: u.fullName || `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email, email: u.email }));

      setResetModal({
        open: true,
        uids: selectedUids,
        users: targetUsers,
        mode: 'DIRECT'
      });
      setNewPasswordInput('boseindo26');
      setShowPasswordText(false);
    };

    const handleExecuteReset = async () => {
      if (!resetModal || resetModal.uids.length === 0) return;

      if (resetModal.mode === 'DIRECT') {
        const pass = newPasswordInput.trim();
        if (!pass || pass.length < 6) {
          return PremiumAlert.fire({ title: 'Password Terlalu Pendek', text: 'Password baru minimal 6 karakter.', icon: 'warning' });
        }

        setIsResetting(true);
        try {
          const idToken = await auth.currentUser?.getIdToken();
          const res = await fetch('/api/admin/users', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${idToken}`
            },
            body: JSON.stringify({
              action: 'bulk-reset-password',
              uids: resetModal.uids,
              newPassword: pass
            })
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || 'Gagal reset password');
          }

          await PremiumAlert.fire({
            title: 'Reset Password Berhasil!',
            html: `Berhasil mereset password untuk <b>${data.successCount} akun</b>.<br><br>Password baru: <span class="font-mono font-black text-lg bg-gray-100 px-3 py-1 rounded border border-gray-200 mt-2 inline-block">${pass}</span>`,
            icon: 'success'
          });
          setResetModal(null);
          setSelectedUids([]);
        } catch (err: any) {
          PremiumAlert.fire({ title: 'Gagal', text: err.message, icon: 'error' });
        } finally {
          setIsResetting(false);
        }
      } else {
        // Mode EMAIL LINK
        setIsResetting(true);
        try {
          let sentCount = 0;
          for (const u of resetModal.users) {
            if (u.email && u.email !== 'Email Not Synced') {
              try {
                await sendPasswordResetEmail(auth, u.email);
                sentCount++;
              } catch (e) {
                console.warn(`Gagal kirim email ke ${u.email}:`, e);
              }
            }
          }
          await PremiumAlert.fire({
            title: 'Email Terkirim!',
            text: `Tautan reset password berhasil dikirim ke ${sentCount} email akun.`,
            icon: 'success'
          });
          setResetModal(null);
          setSelectedUids([]);
        } catch (err: any) {
          PremiumAlert.fire({ title: 'Gagal', text: err.message, icon: 'error' });
        } finally {
          setIsResetting(false);
        }
      }
    };

    const handleCreateStaff = async () => {
      const { fullName, email, role, storeId } = addStaffForm;
      if (!fullName.trim() || !email.trim() || !storeId) {
        return PremiumAlert.fire({ title: 'Lengkapi Data', text: 'Nama, email, dan penempatan toko wajib diisi.', icon: 'warning' });
      }
      setIsCreatingStaff(true);
      try {
        const idToken = await auth.currentUser?.getIdToken();
        const res = await fetch('/api/admin/staff/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body: JSON.stringify({
            fullName: fullName.trim(),
            email: email.trim(),
            role,
            storeId,
            isSupervisor: addStaffForm.isSupervisor,
            division: addStaffForm.division.trim(),
            permissions: { pos: DEFAULT_PERMISSIONS[role]?.pos ?? false },
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal membuat akun staf.');

        await PremiumAlert.fire({
          title: 'Akun Staf Dibuat!',
          html: data.emailSent
            ? `Email aktivasi (atur password) sudah dikirim ke <b>${escapeHtml(email)}</b>.`
            : `Email belum terkonfigurasi di server — bagikan link ini manual ke staf (misal lewat WA) buat dia atur password:<br><br><span class="font-mono text-[11px] break-all bg-gray-100 px-3 py-2 rounded border border-gray-200 mt-2 inline-block">${escapeHtml(data.resetLink || '-')}</span>`,
          icon: 'success',
        });
        setAddStaffModal(false);
        setAddStaffForm({ fullName: '', email: '', role: 'ADMIN', storeId: '', isSupervisor: false, division: '' });
        fetchUsersAndStores();
      } catch (err: any) {
        PremiumAlert.fire({ title: 'Gagal', text: err.message, icon: 'error' });
      } finally {
        setIsCreatingStaff(false);
      }
    };

    const handleResetPassword = async (email: string, userId: string) => {
      const user = users.find(u => u.id === userId);
      if (user) {
        openResetPasswordSingle(user);
      } else {
        openResetPasswordSingle({ id: userId, email, fullName: email });
      }
    };

    const handleDeleteAccount = async (userId: string, name: string) => {
      const result = await PremiumConfirm.fire({
        title: 'PERINGATAN KERAS!',
        html: `Apakah Anda yakin ingin menghapus akun <b>${escapeHtml(name)}</b> secara permanen?`,
        icon: 'warning',
        confirmButtonText: 'Ya, Hapus Permanen',
        cancelButtonText: 'Batal'
      });

      if (result.isConfirmed) {
        setActionLoadingId(userId);
        try {
          // [+] SECURITY UPGRADE: Ambil KTP Digital (Token JWT) dari sesi admin yang sedang login
          const idToken = await auth.currentUser?.getIdToken();

          const res = await fetch('/api/admin/users', {
            method: 'DELETE',
            headers: { 
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${idToken}` // [+] Selipkan token ke dalam brankas header
            },
            body: JSON.stringify({ uid: userId })
          });
          const data = await res.json();
          
          if (!res.ok) {
            if (data.error && data.error.includes("no user record")) {
              await deleteDoc(doc(db, "users", userId));
              PremiumAlert.fire({ title: 'Sinkronisasi Bersih', text: 'Data akun di database berhasil dihapus (Akun Auth sudah terhapus sebelumnya).', icon: 'success' });
              fetchUsersAndStores();
              return;
            }
            throw new Error(data.error || 'Terjadi kesalahan');
          }
          
          PremiumAlert.fire({ title: 'Terhapus', text: 'Akun berhasil dihapus permanen!', icon: 'success' });
          fetchUsersAndStores();
        } catch (error: any) {
          PremiumAlert.fire({ title: 'Gagal', text: `Gagal menghapus akun: ${error.message}`, icon: 'error' });
        } finally {
          setActionLoadingId(null);
        }
      }
    };

    // [+] FUNGSI BARU: BUKA DATA 360 DERAJAT KUSTOMER
    const openCustomer360 = async (user: any) => {
      setCustomer360Modal(user);
      setC360Loading(true);
      try {
        // 1. Tarik History Belanja
        const qOrders = query(collection(db, "orders"), where("customerEmail", "==", user.email));
        const snapOrders = await getDocs(qOrders);
        setC360Orders(snapOrders.docs.map(d => ({id: d.id, ...(d.data() as any)})));

        // 2. Tarik Daftar Perangkat / Aset (SN)
        const qUnits = query(collection(db, "customer_units"), where("userId", "==", user.id));
        const snapUnits = await getDocs(qUnits);
        setC360Units(snapUnits.docs.map(d => ({id: d.id, ...(d.data() as any)})));

        // 3. Tarik Tiket Service
        const qTickets = query(collection(db, "tickets"), where("userEmail", "==", user.email));
        const snapTickets = await getDocs(qTickets);
        setC360Tickets(snapTickets.docs.map(d => ({id: d.id, ...(d.data() as any)})));


      } catch (err) {
        console.error("Gagal menarik data 360", err);
      } finally {
        setC360Loading(false);
      }
    };

    if (loading) return <div className="p-10 font-bold animate-pulse text-gray-500">Menarik data pelanggan...</div>;

    const directoryPages = Math.max(1, Math.ceil(filteredUsers.length / 10));
    const safeDirectoryPage = Math.min(directoryPage, directoryPages);

    return (
      <div className="pb-20">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-8 gap-4">
          <div>
            <AdminPageTitle title="User & Staf" desc="Kelola data pelanggan dan verifikasi hak akses staf cabang toko." />
          </div>
          
          <div className="flex items-center gap-3 w-full md:w-auto">
            <div className="relative w-full md:w-[350px]">
              <Search className="absolute left-3 top-3 text-gray-400" size={18} />
              <EnterSearchInput
                placeholder="Search by Name or Email ↵"
                value={searchTerm}
                onSearch={(term) => setSearchTerm(term)}
                className="w-full pl-10 pr-4 py-2.5 border border-gray-200 rounded-lg text-sm font-medium outline-none focus:border-black focus:ring-1 focus:ring-black transition-all shadow-sm"
              />
            </div>
            {directoryTab === 'STAFF' && (
              <button
                onClick={() => setAddStaffModal(true)}
                className="shrink-0 flex items-center gap-2 bg-black text-white px-4 py-2.5 rounded-lg text-xs font-black uppercase tracking-widest hover:bg-gray-800 transition"
              >
                <UserPlus size={16} /> Tambah Staf
              </button>
            )}
          </div>
        </div>

        {/* [+] PREMIUM iOS EFFECT: Glass Toggle Tabs */}
        <div className="flex bg-black/5 backdrop-blur-md p-1.5 rounded-2xl w-max mb-8 border border-white/20 shadow-inner">
          <button 
            onClick={() => { setDirectoryTab('STAFF'); setSelectedUids([]); }} 
            className={`px-8 py-3 rounded-xl text-xs font-black uppercase tracking-widest transition-all ${directoryTab === 'STAFF' ? 'bg-white shadow-sm text-black' : 'text-gray-500 hover:text-black'}`}
          >
            Internal Staff
          </button>
          <button 
            onClick={() => { setDirectoryTab('CUSTOMERS'); setSelectedUids([]); }} 
            className={`px-8 py-3 rounded-xl text-xs font-black uppercase tracking-widest transition-all ${directoryTab === 'CUSTOMERS' ? 'bg-white shadow-sm text-black' : 'text-gray-500 hover:text-black'}`}
          >
            Customers
          </button>
        </div>

        {/* [+] PREMIUM iOS EFFECT: Rounded Table */}
        <div className="bg-white/80 backdrop-blur-xl border border-white/50 rounded-[24px] shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-6 bg-white/50 border-b border-gray-100 text-sm font-bold text-gray-700">
            <div className="flex items-center gap-3">
              <Users size={18} />
              <span>Total {directoryTab === 'STAFF' ? 'Staff' : 'Customers'}: {filteredUsers.length}</span>
              {selectedUids.length > 0 && (
                <span className="bg-blue-100 text-blue-800 text-xs px-2.5 py-0.5 rounded-full font-black">
                  {selectedUids.length} dipilih
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {selectedUids.length > 0 ? (
                <>
                  <button
                    onClick={openResetPasswordBulk}
                    className="bg-black hover:bg-gray-800 text-white px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest flex items-center gap-2 shadow-sm transition"
                  >
                    <KeyRound size={14} /> Bulk Reset Password ({selectedUids.length})
                  </button>
                  <button
                    onClick={() => setSelectedUids([])}
                    className="border border-gray-300 hover:bg-gray-100 text-gray-700 px-3 py-2 rounded-xl text-xs font-bold uppercase tracking-widest transition"
                  >
                    Batal
                  </button>
                </>
              ) : (
                <button
                  onClick={toggleSelectAll}
                  className="border border-gray-200 hover:border-black text-gray-600 hover:text-black px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5"
                >
                  Pilih Semua ({filteredUsers.length})
                </button>
              )}
            </div>
          </div>
          
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-[11px] uppercase tracking-widest text-gray-500">
                  <th className="p-4 font-bold w-12 text-center">
                    <input
                      type="checkbox"
                      checked={filteredUsers.length > 0 && selectedUids.length === filteredUsers.length}
                      onChange={toggleSelectAll}
                      className="h-4 w-4 rounded accent-black cursor-pointer"
                      title={selectedUids.length === filteredUsers.length ? "Batal Pilih Semua" : "Pilih Semua"}
                    />
                  </th>
                  <th className="p-4 font-bold w-12 text-center">User</th>
                  <th className="p-4 font-bold">Profile Info</th>
                  <th className="p-4 font-bold">System Role</th>
                  <th className="p-4 font-bold text-center">Control Actions</th>
                </tr>
              </thead>
              <tbody className="text-sm">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-10 text-center text-gray-400 font-medium">
                      Tidak ada pelanggan yang cocok dengan pencarian "{searchTerm}".
                    </td>
                  </tr>
                ) : (
                  filteredUsers.slice((safeDirectoryPage - 1) * 10, safeDirectoryPage * 10).map((user) => {
                    const isSelected = selectedUids.includes(user.id);
                    return (
                    <tr key={user.id} className={`border-b border-gray-100 transition-colors ${isSelected ? 'bg-blue-50/40' : user.isApproved === false ? 'bg-yellow-50/50' : 'hover:bg-gray-50'}`}>
                      
                      <td className="p-4 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectUid(user.id)}
                          className="h-4 w-4 rounded accent-black cursor-pointer"
                        />
                      </td>

                      <td className="p-4">
                        <div className="w-10 h-10 bg-gray-100 border border-gray-200 rounded-full flex items-center justify-center text-sm font-black text-gray-500 uppercase mx-auto">
                          {user.fullName ? user.fullName.charAt(0) : user.firstName ? user.firstName.charAt(0) : <User size={16}/>}
                        </div>
                      </td>

                      <td className="p-4">
                        <button onClick={() => openCustomer360(user)} className="text-left group outline-none">
                          <p className="font-bold text-[#131317] text-[15px] group-hover:text-blue-600 transition-colors flex items-center gap-1.5">{user.fullName || `${user.firstName || 'Guest'} ${user.lastName || ''}`.trim()}</p>
                          <div className="flex items-center gap-2 text-gray-500 text-xs mt-1 font-medium">
                            <Mail size={12} /> <span className={user.email === 'Email Not Synced' ? 'italic text-red-400' : ''}>{user.email}</span>
                          </div>
                          <div className="flex items-center gap-2 text-gray-500 text-xs mt-1 font-medium">
                            <Phone size={12} /> <span>{user.mobile || 'No Phone'}</span>
                          </div>
                        </button>
                      </td>

  {/* KOLOM ROLE & PENEMPATAN TOKO */}
                      <td className="p-4">
                        {user.role === 'SUPERADMIN' ? (
                          <div className="flex flex-col items-start gap-1">
                            <span className="bg-black text-white px-2 py-1 rounded text-[10px] font-black uppercase tracking-widest flex items-center gap-1"><Shield size={12}/> MANAGEMENT</span>
                            <span className="text-gray-500 text-[10px] font-bold uppercase tracking-widest flex items-center gap-1"><Store size={12}/> AKSES SEMUA DATA</span>
                          </div>
                        ) : user.role === 'ADMIN' ? (
                          <div className="flex flex-col items-start gap-1">
                            <span className="bg-blue-100 text-blue-800 px-2 py-1 rounded text-[10px] font-black uppercase tracking-widest flex items-center gap-1"><Shield size={12}/> STAFF RETAIL</span>
                            <span className="text-gray-600 text-[10px] font-bold uppercase tracking-widest flex items-center gap-1"><Store size={12}/> {user.storeId?.replace(/-/g, ' ')}</span>
                          </div>
                        ) : user.role === 'AFTER_SALES' ? (
                          <div className="flex flex-col items-start gap-1">
                            <span className="bg-purple-100 text-purple-800 px-2 py-1 rounded text-[10px] font-black uppercase tracking-widest flex items-center gap-1"><Shield size={12}/> AFTER SALES</span>
                            <span className="text-gray-600 text-[10px] font-bold uppercase tracking-widest flex items-center gap-1"><Store size={12}/> {user.storeId?.replace(/-/g, ' ') || 'Pusat'}</span>
                          </div>
                        ) : user.role === 'TECH' ? (
                          <div className="flex flex-col items-start gap-1">
                            <span className="bg-orange-100 text-orange-800 px-2 py-1 rounded text-[10px] font-black uppercase tracking-widest flex items-center gap-1"><Shield size={12}/> TEKNISI</span>
                            <span className="text-gray-600 text-[10px] font-bold uppercase tracking-widest flex items-center gap-1"><Store size={12}/> {user.storeId?.replace(/-/g, ' ') || 'Service Center'}</span>
                          </div>
                        ) : (
                          <span className="bg-gray-100 text-gray-600 px-2 py-1 rounded text-[10px] font-bold uppercase tracking-widest">Customer</span>
                        )}

                        {/* BADGE PENDING APPROVAL */}
                        {user.isApproved === false && (
                          <span className="inline-block mt-2 bg-yellow-200 text-yellow-800 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest animate-pulse">
                            Pending Approval
                          </span>
                        )}
                      </td>

                      {/* KOLOM ACTIONS */}
                      <td className="p-4">
                        {user.isApproved === false ? (
                          <div className="flex justify-center gap-2 flex-wrap">
                            <button
                              onClick={() => handleApproveAccess(user.id, user.fullName || user.firstName)}
                              className="flex items-center gap-1 bg-green-600 text-white px-4 py-2 rounded text-xs font-bold hover:bg-green-700 transition shadow-sm"
                            >
                              <Check size={14} /> Accept
                            </button>
                            <button
                              onClick={() => handleDeleteAccount(user.id, user.fullName || user.firstName)}
                              className="flex items-center gap-1 bg-white border border-red-300 text-red-600 px-4 py-2 rounded text-xs font-bold hover:bg-red-50 transition"
                            >
                              <X size={14} /> Tolak
                            </button>
                          </div>
                        ) : (
                          <div className="flex justify-center gap-2 flex-wrap">
                            <button
                              onClick={() => handleOpenEditAuth(user)}
                              className="flex items-center gap-1 bg-white border border-indigo-200 text-indigo-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-indigo-50 transition"
                              title="Ubah Jabatan / Pindah Toko"
                            >
                              <Shield size={13} /> Edit Access
                            </button>
                            
                            <button
                              onClick={() => openResetPasswordSingle(user)}
                              disabled={actionLoadingId === user.id}
                              className="flex items-center gap-1 bg-white border border-gray-300 text-gray-700 px-3 py-1.5 rounded text-xs font-bold hover:border-black transition disabled:opacity-50"
                              title="Reset Password Akun"
                            >
                              <KeyRound size={13} /> Pwd
                            </button>
                            
                            <button
                              onClick={() => handleDeleteAccount(user.id, user.fullName || user.firstName || 'Guest')}
                              disabled={actionLoadingId === user.id}
                              className="flex items-center gap-1 bg-red-50 border border-red-200 text-red-600 px-3 py-1.5 rounded text-xs font-bold hover:bg-red-100 transition disabled:opacity-50"
                            >
                              <UserMinus size={13} /> Del
                            </button>
                          </div>
                        )}
                      </td>

                    </tr>
                  );
                })
              )}
              </tbody>
            </table>
          </div>
          <TablePagination currentPage={safeDirectoryPage} totalPages={directoryPages} totalItems={filteredUsers.length} pageSize={10} onPageChange={setDirectoryPage} itemLabel="akun" />
        </div>

        {/* [+] FITUR BARU: MODAL CUSTOMER 360 VIEW (PREMIUM CLEAN WHITE) */}
        {customer360Modal && (
          <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-[100] p-4 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white w-full max-w-5xl h-[90vh] rounded-[32px] shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-300">
              
              {/* Header Profile Premium */}
              <div className="p-8 border-b border-gray-100 flex justify-between items-start bg-gray-50/50 shrink-0">
                <div className="flex gap-5 items-center">
                  <div className="w-16 h-16 bg-white border border-gray-200 rounded-full flex items-center justify-center text-2xl font-black text-gray-400 shadow-sm">
                    {customer360Modal.fullName ? customer360Modal.fullName.charAt(0) : <User size={28}/>}
                  </div>
                  <div>
                    <h2 className="text-3xl font-black uppercase tracking-tighter text-[#131317]">{customer360Modal.fullName || customer360Modal.firstName || 'Guest'}</h2>
                    <div className="flex items-center gap-3 mt-1.5">
                      <span className="text-xs font-bold text-gray-500 flex items-center gap-1"><Mail size={12}/> {customer360Modal.email}</span>
                      {customer360Modal.mobile && <span className="text-xs font-bold text-gray-500 flex items-center gap-1"><Phone size={12}/> {customer360Modal.mobile}</span>}
                    </div>
                  </div>
                </div>
                <button onClick={() => setCustomer360Modal(null)} className="w-10 h-10 bg-white border border-gray-200 rounded-full flex items-center justify-center text-gray-400 hover:text-black hover:border-black transition-colors shadow-sm"><X size={18}/></button>
              </div>

              <div className="flex-1 overflow-y-auto p-8 custom-scrollbar bg-white">
                {c360Loading ? (
                  <div className="flex flex-col justify-center items-center h-full text-gray-400 font-bold uppercase tracking-widest text-xs animate-pulse gap-3">
                    <RefreshCw className="animate-spin" size={24}/> Membuka Vault Kustomer...
                  </div>
                ) : (
                  <div className="space-y-10">
                    
                    {/* SECTION: DEVICES (VAULT) */}
                    <div>
                      <div className="flex items-center justify-between border-b border-gray-100 pb-3 mb-5">
                        <h3 className="text-sm font-black uppercase tracking-widest text-[#131317] flex items-center gap-2"><Shield size={16}/> Owned Devices ({c360Units.length})</h3>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {c360Units.length === 0 ? <p className="text-xs text-gray-400 font-bold uppercase tracking-widest bg-gray-50 p-6 rounded-2xl text-center border border-gray-100">Belum ada perangkat terdaftar.</p> : c360Units.map(u => {
                          // Engine Garansi
                          const purchaseDate = u.createdAt?.toDate ? u.createdAt.toDate() : new Date(u.createdAt || Date.now());
                          const warrantyExpiry = new Date(purchaseDate);
                          warrantyExpiry.setFullYear(warrantyExpiry.getFullYear() + 1);
                          const daysLeft = Math.ceil((warrantyExpiry.getTime() - new Date().getTime()) / (1000 * 3600 * 24));
                          const isWarrantyActive = daysLeft > 0;

                          return (
                            <div key={u.id} className="bg-white border border-gray-100 p-5 rounded-2xl shadow-sm hover:border-black hover:shadow-[0_8px_30px_rgb(0,0,0,0.06)] transition-all flex flex-col group">
                              <div className="flex justify-between items-start mb-4">
                                <div>
                                  <h4 className="font-black text-sm uppercase tracking-tight text-[#131317] mb-1.5">{u.productName}</h4>
                                  <span className="inline-block bg-gray-50 border border-gray-200 text-gray-600 px-2 py-0.5 rounded text-[10px] font-mono font-bold tracking-widest">SN: {u.sn || 'NO-SERIAL'}</span>
                                </div>
                                <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${isWarrantyActive ? 'bg-green-50 text-green-600 border border-green-100' : 'bg-red-50 text-red-500 border border-red-100'}`} title={isWarrantyActive ? 'Garansi Aktif' : 'Garansi Habis'}>
                                  <Shield size={16}/>
                                </div>
                              </div>
                              <div className="mt-auto grid grid-cols-2 gap-4 border-t border-gray-50 pt-4">
                                <div>
                                  <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1">Tanggal Beli</p>
                                  <p className="text-[11px] font-black text-[#131317]">{purchaseDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                                </div>
                                <div>
                                  <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1">Status Garansi</p>
                                  <p className={`text-[11px] font-black uppercase ${isWarrantyActive ? 'text-green-600' : 'text-red-500'}`}>{isWarrantyActive ? `${daysLeft} Hari Lagi` : 'Expired'}</p>
                                </div>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                      {/* SECTION: ORDER HISTORY */}
                      <div>
                        <div className="flex items-center justify-between border-b border-gray-100 pb-3 mb-5">
                          <h3 className="text-sm font-black uppercase tracking-widest text-[#131317] flex items-center gap-2"><Store size={16}/> Transaction History ({c360Orders.length})</h3>
                        </div>
                        <div className="flex flex-col gap-3">
                          {c360Orders.length === 0 ? <p className="text-xs text-gray-400 font-bold uppercase tracking-widest bg-gray-50 p-6 rounded-2xl text-center border border-gray-100">Belum ada riwayat belanja.</p> : c360Orders.map(o => (
                            <div key={o.id} className="bg-white border border-gray-100 p-4 rounded-xl shadow-sm hover:shadow-md transition">
                              <div className="flex justify-between items-start mb-3">
                                <div>
                                  <p className="font-black text-xs uppercase tracking-widest text-[#131317]">{o.orderId}</p>
                                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mt-0.5">{new Date(o.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })} • {o.type === 'OFFLINE_POS' ? 'IN-STORE' : 'ONLINE'}</p>
                                </div>
                                <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-1 rounded border ${['COMPLETED', 'SHIPPED'].includes(o.status) ? 'bg-green-50 text-green-700 border-green-200' : 'bg-gray-50 text-gray-600 border-gray-200'}`}>{o.status}</span>
                              </div>
                              <div className="flex justify-between items-end border-t border-gray-50 pt-3">
                                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">{o.items?.length || 0} Items</p>
                                <p className="font-black text-[#131317] text-sm">Rp {o.totalAmount?.toLocaleString('id-ID')}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* SECTION: SERVICE TICKETS */}
                      <div>
                        <div className="flex items-center justify-between border-b border-gray-100 pb-3 mb-5">
                          <h3 className="text-sm font-black uppercase tracking-widest text-[#131317] flex items-center gap-2"><Wrench size={16}/> Service Records ({c360Tickets.length})</h3>
                        </div>
                        <div className="flex flex-col gap-3">
                          {c360Tickets.length === 0 ? <p className="text-xs text-gray-400 font-bold uppercase tracking-widest bg-gray-50 p-6 rounded-2xl text-center border border-gray-100">Belum pernah servis.</p> : c360Tickets.map(t => (
                            <div key={t.id} className="bg-white border border-gray-100 p-4 rounded-xl shadow-sm hover:shadow-md transition">
                              <div className="flex justify-between items-start mb-2">
                                <p className="text-[10px] font-black uppercase tracking-widest text-[#131317]">{t.id.slice(0,14)}</p>
                                <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded border ${t.status === 'Closed' ? 'bg-gray-100 text-gray-600 border-gray-200' : 'bg-blue-50 text-blue-600 border-blue-200'}`}>{t.status}</span>
                              </div>
                              <p className="font-bold text-xs text-[#131317] mb-1 truncate">{t.productName}</p>
                              <p className="text-[10px] text-gray-500 font-medium line-clamp-2 leading-relaxed bg-gray-50 p-2 rounded-lg mt-2 border border-gray-100">"{t.issueSummary}"</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>

                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* MODAL UBAH OTORITAS & PERMISSION */}
        {selectedUser && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
            <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
              <div className="p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50 shrink-0">
                <div>
                  <h2 className="text-sm font-black uppercase tracking-widest">Edit Otoritas Akun</h2>
                  <p className="text-xs text-gray-500 mt-0.5">{selectedUser.fullName || `${selectedUser.firstName || 'Guest'} ${selectedUser.lastName || ''}`.trim()} · {selectedUser.email}</p>
                </div>
                <button onClick={() => setSelectedUser(null)} className="text-gray-400 hover:text-black"><X size={18}/></button>
              </div>

              <div className="overflow-y-auto flex-1 p-6 space-y-6">
                {/* NAMA */}
                <div>
                  <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">Nama Lengkap</p>
                  <input
                    type="text"
                    value={editName}
                    onChange={e => setEditName(e.target.value)}
                    placeholder="Nama lengkap"
                    className="w-full border-2 border-gray-200 p-2.5 rounded-xl text-sm font-bold outline-none focus:border-black transition"
                  />
                  <p className="text-[10px] text-gray-400 mt-1.5">Buat benerin salah ketik pas daftar/ajuin servis — nggak perlu bikin akun ulang.</p>
                </div>

                {/* NO. WA STAF */}
                {editRole !== 'CUSTOMER' && (
                  <div>
                    <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">No. WhatsApp Staf</p>
                    <input
                      type="tel"
                      value={editWaNumber}
                      onChange={e => setEditWaNumber(e.target.value.replace(/[^0-9+]/g, ''))}
                      placeholder="0812xxxxxxxx"
                      className="w-full border-2 border-gray-200 p-2.5 rounded-xl text-sm font-bold outline-none focus:border-black transition"
                    />
                    <p className="text-[10px] text-gray-400 mt-1.5">Tujuan WA otomatis — staf After Sales menerima pengingat unit servis yang belum diambil.</p>
                  </div>
                )}

                {/* ROLE */}
                <div>
                  <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Role / Jabatan</p>
                  <div className="grid grid-cols-2 gap-2">
                    {ROLES.map(r => (
                      <label key={r.value} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${editRole === r.value ? 'border-black bg-gray-50 shadow-sm' : 'border-gray-200 hover:border-gray-300'}`}>
                        <input type="radio" name="role" value={r.value} checked={editRole === r.value} onChange={() => handleRoleChange(r.value)} className="mt-0.5 accent-black shrink-0"/>
                        <div>
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-black tracking-widest uppercase ${r.color}`}>{r.label}</span>
                          <p className="text-[9px] text-gray-400 mt-1 leading-relaxed">{r.desc}</p>
                        </div>
                      </label>
                    ))}
                  </div>
                  <p className="text-[9px] text-gray-400 mt-2 font-medium">Role menentukan tampilan default. Permission di bawah bisa di-override per akun.</p>
                </div>

                {/* PERMISSIONS */}
                <div>
                  <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Permission Akses Modul</p>
                  <div className="grid grid-cols-2 gap-2">
                    {PERM_LIST.map(({ key, label, icon: Icon }) => (
                      <label key={key} className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition ${editPermissions[key] ? 'border-green-400 bg-green-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                        <input type="checkbox" checked={!!editPermissions[key]} onChange={() => togglePerm(key)} className="accent-green-600 w-4 h-4 shrink-0"/>
                        <Icon size={14} className={editPermissions[key] ? 'text-green-600' : 'text-gray-400'}/>
                        <span className={`text-[11px] font-bold ${editPermissions[key] ? 'text-green-800' : 'text-gray-500'}`}>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* TOKO */}
                {editRole !== 'CUSTOMER' && (
                  <div>
                    <p className="text-[10px] font-black text-indigo-500 uppercase tracking-widest mb-2">Penempatan Cabang / Toko</p>
                    <select value={editStoreId} onChange={e => setEditStoreId(e.target.value)} className="w-full border-2 border-indigo-100 p-2.5 rounded-xl text-sm font-bold bg-white cursor-pointer outline-none focus:border-indigo-500">
                      <option value="">-- Pilih Toko Penugasan --</option>
                      {storesList.map(store => (
                        <option key={store.id} value={store.id}>{store.name} ({store.type})</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="p-5 border-t border-gray-100 shrink-0">
                <button onClick={handleSaveAuthority} disabled={savingAuth} className="w-full bg-black text-white py-3 rounded-xl font-bold text-[11px] uppercase tracking-widest hover:bg-gray-800 transition disabled:opacity-50">
                  {savingAuth ? 'Menyimpan...' : 'Update Otoritas & Permission'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* [+] MODAL TAMBAH STAF BARU — satu-satunya jalur bikin akun staf (register terbuka sudah ditutup) */}
        {addStaffModal && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[110] p-4 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
              <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50/70 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-black/5 text-black flex items-center justify-center">
                    <UserPlus size={20} />
                  </div>
                  <div>
                    <h3 className="font-black text-lg">Tambah Staf Baru</h3>
                    <p className="text-xs text-gray-500">Akun langsung aktif, staf tinggal atur password lewat email.</p>
                  </div>
                </div>
                <button onClick={() => setAddStaffModal(false)} className="p-2 hover:bg-gray-100 rounded-full"><X size={18} /></button>
              </div>
              <div className="p-6 overflow-y-auto space-y-4 text-sm">
                <div className="flex flex-col gap-1.5">
                  <label className="font-bold uppercase text-[10px] text-gray-400 tracking-wider">Nama Lengkap</label>
                  <input type="text" value={addStaffForm.fullName} onChange={e => setAddStaffForm({ ...addStaffForm, fullName: e.target.value })}
                    className="border p-3 rounded-lg outline-none focus:border-black" placeholder="Misal: Fahrezy" />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="font-bold uppercase text-[10px] text-gray-400 tracking-wider">Email</label>
                  <input type="email" value={addStaffForm.email} onChange={e => setAddStaffForm({ ...addStaffForm, email: e.target.value })}
                    className="border p-3 rounded-lg outline-none focus:border-black" placeholder="staf@bose.id" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1.5">
                    <label className="font-bold uppercase text-[10px] text-gray-400 tracking-wider">Role</label>
                    <select value={addStaffForm.role} onChange={e => setAddStaffForm({ ...addStaffForm, role: e.target.value })}
                      className="border p-3 rounded-lg outline-none focus:border-black bg-white">
                      {ROLES.filter(r => r.value !== 'CUSTOMER').map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="font-bold uppercase text-[10px] text-gray-400 tracking-wider">Penempatan Toko</label>
                    <select value={addStaffForm.storeId} onChange={e => setAddStaffForm({ ...addStaffForm, storeId: e.target.value })}
                      className="border p-3 rounded-lg outline-none focus:border-black bg-white">
                      <option value="">-- Pilih Toko --</option>
                      {storesList.length === 0 && <option value="gudang-utama">Gudang Utama (Default)</option>}
                      {storesList.map(s => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs font-bold text-gray-600">
                  <input type="checkbox" checked={addStaffForm.isSupervisor} onChange={e => setAddStaffForm({ ...addStaffForm, isSupervisor: e.target.checked })} />
                  Supervisor cabang
                </label>
                <p className="text-[11px] text-gray-400">
                  Akses POS/Inventory/dll mengikuti default role di atas — bisa disesuaikan lagi lewat tombol &quot;Otoritas&quot; setelah akun aktif.
                </p>
              </div>
              <div className="p-6 border-t border-gray-100 bg-gray-50/70 shrink-0">
                <button onClick={handleCreateStaff} disabled={isCreatingStaff}
                  className="w-full bg-black text-white p-4 rounded-lg font-bold uppercase tracking-widest text-xs hover:bg-gray-800 transition disabled:bg-gray-300">
                  {isCreatingStaff ? 'Memproses...' : 'Buat Akun Staf'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* [+] MODAL RESET PASSWORD (SINGLE & BULK) */}
        {resetModal && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[110] p-4 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white w-full max-w-lg rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
              <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50/70 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center">
                    <KeyRound size={20} />
                  </div>
                  <div>
                    <h2 className="text-lg font-black uppercase tracking-tight text-[#131317]">
                      {resetModal.uids.length > 1 ? `Bulk Reset Password (${resetModal.uids.length} Akun)` : 'Reset Password Akun'}
                    </h2>
                    <p className="text-xs text-gray-500 font-medium">
                      {resetModal.uids.length === 1 ? resetModal.users[0]?.name : `${resetModal.uids.length} akun terpilih`}
                    </p>
                  </div>
                </div>
                <button onClick={() => setResetModal(null)} className="text-gray-400 hover:text-black p-2 rounded-full hover:bg-gray-100 transition">
                  <X size={18} />
                </button>
              </div>

              <div className="p-6 overflow-y-auto space-y-5 flex-1">
                {/* LIST AKUN TERPILIH */}
                <div>
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-2">
                    Target Akun ({resetModal.users.length})
                  </label>
                  <div className="max-h-28 overflow-y-auto border border-gray-100 rounded-xl p-2 bg-gray-50/50 space-y-1">
                    {resetModal.users.map((u, idx) => (
                      <div key={idx} className="flex justify-between items-center text-xs px-2.5 py-1.5 bg-white rounded-lg border border-gray-100">
                        <span className="font-bold text-gray-800 truncate max-w-[200px]">{u.name}</span>
                        <span className="text-gray-400 text-[11px] font-mono truncate">{u.email}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* METODE RESET */}
                <div>
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-2">
                    Metode Reset
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setResetModal({ ...resetModal, mode: 'DIRECT' })}
                      className={`p-3.5 rounded-xl border text-left transition flex flex-col justify-between ${resetModal.mode === 'DIRECT' ? 'border-black bg-gray-50 shadow-sm' : 'border-gray-200 hover:border-gray-300'}`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-black uppercase tracking-wider text-black">Set Langsung</span>
                        {resetModal.mode === 'DIRECT' && <span className="w-2 h-2 rounded-full bg-blue-600"></span>}
                      </div>
                      <p className="text-[10px] text-gray-500 leading-tight">Password langsung berubah di sistem (disarankan untuk staf toko).</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setResetModal({ ...resetModal, mode: 'EMAIL' })}
                      className={`p-3.5 rounded-xl border text-left transition flex flex-col justify-between ${resetModal.mode === 'EMAIL' ? 'border-black bg-gray-50 shadow-sm' : 'border-gray-200 hover:border-gray-300'}`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-black uppercase tracking-wider text-black">Link Email</span>
                        {resetModal.mode === 'EMAIL' && <span className="w-2 h-2 rounded-full bg-blue-600"></span>}
                      </div>
                      <p className="text-[10px] text-gray-500 leading-tight">Kirim email instruksi ganti password ke masing-masing pengguna.</p>
                    </button>
                  </div>
                </div>

                {/* INPUT PASSWORD JIKA DIRECT */}
                {resetModal.mode === 'DIRECT' && (
                  <div className="space-y-2">
                    <div className="flex justify-between items-center">
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                        Password Baru <span className="text-red-500">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setNewPasswordInput('boseindo26')}
                        className="text-[10px] font-bold text-blue-600 hover:text-blue-800 underline uppercase tracking-wider"
                      >
                        Gunakan "boseindo26"
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showPasswordText ? "text" : "password"}
                        value={newPasswordInput}
                        onChange={e => setNewPasswordInput(e.target.value)}
                        placeholder="Minimal 6 karakter"
                        className="w-full border-2 border-gray-200 pr-10 pl-3.5 py-2.5 rounded-xl font-bold text-sm outline-none focus:border-black transition"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPasswordText(!showPasswordText)}
                        className="absolute right-3 top-3 text-gray-400 hover:text-black transition"
                        title={showPasswordText ? "Sembunyikan" : "Tampilkan"}
                      >
                        {showPasswordText ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    <p className="text-[10px] text-gray-400">Semua akun terpilih akan direset password-nya menjadi password ini.</p>
                  </div>
                )}
              </div>

              <div className="p-6 border-t border-gray-100 bg-gray-50 flex gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setResetModal(null)}
                  className="flex-1 border border-gray-300 text-gray-700 py-3 rounded-xl font-bold text-xs uppercase tracking-widest hover:bg-gray-100 transition"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleExecuteReset}
                  disabled={isResetting}
                  className="flex-1 bg-black text-white py-3 rounded-xl font-bold text-xs uppercase tracking-widest hover:bg-gray-800 transition disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {isResetting ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Memproses...
                    </>
                  ) : (
                    <>
                      <KeyRound size={14} /> Terapkan Reset
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }