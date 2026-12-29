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
  createSession, readSession, writeSession, clearSession, setOAuthState, consumeOAuthState, clearOAuthState, safeEqual,
} from './session.js';
import { GoogleClient, GoogleError, AuthExpiredError, createPkcePair } from './google.js';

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
const SAFE_APP_ID_RE = /^[a-z0-9-]+$/;
const ACTIVE_CONTENT_MIMES = new Set([
  'text/html', 'application/xhtml+xml', 'image/svg+xml', 'text/xml', 'application/xml', 'text/javascript', 'application/javascript',
]);
const NON_SPA_PREFIXES = ['/api/', '/apps/', '/js/', '/css/', '/assets/', '/app-icons/', '/auth/'];
const ASSET_EXT_RE = /\.(?:js|mjs|css|wasm|bin|json|png|jpg|jpeg|webp|svg|ico|woff2?|ttf|otf|map|gz|br)$/i;

const encodeHeaderName = (name) => encodeURIComponent(String(name || 'Untitled'));
const decodeHeaderName = (value) => { try { return decodeURIComponent(String(value || 'Untitled')); } catch { return 'Untitled'; } };
const sanitizeFileName = (name) => String(name || 'Untitled').replace(/[\\/:*?"<>|\r\n\0]/g, '_').trim().slice(0, 180) || 'Untitled';
const validDriveId = (id) => /^[A-Za-z0-9_-]{5,200}$/.test(String(id || ''));
const safeReturnTo = (raw) => {
  const s = String(raw || '/').trim();
  if (!s.startsWith('/') || s.startsWith('//') || s.includes('\\')) return '/';
  return s;
};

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
  let appsCache = { mtimeMs: -1, checkedAt: 0, data: { updatedAt: null, source: 'storytold ArtCraft web releases', apps: [] } };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers apply to portal AND /apps/ when served by Node
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (!req.path.startsWith('/apps/')) {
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
    }
    const fwd = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (fwd === 'https' || req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  // Official ArtCraft static apps (Nginx serves these directly in production with gzip_static; this is local/dev parity).
  if (fs.existsSync(path.join(config.staticDir, 'apps'))) {
    app.use('/apps', express.static(path.join(config.staticDir, 'apps'), {
      index: 'index.html',
      etag: true,
      maxAge: 0,
      setHeaders(res, filePath) {
        if (filePath.endsWith('.wasm')) res.setHeader('Content-Type', 'application/wasm');
        else if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        else if (filePath.endsWith('.ico')) res.setHeader('Content-Type', 'image/x-icon');
        if (/-[0-9a-f]{8,}[^/]*\.(wasm|js|mjs|bin|css|woff2?|svg|png|data)$/i.test(filePath) || /\.part-[a-z0-9]+$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (/(?:index\.html|manifest\.json|sw\.js)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      },
    }));
  }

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
    const now = Date.now();
    if (now - appsCache.checkedAt < 2_000) return appsCache.data;
    appsCache.checkedAt = now;
    let mtimeMs = -1;
    try { mtimeMs = fs.statSync(manifestPath).mtimeMs; } catch {}
    if (mtimeMs >= 0 && mtimeMs === appsCache.mtimeMs) return appsCache.data;

    let manifest = { updatedAt: null, source: 'storytold ArtCraft web releases', apps: [] };
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch {}
    const apps = [];
    const seen = new Set();
    for (const raw of Array.isArray(manifest.apps) ? manifest.apps : []) {
      const id = String(raw?.id || '').trim();
      if (!id || !SAFE_APP_ID_RE.test(id) || seen.has(id)) continue;
      seen.add(id);
      const meta = APP_META[id] || { extensions: [], category: 'Creative' };
      const appDir = path.join(config.staticDir, 'apps', id);
      if (!fs.existsSync(appDir)) continue;
      const localIcon = localIconUrl(id);
      const rawIcon = String(raw.icon || '');
      const safeIcon = rawIcon && !rawIcon.includes('..') && !rawIcon.startsWith('/') ? rawIcon : '';
      apps.push({
        id,
        name: raw.name || (id[0].toUpperCase() + id.slice(1)),
        version: raw.version || '',
        tag: raw.tag || '',
        description: raw.description || '',
        category: meta.category,
        extensions: meta.extensions || [],
        icon: safeIcon,
        iconUrl: localIcon || (safeIcon ? `/apps/${id}/${safeIcon}` : null),
        url: `/apps/${id}/`,
        supportsDriveBridge: detectBridgeSupport(id, appDir),
        sizeBytes: Number(raw.sizeBytes || 0),
      });
    }
    apps.sort((a, b) => {
      const ia = APP_ORDER.indexOf(a.id);
      const ib = APP_ORDER.indexOf(b.id);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.id.localeCompare(b.id);
    });
    const data = { updatedAt: manifest.updatedAt || null, source: manifest.source || '', apps };
    appsCache = { mtimeMs, checkedAt: now, data };
    return data;
  }

  function enrichFile(file, appsList = null) {
    const apps = appsList || loadApps().apps;
    const ext = extOf(file.name);
    const match = apps.find((a) => a.extensions.includes(ext));
    return {
      id: file.id,
      name: file.name,
      mimeType: file.mimeType || 'application/octet-stream',
      size: Number(file.size || 0),
      modifiedTime: file.modifiedTime || null,
      createdTime: file.createdTime || null,
      webViewLink: file.webViewLink || (file.id ? `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view` : ''),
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

  const authError = (res, req, error) => {
    if (error instanceof AuthExpiredError) {
      if (req?.session) google.clearUserCache(req.session);
      clearSession(res, req, config);
      return res.status(401).json({ error: error.message, code: 'auth_expired' });
    }
    if (error instanceof GoogleError) {
      return res.status(error.status >= 400 && error.status < 600 ? error.status : 502).json({ error: error.message, code: error.code });
    }
    console.error('[artcraft portal]', error);
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  };

  const uploadWaiters = [];
  function acquireUploadSlot(signal) {
    if (activeUploads < config.maxConcurrentUploads) {
      activeUploads += 1;
      return Promise.resolve();
    }
    if (uploadWaiters.length >= config.maxQueuedUploads) {
      return Promise.reject(Object.assign(new Error('The server is busy saving large files right now. Please try again in a moment.'), { status: 429 }));
    }
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, timer: null, onAbort: null };
      const cleanup = () => {
        if (entry.timer) clearTimeout(entry.timer);
        if (signal && entry.onAbort) signal.removeEventListener('abort', entry.onAbort);
        const idx = uploadWaiters.indexOf(entry);
        if (idx >= 0) uploadWaiters.splice(idx, 1);
      };
      entry.timer = setTimeout(() => {
        cleanup();
        reject(Object.assign(new Error('Upload queue timed out. Please try again.'), { status: 503 }));
      }, 60_000);
      entry.onAbort = () => {
        cleanup();
        reject(Object.assign(new Error('Upload cancelled.'), { status: 499 }));
      };
      if (signal) signal.addEventListener('abort', entry.onAbort, { once: true });
      uploadWaiters.push(entry);
    });
  }
  function releaseUploadSlot() {
    const next = uploadWaiters.shift();
    if (next) {
      if (next.timer) clearTimeout(next.timer);
      next.resolve();
    } else {
      activeUploads = Math.max(0, activeUploads - 1);
    }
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
    // Do NOT block authenticated /api/me calls on live probeOAuth()
    const googleStatus = session
      ? { configured: google.configured, redirectUri: config.googleRedirectUri, oauthReady: google.configured, reason: google.configured ? '' : 'not_configured' }
      : { configured: google.configured, redirectUri: config.googleRedirectUri, oauthReady: google.configured, reason: google.configured ? '' : 'not_configured' };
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
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=300');
    res.json(data);
  });

  app.get('/api/auth/google/start', (req, res) => {
    if (!google.configured) return res.redirect('/login?google=not_configured');
    const state = crypto.randomBytes(24).toString('base64url');
    const { verifier, challenge } = createPkcePair();
    const returnTo = safeReturnTo(req.query.returnTo);
    setOAuthState(res, req, config, state, { verifier, returnTo });
    const existing = readSession(req, config);
    res.redirect(google.buildAuthUrl(state, existing?.email || '', challenge));
  });

  app.get('/auth/google/callback', async (req, res) => {
    try {
      const saved = consumeOAuthState(res, req, config, String(req.query.state || ''));
      if (!saved) return res.redirect('/login?google=state');
      if (req.query.error) return res.redirect(`/login?google=${req.query.error === 'access_denied' ? 'denied' : 'error'}`);
      if (!req.query.code) return res.redirect('/login?google=denied');

      const tokens = await google.exchangeCode(String(req.query.code), saved.verifier);
      // Verify Google granted drive.file scope (user may uncheck it on granular consent screen)
      if (tokens.scope && !String(tokens.scope).split(/\s+/).includes(config.driveScope)) {
        return res.redirect('/login?google=scope_missing');
      }

      const info = await google.fetchUserInfo(tokens.access_token);
      const existing = readSession(req, config);
      const sameUser = Boolean(existing && existing.sub && info.sub && existing.sub === info.sub);
      const next = createSession({
        user: { sub: info.sub, email: info.email, name: info.name },
        tokens,
        existing: sameUser ? existing : null,
      });
      if (!next.refreshToken) return res.redirect('/login?google=refresh_token');
      writeSession(res, req, config, next);
      if (tokens.access_token) {
        google.accessCache.set(google.cacheKey(next), {
          token: tokens.access_token,
          expiresAt: Date.now() + Number(tokens.expires_in || 3600) * 1000,
        });
      }
      const target = safeReturnTo(saved.returnTo);
      const sep = target.includes('?') ? '&' : '?';
      res.redirect(`${target}${sep}connected=1`);
    } catch (error) {
      console.error('[artcraft oauth]', error.message);
      clearOAuthState(res, req, config);
      res.redirect(`/login?google=${error instanceof AuthExpiredError ? 'refresh_token' : 'error'}`);
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    const session = readSession(req, config);
    if (!session) { clearSession(res, req, config); return res.json({ ok: true }); }
    if (!safeEqual(req.headers['x-csrf-token'], session.csrf)) return res.status(403).json({ error: 'Invalid request token.' });
    google.clearUserCache(session);
    clearSession(res, req, config);
    await google.revokeToken(session.refreshToken);
    res.json({ ok: true });
  });

  app.get('/api/drive/files', requireSession, async (req, res) => {
    try {
      const pageToken = String(req.query.pageToken || '');
      const { folderId, files, nextPageToken, truncated } = await google.listFiles(req.session, { pageToken });
      const apps = loadApps().apps;
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        folder: { id: folderId, name: 'ArtCraft', url: `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}` },
        files: files.map((f) => enrichFile(f, apps)),
        nextPageToken,
        truncated,
      });
    } catch (error) { authError(res, req, error); }
  });

  app.get('/api/drive/file/:id', requireSession, async (req, res) => {
    const id = String(req.params.id || '');
    if (!validDriveId(id)) return res.status(400).json({ error: 'Invalid file id.' });
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const meta = await google.fileMeta(req.session, id);
      const download = await google.download(req.session, id, { signal: controller.signal });
      if (!download.body) throw new GoogleError('Google Drive returned an empty stream.', 502, 'drive_download');
      const name = sanitizeFileName(meta.name || 'file');
      const safeMime = /^[\w.+-]+\/[\w.+-]+$/.test(meta.mimeType || '') ? meta.mimeType.toLowerCase() : 'application/octet-stream';
      res.setHeader('Content-Type', safeMime);
      res.setHeader('X-File-Name', encodeHeaderName(name));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      const forceDownload = req.query.download === '1' || ACTIVE_CONTENT_MIMES.has(safeMime);
      const mode = forceDownload ? 'attachment' : 'inline';
      res.setHeader('Content-Disposition', `${mode}; filename="${name.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
      if (meta.size) res.setHeader('Content-Length', String(meta.size));
      await pipeline(Readable.fromWeb(download.body), res);
    } catch (error) {
      if (res.headersSent) { try { res.destroy(); } catch {} return; }
      authError(res, req, error);
    }
  });

  app.post('/api/drive/save', requireSession, requireCsrf, async (req, res) => {
    const lengthHeader = req.headers['content-length'];
    const total = Number(lengthHeader);
    if (!lengthHeader || !Number.isFinite(total) || total <= 0) {
      req.resume();
      return res.status(411).json({ error: 'A valid Content-Length is required when saving to Google Drive.' });
    }
    if (total > config.maxUploadBytes) {
      req.resume();
      return res.status(413).json({ error: `File is too large. The save limit is ${Math.round(config.maxUploadBytes / 1048576)} MB.` });
    }
    const name = sanitizeFileName(decodeHeaderName(req.headers['x-file-name']));
    const headerMime = String(req.headers['x-file-mime'] || '');
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(headerMime) ? headerMime : 'application/octet-stream';
    const mode = ['save', 'saveAs', 'export'].includes(String(req.headers['x-save-mode'])) ? String(req.headers['x-save-mode']) : 'save';
    const headerDriveId = String(req.headers['x-drive-id'] || '');
    const driveId = mode === 'save' && validDriveId(headerDriveId) ? headerDriveId : null;

    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });

    let acquired = false;
    try {
      await acquireUploadSlot(controller.signal);
      acquired = true;
      const file = await google.saveStream(req.session, { name, mime, total, driveId, body: req, signal: controller.signal });
      res.json({ file: enrichFile(file, loadApps().apps), mode });
    } catch (error) {
      if (res.headersSent) return;
      if (error instanceof AuthExpiredError || error instanceof GoogleError) return authError(res, req, error);
      if (error?.status >= 400 && error?.status < 600) return res.status(error.status).json({ error: error.message });
      authError(res, req, error);
    } finally {
      if (acquired) releaseUploadSlot();
      if (!req.complete) req.resume();
    }
  });

  app.patch('/api/drive/file/:id', requireSession, requireCsrf, express.json({ limit: '16kb' }), async (req, res) => {
    const id = String(req.params.id || '');
    if (!validDriveId(id)) return res.status(400).json({ error: 'Invalid file id.' });
    const rawName = String(req.body?.name ?? '').trim();
    if (!rawName) return res.status(400).json({ error: 'Enter a file name.' });
    const name = sanitizeFileName(rawName);
    try {
      const file = await google.renameFile(req.session, id, name);
      res.json({ file: enrichFile(file, loadApps().apps) });
    } catch (error) { authError(res, req, error); }
  });

  app.delete('/api/drive/file/:id', requireSession, requireCsrf, async (req, res) => {
    const id = String(req.params.id || '');
    if (!validDriveId(id)) return res.status(400).json({ error: 'Invalid file id.' });
    try {
      await google.deleteFile(req.session, id);
      res.json({ ok: true, trashed: true });
    } catch (error) { authError(res, req, error); }
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }));

  app.use(express.static(config.publicDir, {
    index: false,
    etag: true,
    maxAge: 0,
    setHeaders(res, filePath) {
      if (filePath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-store');
      } else if (/\.(?:png|jpg|jpeg|webp|ico|svg|woff2?)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=604800');
      } else if (/\.(?:css|js|webmanifest)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=300');
      }
    },
  }));

  app.use((req, res, next) => {
    if (req.method === 'GET') {
      if (NON_SPA_PREFIXES.some((prefix) => req.path.startsWith(prefix)) || ASSET_EXT_RE.test(req.path)) {
        return res.status(404).send('Not found');
      }
      const indexFile = path.join(config.publicDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-store');
        return res.sendFile(indexFile, { dotfiles: 'allow' });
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
    server.closeIdleConnections?.();
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    console.error('[artcraft host] unhandled rejection:', reason?.message || reason);
  });
}
