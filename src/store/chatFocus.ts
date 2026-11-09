import { create } from 'zustand';

// Dipakai halaman chatroom customer (service/[id], breville/service) buat
// nyembunyiin LiveChatWidget global selama customer lagi di ruang chat —
// biar nggak numpuk sama UI chat servis dan lebih lega. Nggak di-persist,
// reset otomatis tiap ganti halaman/reload.
interface ChatFocusState {
  isChatFocused: boolean;
  setChatFocused: (v: boolean) => void;
}

export const useChatFocusStore = create<ChatFocusState>((set) => ({
  isChatFocused: false,
  setChatFocused: (v) => set({ isChatFocused: v }),
}));
