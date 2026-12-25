'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const admin = require('firebase-admin');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

// Security headers (keep COOP compatible with Firebase Auth popup sign-in)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  next();
});

function loadFirebaseConfig() {
  if (process.env.FIREBASE_CONFIG_JSON) {
    try {
      return JSON.parse(process.env.FIREBASE_CONFIG_JSON);
    } catch (err) {
      console.error('Invalid FIREBASE_CONFIG_JSON env var:', err.message);
    }
  }
  const cfgPath = path.join(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    try {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    } catch (err) {
      console.error('Failed to read firebase-applet-config.json:', err.message);
    }
  }
  return null;
}

const firebaseConfig = loadFirebaseConfig();
const allowedEmails = (process.env.ALLOWED_EMAILS || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

let adminAuth = null;
if (firebaseConfig && firebaseConfig.projectId) {
  try {
    const adminApp = admin.apps.length
      ? admin.app()
      : admin.initializeApp({ projectId: firebaseConfig.projectId });
    adminAuth = adminApp.auth();
  } catch (err) {
    console.error('Firebase Admin init warning:', err.message);
  }
}

// Public runtime config (contains only public Firebase web SDK fields, never private secrets)
app.get('/api/config', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.projectId) {
    return res.json({ firebaseEnabled: false });
  }
  return res.json({
    firebaseEnabled: true,
    singleOwner: allowedEmails.length > 0,
    firebaseConfig: {
      apiKey: firebaseConfig.apiKey,
      authDomain: firebaseConfig.authDomain,
      projectId: firebaseConfig.projectId,
      storageBucket: firebaseConfig.storageBucket || '',
      messagingSenderId: firebaseConfig.messagingSenderId || '',
      appId: firebaseConfig.appId,
      firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)',
    },
  });
});

// Verify Firebase ID token and optional single-owner email allow-list
app.post('/api/auth/check', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!adminAuth) {
    return res.status(503).json({ allowed: false, error: 'Auth service not initialized' });
  }
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ allowed: false, error: 'Missing bearer token' });
  }
  try {
    const decoded = await adminAuth.verifyIdToken(match[1]);
    const email = String(decoded.email || '').toLowerCase();
    if (allowedEmails.length > 0) {
      if (!decoded.email_verified || !allowedEmails.includes(email)) {
        return res.status(403).json({
          allowed: false,
          error: 'This private journal is locked to its owner.',
        });
      }
    }
    return res.json({
      allowed: true,
      uid: decoded.uid,
      email: decoded.email || null,
    });
  } catch (err) {
    return res.status(401).json({ allowed: false, error: 'Invalid or expired sign-in token' });
  }
});

// Explicit public asset routes (never expose server files, rules, or config JSON directly)
const PUBLIC_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/manifest.json': ['manifest.json', 'application/manifest+json; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/sw.js': ['sw.js', 'application/javascript; charset=utf-8'],
  '/firebase-bridge.js': [path.join('public', 'firebase-bridge.js'), 'application/javascript; charset=utf-8'],
};

for (const [route, [relPath, contentType]] of Object.entries(PUBLIC_FILES)) {
  app.get(route, (req, res) => {
    const abs = path.join(__dirname, relPath);
    if (!fs.existsSync(abs)) {
      return res.status(404).send('Not found');
    }
    res.setHeader('Content-Type', contentType);
    if (route === '/' || route === '/index.html' || route === '/sw.js') {
      res.setHeader('Cache-Control', 'no-cache');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }
    return res.sendFile(abs);
  });
}

app.get('/healthz', (req, res) => res.status(200).send('ok'));

const PORT = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(PORT, host, () => {
  console.log(`Inkling running at http://localhost:${PORT}`);
});
