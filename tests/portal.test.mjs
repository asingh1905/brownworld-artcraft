import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';
import { createConfig } from '../server/config.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function mockGoogle({ probeReady = true, grantedScope = 'openid email profile https://www.googleapis.com/auth/drive.file', tokenExchangeFail = false, simulateRangeGap = false } = {}) {
  const files = new Map();
  const sessions = new Map();
  const calls = [];
  const state = { slowUploadMs: 0, failRefresh: false, rangeGapOnce: simulateRangeGap };
  let folder = null;
  let seq = 0;
  const getHeader = (headers, name) => {
    for (const key of Object.keys(headers || {})) if (key.toLowerCase() === name.toLowerCase()) return headers[key];
    return undefined;
  };
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const meta = (id) => {
    const f = files.get(id);
    if (!f) return null;
    return {
      id, name: f.name, mimeType: f.mime, size: String(f.bytes.length),
      modifiedTime: f.modified, createdTime: f.modified,
      webViewLink: `https://drive.google.com/file/d/${id}/view`,
      trashed: Boolean(f.trashed),
    };
  };
  const fetchImpl = async (url, options = {}) => {
    const method = options.method || 'GET';
    const href = typeof url === 'string' ? url : url.toString();
    calls.push({ method, href, headers: options.headers || {}, body: options.body });
    if (href.startsWith('https://accounts.google.com/o/oauth2/v2/auth')) {
      if (probeReady) return new Response(null, { status: 302, headers: { Location: 'https://accounts.google.com/v3/signin/identifier?continue=test' } });
      return new Response(null, { status: 302, headers: { Location: 'https://accounts.google.com/signin/oauth/error?authError=redirect_uri_mismatch' } });
    }
    if (href === 'https://oauth2.googleapis.com/token') {
      const body = String(options.body || '');
      if (body.includes('grant_type=refresh_token')) {
        if (state.failRefresh || body.includes('revoked-token')) return json({ error: 'invalid_grant', error_description: 'Token revoked' }, 400);
        return json({ access_token: 'access-2', expires_in: 3600 });
      }
      if (tokenExchangeFail) return json({ error: 'invalid_grant' }, 400);
      return json({ access_token: 'access-1', refresh_token: 'refresh-secret-1', expires_in: 3600, scope: grantedScope });
    }
    if (href.startsWith('https://oauth2.googleapis.com/revoke')) {
      return new Response(null, { status: 200 });
    }
    if (href === 'https://www.googleapis.com/oauth2/v3/userinfo') return json({ sub: 'google-sub-1', email: 'writer@example.com', name: 'Asha Writer' });
    if (href.startsWith('https://www.googleapis.com/drive/v3/files')) {
      const u = new URL(href);
      if (method === 'GET' && u.searchParams.get('q')?.includes("mimeType = 'application/vnd.google-apps.folder'")) {
        return json({ files: folder ? [{ id: folder, name: 'ArtCraft', webViewLink: `https://drive.google.com/drive/folders/${folder}` }] : [] });
      }
      if (method === 'GET' && u.searchParams.get('q')?.includes("in parents")) {
        const list = [...files.values()].filter((f) => !f.trashed).map((f) => meta(f.id));
        return json({ files: list });
      }
      if (method === 'POST' && href === 'https://www.googleapis.com/drive/v3/files') {
        const data = JSON.parse(options.body || '{}');
        if (data.mimeType === 'application/vnd.google-apps.folder') {
          folder = 'folder-artcraft';
          return json({ id: folder, name: data.name });
        }
        seq += 1;
        const id = `drive-file-${seq}`;
        files.set(id, { id, name: data.name, mime: data.mimeType || 'application/octet-stream', bytes: Buffer.alloc(0), modified: new Date().toISOString(), trashed: false });
        return json({ id, name: data.name });
      }
      if (method === 'GET' && /\/files\/[^/?]+/.test(href) && u.searchParams.get('alt') === 'media') {
        const id = u.pathname.split('/').pop();
        const f = files.get(id);
        if (!f) return json({ error: { message: 'Not found' } }, 404);
        return new Response(f.bytes, { status: 200, headers: { 'Content-Type': f.mime } });
      }
      if (method === 'GET' && /\/files\/[^/?]+/.test(href)) {
        const id = u.pathname.split('/').pop();
        const m = meta(id);
        return m ? json(m) : json({ error: { message: 'Not found' } }, 404);
      }
      if (method === 'PATCH' && /\/files\/[^/?]+/.test(href)) {
        const id = u.pathname.split('/').pop();
        const f = files.get(id);
        if (!f) return json({ error: { message: 'Not found' } }, 404);
        const data = JSON.parse(options.body || '{}');
        if (typeof data.name === 'string') f.name = data.name;
        if (typeof data.trashed === 'boolean') f.trashed = data.trashed;
        return json(meta(id));
      }
      if (method === 'DELETE' && /\/files\/[^/?]+/.test(href)) {
        const id = u.pathname.split('/').pop();
        files.delete(id);
        return new Response(null, { status: 204 });
      }
    }
    if (href.startsWith('https://www.googleapis.com/upload/drive/v3/files')) {
      const u = new URL(href);
      if (u.searchParams.get('uploadType') === 'resumable') {
        const total = Number(getHeader(options.headers, 'x-upload-content-length') || 0);
        const mime = getHeader(options.headers, 'x-upload-content-type') || 'application/octet-stream';
        if (method === 'POST') {
          const data = JSON.parse(options.body || '{}');
          seq += 1;
          const id = `drive-file-${seq}`;
          files.set(id, { id, name: data.name, mime, bytes: Buffer.alloc(0), modified: new Date().toISOString(), trashed: false });
          sessions.set(id, { total });
          return new Response(null, { status: 200, headers: { Location: `https://www.googleapis.com/upload-session/${id}` } });
        }
        if (method === 'PATCH') {
          const id = u.pathname.split('/').pop();
          const f = files.get(id);
          if (!f) return json({ error: { message: 'Not found' } }, 404);
          const data = JSON.parse(options.body || '{}');
          if (data.name) f.name = data.name;
          if (data.mimeType) f.mime = data.mimeType;
          f.bytes = Buffer.alloc(0);
          f.modified = new Date().toISOString();
          sessions.set(id, { total });
          return new Response(null, { status: 200, headers: { Location: `https://www.googleapis.com/upload-session/${id}` } });
        }
      }
    }
    if (href.startsWith('https://www.googleapis.com/upload-session/')) {
      const id = href.split('/').pop();
      const f = files.get(id);
      if (!f) return json({ error: { message: 'Not found' } }, 404);
      if (state.slowUploadMs > 0) await new Promise((resolve) => setTimeout(resolve, state.slowUploadMs));
      const range = String(getHeader(options.headers, 'content-range') || '');
      const match = /bytes (\d+)-(\d+)\/(\d+|\*)/.exec(range);
      if (!match) return json({ error: { message: `Bad Content-Range: ${range}` } }, 400);
      const start = Number(match[1]);
      const end = Number(match[2]);
      const total = Number(match[3]);
      const chunk = Buffer.isBuffer(options.body) ? Buffer.from(options.body) : Buffer.from(String(options.body || ''));
      if (start === 0 && state.rangeGapOnce && end + 1 < total) {
        state.rangeGapOnce = false;
        const partialEnd = Math.floor(end / 2);
        f.bytes = chunk.subarray(0, partialEnd + 1);
        return new Response(null, { status: 308, headers: { Range: `bytes=0-${partialEnd}` } });
      }
      f.bytes = Buffer.concat([f.bytes.subarray(0, start), chunk]);
      f.modified = new Date().toISOString();
      if (match[3] === '*' || end + 1 < total) {
        return new Response(null, { status: 308, headers: { Range: `bytes=0-${end}` } });
      }
      return json(meta(id));
    }
    return json({ error: { message: `Unexpected mock URL ${method} ${href}` } }, 500);
  };
  return {
    fetchImpl, calls, files, state, get folder() { return folder; },
    set slowUploadMs(value) { state.slowUploadMs = value; },
    get slowUploadMs() { return state.slowUploadMs; },
  };
}

function setupStatic(tmp, apps = [
  { id: 'wordcraft', name: 'WordCraft', version: '0.22.0', description: 'Word processor', icon: 'wordcraft.ico' },
  { id: 'gridcraft', name: 'GridCraft', version: '0.20.0', description: 'Spreadsheet', icon: 'gridcraft.ico' },
]) {
  const staticDir = path.join(tmp, 'static');
  const appsDir = path.join(staticDir, 'apps');
  fs.mkdirSync(appsDir, { recursive: true });
  for (const app of apps) {
    if (app.id.includes('..')) continue;
    fs.mkdirSync(path.join(appsDir, app.id), { recursive: true });
    fs.writeFileSync(path.join(appsDir, app.id, 'index.html'), `<title>${app.name}</title>`);
    if (app.icon) fs.writeFileSync(path.join(appsDir, app.id, app.icon), 'ico');
    if (app.hosting) fs.writeFileSync(path.join(appsDir, app.id, 'HOSTING.md'), app.hosting);
  }
  fs.writeFileSync(path.join(appsDir, 'manifest.json'), JSON.stringify({ updatedAt: new Date().toISOString(), source: 'test', apps }));
  return staticDir;
}

async function startPortal({ probeReady = true, grantedScope, simulateRangeGap, maxUploadBytes, credentials = true, staticApps, ...extra } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'artcraft-portal-test-'));
  const mock = mockGoogle({ probeReady, grantedScope, simulateRangeGap });
  const staticDir = setupStatic(tmp, staticApps);
  const instance = createApp({
    port: 0,
    host: '127.0.0.1',
    publicDir: path.join(ROOT, 'public'),
    staticDir,
    sessionKeyFile: path.join(tmp, 'session.key'),
    publicUrl: 'http://127.0.0.1',
    googleRedirectUri: 'http://127.0.0.1/auth/google/callback',
    googleClientId: credentials ? 'client-id' : '',
    googleClientSecret: credentials ? 'client-secret' : '',
    fetchImpl: mock.fetchImpl,
    ...(maxUploadBytes ? { maxUploadBytes } : {}),
    ...extra,
  });
  const server = instance.app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, tmp, mock, staticDir, instance, server,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
}

function client(base) {
  const cookies = new Map();
  let csrf = null;
  async function req(pathname, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const headers = { ...(options.headers || {}) };
    if (cookies.size) headers.Cookie = [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    let body = options.body;
    if (body !== undefined && body !== null && !(body instanceof FormData) && !(body instanceof ArrayBuffer) && !(body instanceof Uint8Array) && typeof body !== 'string') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && csrf && options.csrf !== false) headers['X-CSRF-Token'] = csrf;
    const response = await fetch(base + pathname, { method, headers, body, redirect: 'manual' });
    const jar = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [response.headers.get('set-cookie')].filter(Boolean);
    for (const item of jar) {
      const first = item.split(';')[0]; const idx = first.indexOf('='); if (idx < 0) continue;
      const name = first.slice(0, idx); const value = first.slice(idx + 1);
      if (!value) cookies.delete(name); else cookies.set(name, value);
    }
    const type = response.headers.get('content-type') || '';
    let data = null;
    if (type.includes('application/json')) { try { data = await response.json(); } catch {} }
    else data = Buffer.from(await response.arrayBuffer());
    if (pathname === '/api/me' && data?.csrfToken) csrf = data.csrfToken;
    return { status: response.status, headers: response.headers, data, setCookies: jar };
  }
  return { req, get csrf() { return csrf; }, set csrf(v) { csrf = v; }, cookies };
}

async function signIn(base, returnTo = '/') {
  const c = client(base);
  const startUrl = returnTo === '/' ? '/api/auth/google/start' : `/api/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`;
  const start = await c.req(startUrl);
  assert.equal(start.status, 302);
  const loc = new URL(start.headers.get('location'));
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(loc.searchParams.get('code_challenge'));
  const state = loc.searchParams.get('state');
  const callback = await c.req(`/auth/google/callback?state=${encodeURIComponent(state)}&code=code-123`);
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get('location'), `${returnTo}${returnTo.includes('?') ? '&' : '?'}connected=1`);
  const me = await c.req('/api/me');
  assert.equal(me.data.authenticated, true);
  c.csrf = me.data.csrfToken;
  return c;
}

test('portal serves dynamic manifest apps, strict headers, /login SPA route, and 404 on missing assets', async (t) => {
  const s = await startPortal();
  t.after(() => s.close());
  const c = client(s.base);
  const health = await c.req('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.service, 'artcraft-host');
  assert.equal(health.data.ok, true);
  const apps = await c.req('/api/apps');
  assert.equal(apps.status, 200);
  assert.deepEqual(apps.data.apps.map((a) => a.id), ['wordcraft', 'gridcraft']);
  assert.equal(apps.data.apps[0].version, '0.22.0');
  assert.equal(apps.data.apps[0].iconUrl, '/app-icons/wordcraft.png');
  assert.equal(apps.data.apps[0].supportsDriveBridge, true);
  assert.ok(apps.data.apps[0].extensions.includes('docx'));

  for (const route of ['/', '/login', '/drive', '/privacy']) {
    const page = await fetch(`${s.base}${route}`);
    assert.equal(page.status, 200, route);
    assert.match(await page.text(), /ArtCraft/);
    assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(page.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  }

  assert.equal((await fetch(`${s.base}/apps/nonexistent/app.wasm`)).status, 404);
  assert.equal((await fetch(`${s.base}/js/missing.js`)).status, 404);
  assert.equal((await fetch(`${s.base}/nope.wasm`)).status, 404);

  const appPage = await fetch(`${s.base}/apps/wordcraft/index.html`);
  assert.equal(appPage.status, 200);
  assert.equal(appPage.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(!(appPage.headers.get('content-security-policy') || '').includes('script-src'));
});

test('Google OAuth cookie session, PKCE, Drive save/list/open/sandboxed download, rename/trash and CSRF', async (t) => {
  const s = await startPortal();
  t.after(() => s.close());
  const c = await signIn(s.base, '/drive');
  assert.equal(c.cookies.get('artcraft_session')?.includes('refresh-secret-1'), false);
  assert.ok(c.cookies.get('artcraft_session')?.startsWith('v1.'));

  const tokenCall = s.mock.calls.find((call) => call.href === 'https://oauth2.googleapis.com/token');
  assert.match(String(tokenCall.body), /code_verifier=/);

  const empty = await c.req('/api/drive/files');
  assert.equal(empty.status, 200);
  assert.equal(empty.data.folder.id, 'folder-artcraft');
  assert.deepEqual(empty.data.files, []);

  const bytes = Buffer.from('Hello from WordCraft');
  const noCsrf = await c.req('/api/drive/save', { method: 'POST', csrf: false, headers: { 'X-File-Name': encodeURIComponent('Notes.docx'), 'X-File-Mime': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'X-Save-Mode': 'save' }, body: bytes });
  assert.equal(noCsrf.status, 403);

  const saved = await c.req('/api/drive/save', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent('Notes.docx'), 'X-File-Mime': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'X-Save-Mode': 'save' }, body: bytes });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.file.name, 'Notes.docx');
  assert.equal(saved.data.file.appId, 'wordcraft');

  const opened = await c.req(`/api/drive/file/${saved.data.file.id}`);
  assert.equal(opened.status, 200);
  assert.equal(opened.data.toString(), 'Hello from WordCraft');
  assert.match(opened.headers.get('content-security-policy') || '', /sandbox/);

  // Active MIME type forces attachment download
  const htmlFile = await c.req('/api/drive/save', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent('evil.html'), 'X-File-Mime': 'text/html', 'X-Save-Mode': 'export' }, body: Buffer.from('<script>alert(1)</script>') });
  assert.equal(htmlFile.status, 200);
  const htmlOpen = await c.req(`/api/drive/file/${htmlFile.data.file.id}`);
  assert.match(htmlOpen.headers.get('content-disposition') || '', /^attachment;/);
  assert.match(htmlOpen.headers.get('content-security-policy') || '', /sandbox; default-src 'none'/);

  // Empty PATCH rename returns 400
  const emptyRename = await c.req(`/api/drive/file/${saved.data.file.id}`, { method: 'PATCH', body: { name: '   ' } });
  assert.equal(emptyRename.status, 400);

  const renamed = await c.req(`/api/drive/file/${saved.data.file.id}`, { method: 'PATCH', body: { name: 'Final notes.docx' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.file.name, 'Final notes.docx');

  // Delete moves file to Trash instead of permanent DELETE
  const trashed = await c.req(`/api/drive/file/${htmlFile.data.file.id}`, { method: 'DELETE' });
  assert.equal(trashed.status, 200);
  assert.equal(trashed.data.trashed, true);
  assert.equal(s.mock.files.get(htmlFile.data.file.id).trashed, true);
  const afterTrash = await c.req('/api/drive/files');
  assert.equal(afterTrash.data.files.some((f) => f.id === htmlFile.data.file.id), false);

  // Logout revokes token and clears session
  const logout = await c.req('/api/auth/logout', { method: 'POST' });
  assert.equal(logout.status, 200);
  assert.ok(s.mock.calls.some((call) => call.href.startsWith('https://oauth2.googleapis.com/revoke')));
  assert.equal((await c.req('/api/me')).data.authenticated, false);
  assert.equal((await c.req('/api/drive/files')).status, 401);
});

test('probeOAuth is advisory and never blocks /api/me or /api/auth/google/start', async (t) => {
  const s = await startPortal({ probeReady: false });
  t.after(() => s.close());
  const c = client(s.base);
  const me = await c.req('/api/me');
  assert.equal(me.data.google.configured, true);
  assert.equal(me.data.google.oauthReady, true);
  const status = await c.req('/api/google/status');
  assert.equal(status.data.oauthReady, false);
  assert.equal(status.data.reason, 'redirect_uri_mismatch');
  const start = await c.req('/api/auth/google/start');
  assert.equal(start.status, 302);
  assert.match(start.headers.get('location'), /^https:\/\/accounts\.google\.com\//);
});

test('missing drive.file scope redirects to /login?google=scope_missing', async (t) => {
  const s = await startPortal({ grantedScope: 'openid email profile' });
  t.after(() => s.close());
  const c = client(s.base);
  const start = await c.req('/api/auth/google/start');
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const cb = await c.req(`/auth/google/callback?state=${encodeURIComponent(state)}&code=code-123`);
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get('location'), '/login?google=scope_missing');
});

test('multi-tab OAuth state map allows two concurrent login flows', async (t) => {
  const s = await startPortal();
  t.after(() => s.close());
  const c = client(s.base);
  const s1 = new URL((await c.req('/api/auth/google/start?returnTo=/')).headers.get('location')).searchParams.get('state');
  const s2 = new URL((await c.req('/api/auth/google/start?returnTo=/drive')).headers.get('location')).searchParams.get('state');
  assert.notEqual(s1, s2);
  // First tab completes cleanly even after second tab started
  const cb1 = await c.req(`/auth/google/callback?state=${encodeURIComponent(s1)}&code=code-1`);
  assert.equal(cb1.status, 302);
  assert.equal(cb1.headers.get('location'), '/?connected=1');
  // Replaying consumed state fails
  const replay = await c.req(`/auth/google/callback?state=${encodeURIComponent(s1)}&code=code-1`);
  assert.equal(replay.headers.get('location'), '/login?google=state');
  // Second tab state is still valid
  const cb2 = await c.req(`/auth/google/callback?state=${encodeURIComponent(s2)}&code=code-2`);
  assert.equal(cb2.headers.get('location'), '/drive?connected=1');
});

test('unconfigured Google redirects to /login?google=not_configured', async (t) => {
  const s = await startPortal({ credentials: false });
  t.after(() => s.close());
  const c = client(s.base);
  const me = await c.req('/api/me');
  assert.equal(me.data.google.configured, false);
  const start = await c.req('/api/auth/google/start');
  assert.equal(start.headers.get('location'), '/login?google=not_configured');
  assert.equal((await c.req('/api/drive/files')).status, 401);
});

test('AuthExpiredError clears session on /api/drive/save', async (t) => {
  const s = await startPortal();
  t.after(() => s.close());
  const c = await signIn(s.base);
  // Clear cached access token so refresh runs and hits failRefresh
  s.instance.google.accessCache.clear();
  s.mock.state.failRefresh = true;
  const res = await c.req('/api/drive/save', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent('Doc.docx'), 'X-Save-Mode': 'save' }, body: Buffer.from('data') });
  assert.equal(res.status, 401);
  assert.equal(res.data.code, 'auth_expired');
  assert.equal((await c.req('/api/me')).data.authenticated, false);
});

test('plain HTTP with NODE_ENV=production does not set Secure cookie flag', async (t) => {
  const prev = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  t.after(() => { process.env.NODE_ENV = prev; });
  const s = await startPortal();
  t.after(() => s.close());
  const c = client(s.base);
  const start = await c.req('/api/auth/google/start');
  const oauthCookie = start.setCookies.find((x) => x.startsWith('artcraft_oauth='));
  assert.ok(oauthCookie);
  assert.ok(!/;\s*Secure\b/i.test(oauthCookie));
});

test('loadDotEnv strips inline comments and config handles safe values', () => {
  const prevPort = process.env.PORT;
  const prevMax = process.env.MAX_UPLOAD_BYTES;
  delete process.env.PORT;
  delete process.env.MAX_UPLOAD_BYTES;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'artcraft-cfg-'));
  try {
    fs.writeFileSync(path.join(tmp, '.env'), 'PORT=4999 # inline comment\nMAX_UPLOAD_BYTES=134217728 # 128 MB\n');
    const cfg = createConfig({ rootDir: tmp, sessionKeyFile: path.join(tmp, 'session.key') });
    assert.equal(cfg.port, 4999);
    assert.equal(cfg.maxUploadBytes, 128 * 1024 * 1024);
    assert.equal(cfg.uploadChunkBytes % 262144, 0);
  } finally {
    if (prevPort === undefined) delete process.env.PORT; else process.env.PORT = prevPort;
    if (prevMax === undefined) delete process.env.MAX_UPLOAD_BYTES; else process.env.MAX_UPLOAD_BYTES = prevMax;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('upload size cap, tampered session cookie, and invalid IDs rejected', async (t) => {
  const s = await startPortal({ maxUploadBytes: 1024 });
  t.after(() => s.close());
  const c = await signIn(s.base);
  const tooBig = await c.req('/api/drive/save', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent('big.bin'), 'X-Save-Mode': 'save' }, body: Buffer.alloc(4096, 1) });
  assert.equal(tooBig.status, 413);
  c.cookies.set('artcraft_session', 'v1.bad.tampered.value');
  assert.equal((await c.req('/api/me')).data.authenticated, false);
  const signed = await signIn(s.base);
  assert.equal((await signed.req('/api/drive/file/..%2F..%2Fetc%2Fpasswd')).status, 400);
});

test('capability detection, unsafe manifest IDs ignored, and icon metadata', async (t) => {
  const s = await startPortal({
    staticApps: [
      { id: 'wordcraft', name: 'WordCraft', version: '1.0.0', description: 'Docs', icon: 'word.ico', sizeBytes: 1234, hosting: '# Hosting\nA page framing WordCraft with `?host=parent` can receive saves.' },
      { id: 'designcraft', name: 'DesignCraft', version: '2.0.0', description: 'Layout', hosting: '# Hosting\n## Embedding in a page\nSave and Export (browser downloads) are blocked without allow-downloads.' },
      { id: 'mystery', name: 'Mystery', version: '3.0.0', description: 'Future app' },
      { id: '../evil', name: 'Evil', version: '1.0.0' },
    ],
  });
  t.after(() => s.close());
  const res = await client(s.base).req('/api/apps');
  assert.equal(res.status, 200);
  const apps = Object.fromEntries(res.data.apps.map((a) => [a.id, a]));
  assert.equal(apps.wordcraft.supportsDriveBridge, true);
  assert.equal(apps.designcraft.supportsDriveBridge, false);
  assert.equal(apps.mystery.supportsDriveBridge, false);
  assert.equal(apps['../evil'], undefined);
  assert.equal(apps.wordcraft.sizeBytes, 1234);
});

test('resumable save streams bounded chunks, respects 308 Range offset, and rejects overload', async (t) => {
  const s = await startPortal({ uploadChunkBytes: 262144, maxConcurrentUploads: 1, maxQueuedUploads: 0, simulateRangeGap: true });
  t.after(() => s.close());
  const c = await signIn(s.base);
  const payload = Buffer.alloc(600_000, 7);
  const saved = await c.req('/api/drive/save', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent('Chunked.docx'), 'X-File-Mime': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'X-Save-Mode': 'save' }, body: payload });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const stored = s.mock.files.get(saved.data.file.id);
  assert.equal(stored.bytes.length, payload.length);
  assert.ok(stored.bytes.equals(payload));

  s.mock.slowUploadMs = 200;
  const headers = { 'X-File-Name': encodeURIComponent('Small.docx'), 'X-File-Mime': 'application/octet-stream', 'X-Save-Mode': 'save' };
  const [first, second] = await Promise.all([
    c.req('/api/drive/save', { method: 'POST', headers, body: Buffer.from('one') }),
    c.req('/api/drive/save', { method: 'POST', headers, body: Buffer.from('two') }),
  ]);
  assert.deepEqual([first.status, second.status].sort((a, b) => a - b), [200, 429]);
});
