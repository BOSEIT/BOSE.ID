import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
// [+] Tambahkan 'Firestore' ke dalam daftar import ini
import { getFirestore, initializeFirestore, Firestore } from "firebase/firestore";
import { getStorage } from 'firebase/storage';
import { initializeAppCheck, ReCaptchaEnterpriseProvider, getToken, AppCheck } from 'firebase/app-check';

const firebaseConfig = {
  apiKey: "AIzaSyBOXDMIGsNN2mOgSR82ifw4sgl21YlrJGA",
  authDomain: "bose-4f566.firebaseapp.com",
  projectId: "bose-4f566",
  storageBucket: "bose-4f566.firebasestorage.app",
  messagingSenderId: "432800263295",
  appId: "1:432800263295:web:36b3d54a930a445184234a",
  measurementId: "G-YS0HYGZ8YG"
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
const storage = getStorage(app);

// [+] Beritahu TypeScript bahwa db memiliki tipe data 'Firestore'
let db: Firestore;

try {
  db = initializeFirestore(app, {
    experimentalForceLongPolling: true,
  });
} catch (error) {
  db = getFirestore(app);
}

let appCheck: AppCheck | null = null;
if (typeof window !== 'undefined' && process.env.NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY) {
  if (process.env.NODE_ENV !== 'production') {
    // Token debug App Check untuk localhost/preview, biar dev nggak ketolak reCAPTCHA
    (self as typeof self & { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  }
  try {
    appCheck = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(process.env.NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (error) {
    console.error('App Check gagal diinisialisasi', error);
  }
}

// Ambil token App Check untuk dikirim sebagai header X-Firebase-AppCheck ke API route sensitif (checkout dll).
// Selama masa monitor, server cuma mencatat kalau header ini kosong/tidak valid, belum menolak request.
export async function getAppCheckHeader(): Promise<Record<string, string>> {
  if (!appCheck) return {};
  try {
    const result = await getToken(appCheck, false);
    return { 'X-Firebase-AppCheck': result.token };
  } catch {
    return {};
  }
}

export { auth, googleProvider, db, storage };