/**
 * Satu-satunya sumber menu & hak akses panel admin. Dipakai penjaga rute, Beranda,
 * panel Menu, navbar bawah, dan tab Service Center — jangan menyalin aturannya ke tempat lain.
 * Ini hanya penjaga tampilan; perlindungan data tetap di firestore.rules & API route.
 */
export type AdminAgent = { role?: string; permissions?: Record<string, boolean> | null } | null | undefined;

export function canAccessPath(role: string, permissions: Record<string, boolean> | null, pathname: string): boolean {
  const seg = pathname.replace(/^\/admin9726\/?/, '').split('/')[0];
  if (!seg || seg === 'ringkasan') return true; // Beranda & Ringkasan (isi Ringkasan menyesuaikan role)
  if (permissions?.viewerOnly) {
    return ['orders', 'service', 'inventory', 'promos', 'reviews', 'store-reviews', 'analytics'].includes(seg);
  }
  if (seg === 'ganti-unit') return true; // semua staf bisa mengajukan; siapa boleh apa ditegakkan server (lib/replacement)
  const superOnly = ['stores', 'customers', 'staff'];
  const adminLevel = ['orders', 'pos', 'promos', 'reviews', 'inventory', 'store-reviews', 'analytics', 'po', 'stock-alerts'];
  const service = ['service', 'resepsionis', 'printer', 'warranty'];
  const isSuper = role === 'SUPERADMIN';
  const isViewerOnly = !!permissions?.viewerOnly;
  const isAdminLevel = isSuper || role === 'ADMIN';
  if (seg === 'chat' || seg === 'qna') return false;
  if (seg === 'opname' || seg === 'jadwal' || seg === 'penawaran') return isAdminLevel || role === 'SALES';
  if (superOnly.includes(seg)) return isSuper;
  if (adminLevel.includes(seg)) return isAdminLevel;
  if (seg === 'part-requests') return permissions ? !!permissions.partRequest : isAdminLevel;
  if (service.includes(seg)) return isAdminLevel || role === 'AFTER_SALES' || role === 'TECH';
  return isAdminLevel; // halaman lain yang belum dipetakan: default tertutup untuk non-admin
}

/** Hak akses di dalam Service Center. */
export function getServiceAccess(agent: AdminAgent) {
  const role = agent?.role ?? '';
  const p = agent?.permissions;
  const isViewerOnly = !!p?.viewerOnly;
  const isTechnician = !isViewerOnly && role === 'TECH';
  const isAfterSales = !isViewerOnly && (role === 'AFTER_SALES' || role === 'SUPERADMIN');
  const isRetailAdmin = !isViewerOnly && role === 'ADMIN';
  // Permission granular — fallback ke role jika permissions belum diset.
  const canAccessSpareparts = !isViewerOnly && (p ? !!p.spareparts : ['SUPERADMIN', 'ADMIN', 'TECH'].includes(role));
  const canAccessTechWorkspace = !isViewerOnly && (p ? !!p.techwork : isTechnician);
  // Murni izin manual (Users & Staff); SUPERADMIN selalu punya.
  const canAccessTeamPerformance = !isViewerOnly && (role === 'SUPERADMIN' || !!p?.teamPerformance);
  const canAccessTechAreaManager = !isViewerOnly && (role === 'SUPERADMIN' || !!p?.techAreaManager);
  const canAccessRequestApprovals = !isViewerOnly && (role === 'SUPERADMIN' || !!p?.requestApprovals);
  const canAccessSparepartApproval = !isViewerOnly && (role === 'SUPERADMIN' || !!p?.sparepartApproval);
  // Frontliner: mode lihat saja; Receptionist / Admin Cabang: meja resepsionis & toko sederhana.
  const canAccessFrontliner = !!p?.frontliner || isViewerOnly;
  const canAccessReception = !isViewerOnly && (!!p?.receptionist || canAccessFrontliner || isRetailAdmin);
  const useDedicatedReception = !isViewerOnly && role !== 'SUPERADMIN' && canAccessReception;
  const frontDesk = isAfterSales || isRetailAdmin || canAccessFrontliner;
  const techAccess = canAccessTechWorkspace || (!isViewerOnly && role === 'SUPERADMIN');
  const warehouseAccess = canAccessSpareparts || canAccessSparepartApproval;
  // Paket Cabang (Transit) = penerimaan di Service Center, bukan kerjaan toko.
  // Akun lama belum punya kunci `branchTransit`: After Sales tetap boleh sampai diatur manual.
  const canAccessBranchTransit = !isViewerOnly && (role === 'SUPERADMIN' || (p?.branchTransit ?? role === 'AFTER_SALES'));
  const canAccessReports = isAfterSales || isRetailAdmin || canAccessTeamPerformance || warehouseAccess || isViewerOnly;
  // Dashboard Summary Service: After Sales otomatis, role lain lewat centang di User & Staf.
  const canAccessSummaryService = isAfterSales || !!p?.summaryService || isViewerOnly;
  // KPI memuat nominal bonus: Superadmin atau dicentang manual.
  const canAccessKpi = !isViewerOnly && (role === 'SUPERADMIN' || !!p?.serviceKpi);
  return {
    isViewerOnly, isTechnician, isAfterSales, isRetailAdmin, canAccessSpareparts, canAccessTechWorkspace, canAccessTeamPerformance,
    canAccessTechAreaManager, canAccessRequestApprovals, canAccessSparepartApproval, canAccessFrontliner, canAccessReception, useDedicatedReception,
    frontDesk, techAccess, warehouseAccess, canAccessReports, canAccessBranchTransit, canAccessSummaryService, canAccessKpi,
  };
}

export type ServiceTab = { id: string; label: string; group: string; show: boolean; primary?: boolean };

/** Tab Service Center yang boleh dibuka agent ini. */
export function getServiceTabs(agent: AdminAgent): ServiceTab[] {
  const a = getServiceAccess(agent);
  const hasMultiplePerf =
    [a.canAccessTeamPerformance, a.isAfterSales && !a.canAccessFrontliner, a.techAccess].filter(Boolean).length > 1;
  const tabs: ServiceTab[] = [
    { id: 'dashboard', label: 'Dashboard', group: 'Operasional', show: a.isAfterSales || a.canAccessReports || a.canAccessSummaryService || a.canAccessKpi, primary: true },
    { id: 'kanban', label: a.canAccessFrontliner ? 'Ticket Manager (Lihat)' : 'Ticket Manager', group: 'Operasional', show: (a.isAfterSales && !a.useDedicatedReception) || a.isViewerOnly, primary: true },
    { id: 'admin_chat', label: 'Chat Room', group: 'Operasional', show: a.isAfterSales && !a.canAccessFrontliner && !a.useDedicatedReception, primary: true },
    { id: 'area_manager', label: 'Area Manager', group: 'Operasional', show: (a.isAfterSales && !a.canAccessFrontliner) || a.canAccessTeamPerformance || a.canAccessTechAreaManager || a.techAccess, primary: (a.isAfterSales && !a.canAccessFrontliner) || a.canAccessTeamPerformance || a.canAccessTechAreaManager },
    { id: 'tech_kanban', label: 'Workspace', group: 'Teknisi', show: a.techAccess, primary: true },
    // Gabungkan Arsip Master + Arsip Saya dalam 1 menu saat punya akses After Sales (sub-filter ada di dalam halaman)
    { id: 'master_archive', label: 'Arsip', group: 'Operasional', show: a.isAfterSales || a.isViewerOnly },
    { id: 'tech_archive', label: 'Arsip Saya', group: 'Teknisi', show: a.techAccess && !a.isAfterSales, primary: !a.isAfterSales },
    { id: 'warranty', label: 'Garansi', group: 'Operasional', show: a.isAfterSales || a.isViewerOnly },
    // Gabungkan Performa Tim + CS + Teknisi dalam 1 menu saat punya > 1 peran performa
    {
      id: 'performance',
      label: 'Performa',
      group: 'Operasional',
      show: hasMultiplePerf,
    },
    { id: 'team_performance', label: 'Performa Tim', group: 'Operasional', show: !hasMultiplePerf && a.canAccessTeamPerformance },
    { id: 'cs_dashboard', label: 'Performa Saya', group: 'Operasional', show: !hasMultiplePerf && a.isAfterSales && !a.canAccessFrontliner },
    { id: 'tech_dashboard', label: 'Performa Saya', group: 'Teknisi', show: !hasMultiplePerf && a.techAccess },
    { id: 'request_approvals', label: 'Approval Ambil Tiket', group: 'Operasional', show: a.canAccessRequestApprovals },
    // Gabungkan ACC Sparepart + Pinjaman Toko + Katalog Sparepart dalam 1 hub Sparepart & Gudang
    { id: 'warehouse', label: 'Sparepart & Gudang', group: 'Operasional', show: a.warehouseAccess },
    { id: 'settings', label: 'Pengaturan', group: 'Sistem', show: a.isAfterSales },
  ];
  return tabs.filter((t) => t.show);
}

export type NavCounts = {
  orders: number; stockAlerts: number; warranty: number; serviceChats: number;
  requestTake: number; partApproval: number; partLoans: number; replacement?: number; replacementOn?: boolean;
};

export type NavLink = { id: string; label: string; desc: string; href: string; badge?: number };
export type NavSection = { title: string; items: NavLink[] };
/** Satu kotak di Beranda = satu fungsi kerja. `items` = semua menu di dalamnya (rata). */
export type NavGroup = { id: string; label: string; desc: string; sections: NavSection[]; items: NavLink[] };

/**
 * Siapa yang memakai: menentukan URUTAN menu (kolom yang otomatis terbuka) dan navbar bawah.
 * Tidak memberi atau mencabut akses apa pun — akses tetap dari aturan di atas.
 */
export type Persona = 'sales' | 'management' | 'aftersales' | 'teknisi' | 'gudang';

export function getPersona(role: string, permissions: Record<string, boolean> | null): Persona {
  if (role === 'SUPERADMIN') return 'management';
  if (role === 'TECH') return 'teknisi';
  if (role === 'AFTER_SALES') {
    // Akun yang tugasnya gudang sparepart: punya ACC sparepart, tanpa front desk & workspace teknisi.
    return permissions?.sparepartApproval && !permissions.frontdesk && !permissions.techwork ? 'gudang' : 'aftersales';
  }
  return 'sales'; // ADMIN (staff toko), SALES, CASHIER
}

export const PERSONA_LABEL: Record<Persona, string> = {
  sales: 'Sales toko', management: 'Management', aftersales: 'After sales', teknisi: 'Teknisi', gudang: 'Gudang sparepart',
};

const GROUP_ORDER: Record<Persona, string[]> = {
  sales: ['sales', 'service', 'gudang', 'it'],
  management: ['sales', 'service', 'gudang', 'it'],
  aftersales: ['service', 'gudang', 'sales', 'it'],
  teknisi: ['service', 'gudang', 'sales', 'it'],
  gudang: ['gudang', 'service', 'sales', 'it'],
};

/** Menu seluruh panel admin, sudah disaring sesuai hak akses & diurutkan per pemakai. Kelompok kosong dibuang. */
export function getAdminGroups(role: string, permissions: Record<string, boolean> | null, counts: NavCounts): NavGroup[] {
  const serviceTabs = new Map(
    canAccessPath(role, permissions, '/admin9726/service') ? getServiceTabs({ role, permissions }).map((t) => [t.id, t]) : []
  );
  const isSuper = role === 'SUPERADMIN';
  const isViewerOnly = !!permissions?.viewerOnly;
  const isAdminLevel = isSuper || role === 'ADMIN';

  const persona = getPersona(role, permissions);
  const a = getServiceAccess({ role, permissions });
  const tab = (id: string, desc: string, label?: string, badge?: number): NavLink | null => {
    const t = serviceTabs.get(id);
    return t ? { id, label: label ?? t.label, desc, href: `/admin9726/service?tab=${id}`, badge } : null;
  };
  const hasWarehouse = serviceTabs.has('warehouse');
  const hasPerfHub = serviceTabs.has('performance');
  const perfLink = (id: string, desc: string, label: string): NavLink | null => {
    if (tab(id, desc, label)) return tab(id, desc, label);
    if (hasPerfHub) return { id, label, desc, href: `/admin9726/service?tab=${id}` };
    return null;
  };
  const whLink = (id: string, label: string, desc: string, badge?: number): NavLink | null => {
    if (!hasWarehouse) return null;
    if (id === 'sparepart_approvals' && !a.canAccessSparepartApproval) return null;
    return { id, label, desc, href: `/admin9726/service?tab=${id}`, badge };
  };
  const techArchiveLink = tab('tech_archive', 'Riwayat kerjaan teknisi', 'Arsip Saya (Teknisi)') ||
    (a.techAccess && serviceTabs.has('master_archive') ? { id: 'tech_archive', label: 'Arsip Saya (Teknisi)', desc: 'Riwayat kerjaan teknisi', href: '/admin9726/service?tab=tech_archive' } : null);
  const page = (id: string, label: string, desc: string, path: string, show: boolean, badge?: number): NavLink | null =>
    show && canAccessPath(role, permissions, path) ? { id, label, desc, href: path, badge } : null;
  const readOnlyTickets = !!permissions?.frontliner;

  type Raw = { id: string; label: string; desc: string; sections: [string, (NavLink | null)[]][] };
  const groups: Raw[] = [
    { id: 'sales', label: 'Sales', desc: 'Jualan di toko & website, stok, dan pelanggan', sections: [
      ['Jualan', [
        page('pos', 'Kasir Toko (POS)', 'Transaksi jual di toko', '/admin9726/pos', isAdminLevel),
        page('penawaran', 'Penawaran', 'Buat, pantau, dan unduh penawaran harga', '/admin9726/penawaran', isAdminLevel || role === 'SALES'),
        page('orders', 'Order Web', 'Pesanan dari website: proses dan kirim', '/admin9726/orders', isAdminLevel, counts.orders),
        page('promos', 'Voucher Campaign', 'Buat dan atur voucher', '/admin9726/promos', isAdminLevel),
      ]],
      ['Stok toko', [
        page('inventory', 'Inventory', 'Stok produk per toko', '/admin9726/inventory', isAdminLevel, counts.stockAlerts),
        page('opname', 'Stock Opname', 'Hitung barang fisik, cocokkan dengan Accurate', '/admin9726/opname', !isViewerOnly && (isAdminLevel || role === 'SALES')),
      ]],
      ['Teknisi', [
        page('jadwal', 'Jadwal Teknisi', 'Ajukan survey atau pemasangan', '/admin9726/jadwal', !isViewerOnly && (isAdminLevel || role === 'SALES')),
      ]],
      ['Pelanggan', [
        page('reviews', 'Ulasan Produk', 'Moderasi ulasan dan rating produk', '/admin9726/reviews', isAdminLevel),
        page('store-reviews', 'Review Toko', 'Ulasan untuk toko', '/admin9726/store-reviews', isAdminLevel),
      ]],
      ['Laporan penjualan', [
        page('ringkasan', 'Ringkasan Penjualan', 'Angka penjualan dan order', '/admin9726/ringkasan', true),
        page('analytics', 'Analitik Web & Tag', 'Pengunjung dan tag website', '/admin9726/analytics', isAdminLevel),
      ]],
    ] },
    { id: 'service', label: persona === 'sales' ? 'Servis Pelanggan' : 'Service Center', desc: 'Tiket servis, chat pelanggan, dan kerjaan teknisi', sections: [
      ['Tiket & chat', [
        page('resepsionis', 'Meja Resepsionis & Toko', 'Terima unit, QR self check-in, & verifikasi keluar', '/admin9726/resepsionis', a.canAccessReception || a.isAfterSales),
        tab('kanban', readOnlyTickets ? 'Lihat status tiket dan terima unit walk-in' : 'Daftar tiket, terima unit, ubah status', undefined, counts.serviceChats),
        tab('admin_chat', 'Balas chat pelanggan servis'),
        tab('area_manager', 'Audit bottleneck & pertanyakan tiket mandek (Teknisi & After Sales)', 'Area Manager'),
        tab('warranty', 'Pengajuan dan verifikasi garansi', undefined, counts.warranty),
        tab('dashboard', 'Ringkasan tiket dan pembayaran servis', 'Dashboard Service'),
        tab('master_archive', 'Tiket yang sudah selesai', 'Arsip'),
      ]],
      ['Teknisi', [
        tab('tech_kanban', 'Antrean dan pengerjaan unit', 'Workspace Teknisi'),
        techArchiveLink,
      ]],
      ['Persetujuan', [
        // Selama saklarnya mati, menu hanya terlihat Management (tempat menyalakannya).
        page('ganti-unit', 'Ganti Unit Baru', !counts.replacementOn ? 'Belum diaktifkan — hanya Management yang melihat' : persona === 'sales' ? 'Ajukan dan pantau klaim ganti unit' : 'Pengajuan, verifikasi teknisi, ACC, dan pengiriman', '/admin9726/ganti-unit', !!counts.replacementOn || isSuper, counts.replacement),
        tab('request_approvals', 'ACC permintaan ambil tiket duluan', undefined, counts.requestTake),
      ]],
      ['Performa', [
        perfLink('team_performance', 'Kinerja CS dan teknisi', 'Performa Tim'),
        perfLink('cs_dashboard', 'Kinerja saya di tiket pelanggan', 'Performa CS Saya'),
        perfLink('tech_dashboard', 'Kinerja saya sebagai teknisi', 'Performa Teknisi Saya'),
      ]],
      ['Aturan servis', [
        tab('settings', 'Pengaturan alur dan data servis', 'Pengaturan Service'),
      ]],
    ] },
    { id: 'gudang', label: 'Gudang & Sparepart', desc: 'Minta, setujui, dan pantau sparepart', sections: [
      ['Persetujuan', [
        whLink('sparepart_approvals', 'ACC Sparepart', 'ACC permintaan sparepart', counts.partApproval),
      ]],
      ['Sparepart', [
        page('part-requests', 'Request Sparepart', 'Minta kiriman sparepart ke gudang', '/admin9726/part-requests', permissions ? !!permissions.partRequest : isAdminLevel),
        whLink('warehouse_inventory', 'Katalog Sparepart', 'Stok dan daftar sparepart'),
        whLink('store_part_loans', 'Pinjaman Toko', 'Sparepart yang dipinjam toko', counts.partLoans),
      ]],
    ] },
    { id: 'it', label: 'IT & Pengaturan', desc: 'Akun, hak akses, cabang, dan printer', sections: [
      ['Akun & akses', [
        page('customers', 'User & Staf', 'Role dan hak akses tiap akun', '/admin9726/customers', isSuper),
        page('register', 'Daftar Admin', 'Buat akun admin baru', '/admin9726/register', isSuper),
      ]],
      ['Sistem', [
        page('stores', 'Cabang', 'Data toko dan cabang', '/admin9726/stores', isSuper),
        page('printer', 'Printer', 'Pengaturan printer', '/admin9726/printer', canAccessPath(role, permissions, '/admin9726/printer')),
      ]],
    ] },
  ];

  const order = GROUP_ORDER[persona];
  return groups
    .map(({ sections, ...g }) => {
      const kept = sections
        .map(([title, list]) => ({ title, items: list.filter((i): i is NavLink => i !== null) }))
        .filter((sec) => sec.items.length > 0);
      // Teknisi: bagian teknisi (workspace-nya sendiri) paling atas.
      if (persona === 'teknisi') kept.sort((a, b) => Number(b.title === 'Teknisi') - Number(a.title === 'Teknisi'));
      return { ...g, sections: kept, items: kept.flatMap((sec) => sec.items) };
    })
    .filter((g) => g.items.length > 0)
    .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

export const groupBadge = (g: NavGroup) => g.items.reduce((n, i) => n + (i.badge ?? 0), 0);
