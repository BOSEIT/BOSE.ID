// Aturan akses bersama buat modul servis admin — satu tempat biar Kanban, panel tiket,
// dan Chat Room nggak punya versi sendiri-sendiri.

export type ServiceAgentLike = {
  role?: string | null;
  division?: string | null;
  email?: string | null;
  permissions?: Record<string, boolean> | null;
} | null | undefined;

export const isTechnicianAgent = (agent: ServiceAgentLike): boolean =>
  (agent?.role || '').toLowerCase().includes('tech') ||
  (agent?.division || '').toLowerCase().includes('tech') ||
  !!agent?.email?.startsWith('tech');

// Frontliner = mode lihat saja: nggak bisa chat, edit data, atau ubah status dari panel
// tiket, termasuk kalau panelnya dibuka dari notifikasi.
export const isFrontlinerAgent = (agent: ServiceAgentLike): boolean => !!agent?.permissions?.frontliner;

// Akun khusus Meja Resepsionis / Admin Toko yang memakai UI sederhana (terima & verifikasi keluar).
export const isReceptionModeAgent = (agent: ServiceAgentLike): boolean => {
  if (!agent) return false;
  if (agent.permissions?.receptionist || agent.permissions?.frontliner) return true;
  return agent.role === 'ADMIN';
};

// Staff Front Desk: Retail Admin & After Sales (plus SUPERADMIN), bukan teknisi dan bukan
// yang lagi di-downgrade ke Frontliner.
export const isFrontDeskAgent = (agent: ServiceAgentLike): boolean =>
  ['SUPERADMIN', 'AFTER_SALES', 'ADMIN'].includes(agent?.role || '') && !isFrontlinerAgent(agent);

// Simpan biaya langsung tanpa ACC pelanggan cuma boleh dari Front Desk.
export const canDirectSaveCost = isFrontDeskAgent;

// Admin Chat Room cuma ada di sidebar After Sales & SUPERADMIN.
export const canOpenChatRoom = (agent: ServiceAgentLike): boolean =>
  ['SUPERADMIN', 'AFTER_SALES'].includes(agent?.role || '') && !isFrontlinerAgent(agent);

const TECH_SUPERVISOR_EMAILS = new Set(['it@bettersound.co.id']);

// Akun manajemen/IT khusus yang diizinkan memproses, memindahkan, dan mengedit
// tiket milik teknisi mana pun di Area Kerja Teknisi (bukan sekadar mode lihat-saja).
export const canOverrideTechOwnership = (agent: ServiceAgentLike): boolean => {
  if (!agent || isFrontlinerAgent(agent)) return false;
  const email = String(agent?.email || '').trim().toLowerCase();
  return TECH_SUPERVISOR_EMAILS.has(email);
};

// Hak melihat & mengawasi Area Manager untuk SEMUA teknisi:
// berlaku untuk SUPERADMIN, After Sales non-frontliner, pengawas Performa Tim,
// atau user yang secara eksplisit ditunjuk lewat izin `techAreaManager` / supervisor IT.
// Jika false (teknisi biasa), Area Manager hanya menampilkan tiket miliknya + antrean belum diambil beserta konteksnya.
export const canManageAllTechArea = (agent: ServiceAgentLike): boolean => {
  if (!agent || isFrontlinerAgent(agent)) return false;
  if (agent.role === 'SUPERADMIN') return true;
  if (agent.role === 'AFTER_SALES') return true;
  if (agent.permissions?.teamPerformance || agent.permissions?.techAreaManager) return true;
  return canOverrideTechOwnership(agent);
};
