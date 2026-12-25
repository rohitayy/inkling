import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  query,
  where,
  onSnapshot,
  setDoc,
  deleteDoc,
  getDocFromServer,
} from 'firebase/firestore';

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

export function createFirebaseBridge(firebaseConfig, { singleOwner = false, sameOriginAuth = false } = {}) {
  // Normalize 127.0.0.1 to localhost for Firebase Auth authorized domains
  if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
    const normalized = new URL(window.location.href);
    normalized.hostname = 'localhost';
    window.location.replace(normalized.toString());
    return null;
  }

  const effectiveConfig =
    sameOriginAuth &&
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    !/\.(firebaseapp\.com|web\.app)$/i.test(window.location.hostname)
      ? { ...firebaseConfig, authDomain: window.location.host }
      : firebaseConfig;

  const app = initializeApp(effectiveConfig);
  const auth = getAuth(app);
  const db = getFirestore(app, effectiveConfig.firestoreDatabaseId || '(default)');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  function handleFirestoreError(error, operationType, path) {
    const u = auth.currentUser;
    const errInfo = {
      error: error instanceof Error ? error.message : String(error),
      operationType,
      path,
      authInfo: {
        userId: u?.uid || null,
        email: u?.email || null,
        emailVerified: u?.emailVerified ?? null,
        isAnonymous: u?.isAnonymous ?? null,
        tenantId: u?.tenantId || null,
        providerInfo:
          u?.providerData?.map((p) => ({
            providerId: p.providerId,
            email: p.email,
          })) || [],
      },
    };
    console.error('Firestore Error: ', JSON.stringify(errInfo));
    throw new Error(JSON.stringify(errInfo));
  }

  async function verifyAccess(user) {
    if (!singleOwner) return { allowed: true };
    const token = await user.getIdToken();
    const res = await fetch('/api/auth/check', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.allowed) {
      return {
        allowed: false,
        error: body.error || 'This private journal is locked to its owner.',
      };
    }
    return { allowed: true };
  }

  async function signIn() {
    if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
      const normalized = new URL(window.location.href);
      normalized.hostname = 'localhost';
      window.location.replace(normalized.toString());
      return null;
    }
    const cred = await signInWithPopup(auth, provider);
    const check = await verifyAccess(cred.user);
    if (!check.allowed) {
      await signOut(auth);
      const err = new Error(check.error);
      err.code = 'auth/access-denied';
      throw err;
    }
    return cred.user;
  }

  async function doSignOut() {
    await signOut(auth);
  }

  function isEmbedded() {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  }

  function watchAuth(cb) {
    return onAuthStateChanged(auth, async (user) => {
      if (!user) {
        cb(null, null);
        return;
      }
      try {
        const check = await verifyAccess(user);
        if (!check.allowed) {
          await signOut(auth);
          cb(null, check.error);
          return;
        }
        // Lightweight connectivity check inside authenticated state
        try {
          await getDocFromServer(doc(db, 'sessions', '__ping_' + user.uid));
        } catch (pingErr) {
          if (String(pingErr?.message || '').includes('the client is offline')) {
            console.warn('Firestore appears offline; verify firestoreDatabaseId and network.');
          }
        }
        cb(user, null);
      } catch (err) {
        cb(null, err?.message || 'Could not verify sign-in.');
      }
    });
  }

  function subscribeAll(uid, collections, onCollectionData, onError) {
    const unsubs = [];
    for (const colName of collections) {
      const q = query(collection(db, colName), where('ownerId', '==', uid));
      const unsub = onSnapshot(
        q,
        (snap) => {
          const items = [];
          snap.forEach((d) => items.push({ ...d.data(), id: d.id }));
          onCollectionData(colName, items);
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, colName);
          } catch (wrapped) {
            if (onError) onError(wrapped);
          }
        }
      );
      unsubs.push(unsub);
    }
    return () => {
      for (const u of unsubs) {
        try {
          u();
        } catch {}
      }
    };
  }

  async function saveRecord(colName, record) {
    const user = auth.currentUser;
    if (!user) throw new Error('Sign in required before saving.');
    const id = String(record.id || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
    if (!id) throw new Error('Invalid record ID.');
    const payload = { ...record, id, ownerId: user.uid };
    // Firestore rejects undefined values
    const clean = JSON.parse(JSON.stringify(payload));
    const path = `${colName}/${id}`;
    try {
      await setDoc(doc(db, colName, id), clean);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  async function deleteRecord(colName, id) {
    const user = auth.currentUser;
    if (!user) throw new Error('Sign in required before deleting.');
    const path = `${colName}/${id}`;
    try {
      await deleteDoc(doc(db, colName, id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }

  return {
    auth,
    db,
    signIn,
    signOut: doSignOut,
    watchAuth,
    subscribeAll,
    saveRecord,
    deleteRecord,
    isEmbedded,
    currentUser: () => auth.currentUser,
  };
}
