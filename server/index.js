import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createConfig } from './config.js';
import {
  createSession, readSession, writeSession, clearSession, setOAuthState, readOAuthState, clearOAuthState, safeEqual,
} from './session.js';
import { GoogleClient, GoogleError, AuthExpiredError } from './google.js';

const APP_META = {
  pdfcraft: { extensions: ['pdf'], category: 'PDF' },
  wordcraft: { extensions: ['docx', 'docm', 'doc', 'odt', 'rtf', 'txt', 'md', 'markdown', 'html', 'htm'], category: 'Writing' },
  gridcraft: { extensions: ['xlsx', 'xlsm', 'xls', 'ods', 'csv', 'tsv'], category: 'Spreadsheets' },
  deckcraft: { extensions: ['pptx', 'pptm', 'potx', 'ppsx', 'odp', 'deckcraft'], category: 'Presentations' },
  photocraft: { extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'psd', 'heic', 'avif'], category: 'Photos' },
  vectorcraft: { extensions: ['svg', 'svgz', 'eps', 'ai'], category: 'Vector' },
  lightcraft: { extensions: ['tif', 'tiff', 'dng', 'cr2', 'cr3', 'nef', 'arw', 'raf', 'orf', 'rw2'], category: 'Retouching' },
  designcraft: { extensions: ['indd', 'idml', 'indt'], category: 'Layout' },
  figcraft: { extensions: ['fig', 'sketch', 'xd'], category: 'Interface design' },
  effectcraft: { extensions: ['aep', 'aet', 'mogrt'], category: 'Motion' },
  filmcraft: { extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'mxf', 'm4v'], category: 'Video' },
  soundcraft: { extensions: ['wav', 'mp3', 'flac', 'ogg', 'aiff', 'aif', 'm4a', 'opus'], category: 'Audio' },
  cadcraft: { extensions: ['dwg', 'dxf', 'step', 'stp', 'iges', 'igs', 'stl'], category: 'CAD' },
};

const APP_ORDER = Object.keys(APP_META);
const KNOWN_BRIDGE_APPS = new Set(['pdfcraft', 'wordcraft', 'gridcraft', 'deckcraft', 'lightcraft', 'figcraft', 'filmcraft', 'cadcraft']);
const ICON_EXTS = ['png', 'svg', 'webp'];

const p = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const encodeHeaderName = (name) => encodeURIComponent(String(name || 'Untitled'));
const decodeHeaderName = (value) => { try { return decodeURIComponent(String(value || 'Untitled')); } catch { return 'Untitled'; } };
const sanitizeFileName = (name) => String(name || 'Untitled').replace(/[\\/:*?"<>|\r\n\0]/g, '_').trim().slice(0, 180) || 'Untitled';
const validDriveId = (id) => /^[A-Za-z0-9_-]{5,200}$/.test(String(id || ''));

function extOf(name) {
  const base = String(name || '').split('/').pop();
  const index = base.lastIndexOf('.');
  return index > 0 ? base.slice(index + 1).toLowerCase() : '';
}

export function createApp(overrides = {}) {
  const config = createConfig(overrides);
  const google = new GoogleClient(config, overrides.fetchImpl || fetch);
  const commit = (() => {
    try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: config.rootDir, timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); }
    catch { return 'unknown'; }
  })();
  let activeUploads = 0;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Official ArtCraft static apps (Nginx serves these directly in production; this is for local/dev parity).
  if (fs.existsSync(path.join(config.staticDir, 'apps'))) {
    app.use('/apps', express.static(path.join(config.staticDir, 'apps'), {
      index: 'index.html',
      etag: true,
      maxAge: 0,
      setHeaders(res, filePath) {
        if (filePath.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
        else if (filePath.endsWith('.js')) res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        else if (filePath.endsWith('.ico')) res.setHeader('Content-Type', 'image/x-icon');
        const base = path.basename(filePath);
        if (/-[0-9a-f]{16,}[^/]*\.(wasm|js|bin)$/i.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        else res.setHeader('Cache-Control', 'no-cache');
      },
    }));
  }

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      "frame-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
    ].join('; '));
    if (req.headers['x-forwarded-proto'] === 'https' || req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  app.use(express.json({ limit: '2mb' }));

  function detectBridgeSupport(appId, appDir) {
    const hosting = path.join(appDir, 'HOSTING.md');
    if (fs.existsSync(hosting)) {
      try {
        const text = fs.readFileSync(hosting, 'utf8');
        if (/host=parent/i.test(text)) return true;
        if (/Embedding in a page|no server-side document storage|Save and Export \(browser downloads\)|save\/download/i.test(text)) return false;
      } catch {}
    }
    return KNOWN_BRIDGE_APPS.has(appId);
  }

  function localIconUrl(appId) {
    for (const ext of ICON_EXTS) {
      const file = path.join(config.publicDir, 'app-icons', `${appId}.${ext}`);
      if (fs.existsSync(file)) return `/app-icons/${appId}.${ext}`;
    }
    return null;
  }

  function loadApps() {
    const manifestPath = path.join(config.staticDir, 'apps', 'manifest.json');
    let manifest = { updatedAt: null, source: 'storytold ArtCraft web releases', apps: [] };
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch {}
    const apps = [];
    const seen = new Set();
    for (const raw of Array.isArray(manifest.apps) ? manifest.apps : []) {
      if (!raw?.id || seen.has(raw.id)) continue;
      seen.add(raw.id);
      const meta = APP_META[raw.id] || { extensions: [], category: 'Creative' };
      const appDir = path.join(config.staticDir, 'apps', raw.id);
      if (!fs.existsSync(appDir)) continue;
      const localIcon = localIconUrl(raw.id);
      apps.push({
        id: raw.id,
        name: raw.name || (raw.id[0].toUpperCase() + raw.id.slice(1)),
        version: raw.version || '',
        tag: raw.tag || '',
        description: raw.description || '',
        category: meta.category,
        extensions: meta.extensions || [],
        icon: raw.icon || '',
        iconUrl: localIcon || (raw.icon ? `/apps/${raw.id}/${raw.icon}` : null),
        url: `/apps/${raw.id}/`,
        supportsDriveBridge: detectBridgeSupport(raw.id, appDir),
        sizeBytes: Number(raw.sizeBytes || 0),
      });
    }
    const order = (app) => {
      const i = APP_ORDER.indexOf(app.id);
      return i >= 0 ? i : 100 + app.id.localeCompare('x');
    };
    apps.sort((a, b) => order(a) - order(b));
    return { updatedAt: manifest.updatedAt || null, source: manifest.source || '', apps };
  }

  function enrichFile(file) {
    const apps = loadApps().apps;
    const ext = extOf(file.name);
    const match = apps.find((a) => a.extensions.includes(ext));
    return {
      id: file.id,
      name: file.name,
      mimeType: file.mimeType || 'application/octet-stream',
      size: Number(file.size || 0),
      modifiedTime: file.modifiedTime || null,
      createdTime: file.createdTime || null,
      webViewLink: file.webViewLink || (file.id ? `https://drive.google.com/file/d/${file.id}/view` : ''),
      appId: match?.id || null,
      appName: match?.name || null,
      appBridge: match ? Boolean(match.supportsDriveBridge) : null,
      iconUrl: match?.iconUrl || null,
      ext,
    };
  }

  function requireSession(req, res, next) {
    const session = readSession(req, config);
    if (!session) return res.status(401).json({ error: 'Sign in with Google to use your Drive.' });
    req.session = session;
    next();
  }

  function requireCsrf(req, res, next) {
    if (!req.session) return res.status(401).json({ error: 'Sign in with Google to use your Drive.' });
    if (!safeEqual(req.headers['x-csrf-token'], req.session.csrf)) return res.status(403).json({ error: 'Invalid request token. Refresh the page and try again.' });
    next();
  }

  const authError = (res, error) => {
    if (error instanceof AuthExpiredError) {
      clearSession(res, res.req, config);
      return res.status(401).json({ error: error.message, code: 'auth_expired' });
    }
    if (error instanceof GoogleError) return res.status(error.status >= 400 && error.status < 600 ? error.status : 502).json({ error: error.message, code: error.code });
    console.error('[artcraft portal]', error);
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  };

  const uploadWaiters = [];
  function acquireUploadSlot() {
    if (activeUploads < config.maxConcurrentUploads) {
      activeUploads += 1;
      return Promise.resolve();
    }
    if (uploadWaiters.length >= config.maxQueuedUploads) {
      return Promise.reject(Object.assign(new Error('The server is busy saving large files right now. Please try again in a moment.'), { status: 429 }));
    }
    return new Promise((resolve, reject) => uploadWaiters.push({ resolve, reject }));
  }
  function releaseUploadSlot() {
    const next = uploadWaiters.shift();
    if (next) next.resolve();
    else activeUploads = Math.max(0, activeUploads - 1);
  }

  app.get('/api/health', (req, res) => res.json({
    ok: true,
    service: 'artcraft-host',
    time: new Date().toISOString(),
    commit,
    apps: loadApps().apps.length,
    memoryMb: Math.round(process.memoryUsage().rss / 1048576),
    activeUploads,
    queuedUploads: uploadWaiters.length,
  }));

  app.get('/api/me', async (req, res) => {
    const session = readSession(req, config);
    const googleStatus = await google.probeOAuth();
    res.json({
      authenticated: Boolean(session),
      user: session ? { email: session.email, name: session.name } : null,
      csrfToken: session?.csrf || null,
      google: googleStatus,
    });
  });

  app.get('/api/google/status', async (req, res) => {
    res.json(await google.probeOAuth());
  });

  app.get('/api/apps', (req, res) => {
    const data = loadApps();
    res.setHeader('Cache-Control', 'no-cache');
    res.json(data);
  });

  app.get('/api/auth/google/start', async (req, res) => {
    const status = await google.probeOAuth();
    if (!status.configured) return res.redirect('/?google=not_configured');
    if (!status.oauthReady) return res.redirect('/?google=setup_required');
    const state = crypto.randomBytes(24).toString('base64url');
    setOAuthState(res, req, config, state);
    const existing = readSession(req, config);
    res.redirect(google.buildAuthUrl(state, existing?.email || ''));
  });

  app.get('/auth/google/callback', async (req, res) => {
    try {
      const saved = readOAuthState(req, config);
      if (!saved || !req.query.state || !safeEqual(saved.state, req.query.state)) return res.redirect('/?google=state');
      if (!req.query.code) return res.redirect('/?google=denied');
      const tokens = await google.exchangeCode(String(req.query.code));
      const info = await google.fetchUserInfo(tokens.access_token);
      const existing = readSession(req, config);
      const sameUser = existing && (existing.sub === info.sub || existing.email === info.email);
      const next = createSession({
        user: { sub: info.sub, email: info.email, name: info.name },
        tokens,
        existing: sameUser ? existing : null,
      });
      if (!next.refreshToken) return res.redirect('/?google=refresh_token');
      writeSession(res, req, config, next);
      clearOAuthState(res, req, config);
      if (tokens.refresh_token) google.accessCache.set(google.cacheKey(next), { token: tokens.access_token, expiresAt: Date.now() + Number(tokens.expires_in || 3600) * 1000 });
      res.redirect('/?connected=1');
    } catch (error) {
      console.error('[artcraft oauth]', error.message);
      res.redirect(`/?google=${error instanceof AuthExpiredError ? 'refresh_token' : 'error'}`);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const session = readSession(req, config);
    if (!session) { clearSession(res, req, config); return res.json({ ok: true }); }
    if (!safeEqual(req.headers['x-csrf-token'], session.csrf)) return res.status(403).json({ error: 'Invalid request token.' });
    google.accessCache.clear();
    google.folderCache.clear();
    clearSession(res, req, config);
    res.json({ ok: true });
  });

  app.get('/api/drive/files', requireSession, async (req, res) => {
    try {
      const { folderId, files } = await google.listFiles(req.session);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        folder: { id: folderId, name: 'ArtCraft', url: `https://drive.google.com/drive/folders/${folderId}` },
        files: files.map(enrichFile),
      });
    } catch (error) { authError(res, error); }
  });

  app.get('/api/drive/file/:id', requireSession, async (req, res) => {
    const id = String(req.params.id || '');
    if (!validDriveId(id)) return res.status(400).json({ error: 'Invalid file id.' });
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const meta = await google.fileMeta(req.session, id);
      const download = await google.download(req.session, id, { signal: controller.signal });
      const name = sanitizeFileName(meta.name || 'file');
      res.setHeader('Content-Type', /^[\w.+-]+\/[\w.+-]+$/.test(meta.mimeType || '') ? meta.mimeType : 'application/octet-stream');
      res.setHeader('X-File-Name', encodeHeaderName(name));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const mode = req.query.download === '1' ? 'attachment' : 'inline';
      res.setHeader('Content-Disposition', `${mode}; filename="${name.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
      if (meta.size) res.setHeader('Content-Length', String(meta.size));
      await pipeline(Readable.fromWeb(download.body), res);
    } catch (error) {
      if (res.headersSent) { try { res.destroy(); } catch {} return; }
      authError(res, error);
    }
  });

  app.post('/api/drive/save', requireSession, requireCsrf, async (req, res) => {
    const lengthHeader = req.headers['content-length'];
    const total = Number(lengthHeader);
    if (!lengthHeader || !Number.isFinite(total) || total <= 0) {
      return res.status(411).json({ error: 'A Content-Length is required when saving to Google Drive.' });
    }
    if (total > config.maxUploadBytes) {
      return res.status(413).json({ error: `File is too large. The save limit is ${Math.round(config.maxUploadBytes / 1048576)} MB.` });
    }
    const name = sanitizeFileName(decodeHeaderName(req.headers['x-file-name']));
    const headerMime = String(req.headers['x-file-mime'] || '');
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(headerMime) ? headerMime : 'application/octet-stream';
    const mode = ['save', 'saveAs', 'export'].includes(String(req.headers['x-save-mode'])) ? String(req.headers['x-save-mode']) : 'save';
    const headerDriveId = String(req.headers['x-drive-id'] || '');
    const driveId = mode === 'save' && validDriveId(headerDriveId) ? headerDriveId : null;
    let acquired = false;
    try {
      await acquireUploadSlot();
      acquired = true;
      const file = await google.saveStream(req.session, { name, mime, total, driveId, body: req });
      res.json({ file: enrichFile(file), mode });
    } catch (error) {
      if (res.headersSent) return;
      if (error?.status >= 400 && error?.status < 500) return res.status(error.status).json({ error: error.message });
      authError(res, error);
    } finally {
      if (acquired) releaseUploadSlot();
      if (!req.complete) req.resume();
    }
  });

  app.patch('/api/drive/file/:id', requireSession, requireCsrf, async (req, res) => {
    const id = String(req.params.id || '');
    if (!validDriveId(id)) return res.status(400).json({ error: 'Invalid file id.' });
    const name = sanitizeFileName(req.body?.name);
    if (!name) return res.status(400).json({ error: 'Enter a file name.' });
    try {
      const file = await google.renameFile(req.session, id, name);
      res.json({ file: enrichFile(file) });
    } catch (error) { authError(res, error); }
  });

  app.delete('/api/drive/file/:id', requireSession, requireCsrf, async (req, res) => {
    const id = String(req.params.id || '');
    if (!validDriveId(id)) return res.status(400).json({ error: 'Invalid file id.' });
    try {
      await google.deleteFile(req.session, id);
      res.json({ ok: true });
    } catch (error) { authError(res, error); }
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }));

  app.use(express.static(config.publicDir, {
    index: false,
    etag: true,
    maxAge: 0,
    setHeaders(res, filePath) {
      res.setHeader('Cache-Control', filePath.endsWith('index.html') ? 'no-store' : 'no-cache');
    },
  }));

  app.use((req, res, next) => {
    if (req.method === 'GET') {
      if (!req.path.startsWith('/api/')) {
        const indexFile = path.join(config.publicDir, 'index.html');
        if (fs.existsSync(indexFile)) {
          res.setHeader('Cache-Control', 'no-store');
          return res.sendFile(indexFile);
        }
      }
    }
    next();
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'Upload is too large.' });
    console.error('[artcraft portal error]', error);
    res.status(Number(error?.status) || 500).json({ error: 'Something went wrong. Please try again.' });
  });

  return { app, config, google };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { app, config } = createApp();
  const server = app.listen(config.port, config.host, () => {
    console.log(`ArtCraft host running at http://${config.host}:${config.port}`);
  });
  server.requestTimeout = 15 * 60_000;
  server.headersTimeout = 65_000;
  server.keepAliveTimeout = 60_000;
  server.on('clientError', (error, socket) => {
    try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch {}
  });
  const shutdown = (signal) => {
    console.log(`ArtCraft host received ${signal}, closing listener`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    console.error('[artcraft host] unhandled rejection:', reason?.message || reason);
  });
}
