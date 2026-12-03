import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getAuth, connectAuthEmulator } from 'firebase/auth';

// Same Firebase project as the POS — reads from the same Firestore
const PROD_CONFIG = {
  apiKey: 'AIzaSyBPlZwgurjfYWz7IocIoGCmlpIEFaYiMKo',
  authDomain: 'denz-pos.firebaseapp.com',
  projectId: 'denz-pos',
  storageBucket: 'denz-pos.firebasestorage.app',
  messagingSenderId: '709054640574',
  appId: '1:709054640574:web:e323c7895c34bb4d8489ef',
};

// Local testing only: `NEXT_PUBLIC_USE_FIREBASE_EMULATORS=1 next dev` points the
// client at the Auth/Firestore emulators under a `demo-` project id, which can
// never reach the real denz-pos project. Never set in production builds.
const USE_EMULATORS = process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === '1';
const firebaseConfig = USE_EMULATORS
  ? { ...PROD_CONFIG, apiKey: 'demo-key', authDomain: 'demo-denz.firebaseapp.com', projectId: 'demo-denz' }
  : PROD_CONFIG;

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);

if (USE_EMULATORS) {
  try {
    const fsPort = Number(process.env.NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT ?? 8080);
    const authPort = Number(process.env.NEXT_PUBLIC_AUTH_EMULATOR_PORT ?? 9099);
    connectFirestoreEmulator(db, '127.0.0.1', fsPort);
    connectAuthEmulator(auth, `http://127.0.0.1:${authPort}`, { disableWarnings: true });
  } catch { /* already connected (hot reload) */ }
}
