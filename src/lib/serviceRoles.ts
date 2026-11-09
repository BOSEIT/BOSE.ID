// Aturan akses bersama buat modul servis admin — satu tempat biar Kanban, panel tiket,
// dan Chat Room nggak punya versi sendiri-sendiri.

export const isTechnicianAgent = (agent: any): boolean =>
  (agent?.role || '').toLowerCase().includes('tech') ||
  (agent?.division || '').toLowerCase().includes('tech') ||
  !!agent?.email?.startsWith('tech');

// Frontliner = mode lihat saja: nggak bisa chat, edit data, atau ubah status dari panel
// tiket, termasuk kalau panelnya dibuka dari notifikasi.
export const isFrontlinerAgent = (agent: any): boolean => !!agent?.permissions?.frontliner;

// Staff Front Desk: Retail Admin & After Sales (plus SUPERADMIN), bukan teknisi dan bukan
// yang lagi di-downgrade ke Frontliner.
export const isFrontDeskAgent = (agent: any): boolean =>
  ['SUPERADMIN', 'AFTER_SALES', 'ADMIN'].includes(agent?.role) && !isFrontlinerAgent(agent);

// Simpan biaya langsung tanpa ACC pelanggan cuma boleh dari Front Desk.
export const canDirectSaveCost = isFrontDeskAgent;

// Admin Chat Room cuma ada di sidebar After Sales & SUPERADMIN.
export const canOpenChatRoom = (agent: any): boolean =>
  ['SUPERADMIN', 'AFTER_SALES'].includes(agent?.role) && !isFrontlinerAgent(agent);
