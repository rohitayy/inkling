'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const admin = require('firebase-admin');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use('/api', express.json({ limit: '64kb' }));

// Security headers (keep COOP & Referrer-Policy compatible with Firebase Auth popup sign-in)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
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
const sameOriginAuth = process.env.SAME_ORIGIN_AUTH !== 'false';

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

// Transparent reverse proxy for /__/auth/* and /__/firebase/* (Firebase Option 3)
// Eliminates cross-origin sessionStorage partitioning ("missing initial state") on iOS Safari & PWAs
async function proxyFirebaseAuth(req, res) {
  if (!firebaseConfig || !firebaseConfig.projectId) {
    return res.status(404).send('Not found');
  }
  const upstreamHost = `${firebaseConfig.projectId}.firebaseapp.com`;
  const targetUrl = `https://${upstreamHost}${req.originalUrl}`;
  try {
    const fwdHeaders = {};
    for (const h of ['accept', 'accept-language', 'content-type', 'cookie', 'user-agent']) {
      if (req.headers[h]) fwdHeaders[h] = req.headers[h];
    }
    const init = {
      method: req.method,
      headers: fwdHeaders,
      redirect: 'manual',
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (chunks.length) init.body = Buffer.concat(chunks);
    }
    const upstream = await fetch(targetUrl, init);
    res.status(upstream.status);
    upstream.headers.forEach((value, key) => {
      const k = key.toLowerCase();
      if (['transfer-encoding', 'content-encoding', 'content-length', 'connection', 'keep-alive', 'x-frame-options'].includes(k)) return;
      if (k === 'location') {
        res.setHeader('Location', value.replace(`https://${upstreamHost}`, `${req.protocol}://${req.get('host')}`));
        return;
      }
      res.setHeader(key, value);
    });
    const setCookies = typeof upstream.headers.getSetCookie === 'function' ? upstream.headers.getSetCookie() : [];
    if (setCookies.length) {
      res.setHeader('Set-Cookie', setCookies.map((c) => c.replace(/;\s*domain=[^;]+/gi, '')));
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    return res.send(buf);
  } catch (err) {
    console.error('Auth proxy error:', err.message);
    return res.status(502).send('Auth proxy unavailable');
  }
}

app.get('/__/firebase/init.json', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.projectId) {
    return res.status(404).json({ error: 'Not configured' });
  }
  return res.json({
    apiKey: firebaseConfig.apiKey,
    authDomain: sameOriginAuth ? req.get('host') : firebaseConfig.authDomain,
    projectId: firebaseConfig.projectId,
    storageBucket: firebaseConfig.storageBucket || '',
    messagingSenderId: firebaseConfig.messagingSenderId || '',
    appId: firebaseConfig.appId,
  });
});

app.use('/__/auth', proxyFirebaseAuth);
app.use('/__/firebase', proxyFirebaseAuth);

// Public runtime config (contains only public Firebase web SDK fields, never private secrets)
app.get('/api/config', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.projectId) {
    return res.json({ firebaseEnabled: false });
  }
  return res.json({
    firebaseEnabled: true,
    singleOwner: allowedEmails.length > 0,
    sameOriginAuth,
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
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
  '/apple-touch-icon-precomposed.png': ['apple-touch-icon.png', 'image/png'],
  '/apple-touch-icon-240x240.png': ['icon-512.png', 'image/png'],
  '/apple-touch-icon-240x240-precomposed.png': ['icon-512.png', 'image/png'],
  '/favicon.ico': ['apple-touch-icon.png', 'image/png'],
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
