import { initializeApp } from 'firebase/app';
import {
  initializeAuth,
  getAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserPopupRedirectResolver,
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

const VERIFIED_KEY = 'inkling.verifiedUid';

function getCachedVerifiedUid() {
  try {
    return localStorage.getItem(VERIFIED_KEY) || '';
  } catch {
    return '';
  }
}

function setCachedVerifiedUid(uid) {
  try {
    if (uid) localStorage.setItem(VERIFIED_KEY, uid);
    else localStorage.removeItem(VERIFIED_KEY);
  } catch {}
}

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
  let auth;
  try {
    auth = initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    auth = getAuth(app);
  }
  const db = getFirestore(app, effectiveConfig.firestoreDatabaseId || '(default)');
  let forceSelectAccount = !singleOwner;

  function makeProvider() {
    const p = new GoogleAuthProvider();
    if (forceSelectAccount) {
      p.setCustomParameters({ prompt: 'select_account' });
    }
    return p;
  }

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
    if (!singleOwner) {
      setCachedVerifiedUid(user.uid);
      return { status: 'allowed' };
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const token = await user.getIdToken(attempt > 0);
        const res = await fetch('/api/auth/check', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const body = await res.json().catch(() => ({}));
          if (body.allowed) {
            setCachedVerifiedUid(user.uid);
            return { status: 'allowed' };
          }
        }
        if (res.status === 403) {
          const body = await res.json().catch(() => ({}));
          setCachedVerifiedUid('');
          forceSelectAccount = true;
          return {
            status: 'denied',
            error: body.error || 'This private journal is locked to its owner.',
          };
        }
        if (res.status === 401 && attempt === 0) {
          continue;
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        return { status: 'transient', error: 'Server is waking up — please try again in a moment.' };
      } catch (err) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        return { status: 'transient', error: err?.message || 'Network temporarily unavailable.' };
      }
    }
    return { status: 'transient', error: 'Could not reach server.' };
  }

  async function signIn() {
    if (typeof window !== 'undefined' && window.location.hostname === '127.0.0.1') {
      const normalized = new URL(window.location.href);
      normalized.hostname = 'localhost';
      window.location.replace(normalized.toString());
      return null;
    }
    const cred = await signInWithPopup(auth, makeProvider());
    const check = await verifyAccess(cred.user);
    if (check.status === 'denied') {
      await signOut(auth);
      const err = new Error(check.error);
      err.code = 'auth/access-denied';
      throw err;
    }
    return cred.user;
  }

  async function doSignOut() {
    setCachedVerifiedUid('');
    forceSelectAccount = true;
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
    let unlockedUid = '';
    return onAuthStateChanged(auth, async (user) => {
      if (!user) {
        unlockedUid = '';
        cb(null, null);
        return;
      }

      const previouslyVerified = getCachedVerifiedUid() === user.uid;
      if (previouslyVerified && unlockedUid !== user.uid) {
        unlockedUid = user.uid;
        cb(user, null);
      }

      const check = await verifyAccess(user);
      if (check.status === 'denied') {
        unlockedUid = '';
        await signOut(auth);
        cb(null, check.error);
        return;
      }

      if (check.status === 'transient' && !previouslyVerified) {
        // First time on this browser and server couldn't verify yet — do NOT signOut(auth)
        cb(null, check.error);
        return;
      }

      // Lightweight connectivity check inside authenticated state
      getDocFromServer(doc(db, 'sessions', '__ping_' + user.uid)).catch((pingErr) => {
        if (String(pingErr?.message || '').includes('the client is offline')) {
          console.warn('Firestore appears offline; verify firestoreDatabaseId and network.');
        }
      });

      if (unlockedUid !== user.uid) {
        unlockedUid = user.uid;
        cb(user, null);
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

  function subscribePrefs(uid, onPrefs, onError) {
    const ref = doc(db, 'prefs', uid);
    return onSnapshot(
      ref,
      (snap) => {
        onPrefs(snap.exists() ? { ...snap.data(), id: snap.id } : null);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, `prefs/${uid}`);
        } catch (wrapped) {
          if (onError) onError(wrapped);
        }
      }
    );
  }

  async function savePrefs(prefs) {
    const user = auth.currentUser;
    if (!user) return;
    const payload = { ...prefs, id: user.uid, ownerId: user.uid };
    const clean = JSON.parse(JSON.stringify(payload));
    const path = `prefs/${user.uid}`;
    try {
      await setDoc(doc(db, 'prefs', user.uid), clean);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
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
    subscribePrefs,
    savePrefs,
    saveRecord,
    deleteRecord,
    isEmbedded,
    currentUser: () => auth.currentUser,
  };
}
