import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
// [+] Tambahkan 'Firestore' ke dalam daftar import ini
import { getFirestore, initializeFirestore, Firestore } from "firebase/firestore";
import { getStorage } from 'firebase/storage';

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

export { auth, googleProvider, db, storage };