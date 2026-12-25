import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function mockGoogle({ probeReady = true } = {}) {
  const files = new Map();
  const sessions = new Map();
  const calls = [];
  const state = { slowUploadMs: 0 };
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
    return { id, name: f.name, mimeType: f.mime, size: String(f.bytes.length), modifiedTime: f.modified, createdTime: f.modified, webViewLink: `https://drive.google.com/file/d/${id}/view`, trashed: false };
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
        if (body.includes('revoked-token')) return json({ error: 'invalid_grant', error_description: 'Token revoked' }, 400);
        return json({ access_token: 'access-2', expires_in: 3600 });
      }
      return json({ access_token: 'access-1', refresh_token: 'refresh-secret-1', expires_in: 3600 });
    }
    if (href === 'https://www.googleapis.com/oauth2/v3/userinfo') return json({ sub: 'google-sub-1', email: 'writer@example.com', name: 'Asha Writer' });
    if (href.startsWith('https://www.googleapis.com/drive/v3/files')) {
      const u = new URL(href);
      if (method === 'GET' && u.searchParams.get('q')?.includes("mimeType = 'application/vnd.google-apps.folder'")) {
        return json({ files: folder ? [{ id: folder, name: 'ArtCraft', webViewLink: `https://drive.google.com/drive/folders/${folder}` }] : [] });
      }
      if (method === 'GET' && u.searchParams.get('q')?.includes("in parents")) {
        const list = [...files.values()].map((f) => meta(f.id));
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
        files.set(id, { id, name: data.name, mime: data.mimeType || 'application/octet-stream', bytes: Buffer.alloc(0), modified: new Date().toISOString() });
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
        f.name = data.name;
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
          files.set(id, { id, name: data.name, mime, bytes: Buffer.alloc(0), modified: new Date().toISOString() });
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
      const chunk = Buffer.isBuffer(options.body) ? Buffer.from(options.body) : Buffer.from(String(options.body || ''));
      f.bytes = Buffer.concat([f.bytes, chunk]);
      f.modified = new Date().toISOString();
      const end = Number(match[2]);
      const total = Number(match[3]);
      if (match[3] === '*' || end + 1 < total) return new Response(null, { status: 308 });
      return json(meta(id));
    }
    return json({ error: { message: `Unexpected mock URL ${method} ${href}` } }, 500);
  };
  return {
    fetchImpl, calls, files, get folder() { return folder; },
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
    fs.mkdirSync(path.join(appsDir, app.id), { recursive: true });
    fs.writeFileSync(path.join(appsDir, app.id, 'index.html'), `<title>${app.name}</title>`);
    if (app.icon) fs.writeFileSync(path.join(appsDir, app.id, app.icon), 'ico');
    if (app.hosting) fs.writeFileSync(path.join(appsDir, app.id, 'HOSTING.md'), app.hosting);
  }
  fs.writeFileSync(path.join(appsDir, 'manifest.json'), JSON.stringify({ updatedAt: new Date().toISOString(), source: 'test', apps }));
  return staticDir;
}

async function startPortal({ probeReady = true, maxUploadBytes, credentials = true, staticApps, ...extra } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'artcraft-portal-test-'));
  const mock = mockGoogle({ probeReady });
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
    else if (!response.headers.get('content-disposition') && response.headers.get('x-file-name')) data = Buffer.from(await response.arrayBuffer());
    else data = Buffer.from(await response.arrayBuffer());
    if (pathname === '/api/me' && data?.csrfToken) csrf = data.csrfToken;
    return { status: response.status, headers: response.headers, data };
  }
  return { req, get csrf() { return csrf; }, set csrf(v) { csrf = v; }, cookies };
}

async function signIn(base) {
  const c = client(base);
  const start = await c.req('/api/auth/google/start');
  assert.equal(start.status, 302);
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const callback = await c.req(`/auth/google/callback?state=${encodeURIComponent(state)}&code=code-123`);
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get('location'), '/?connected=1');
  const me = await c.req('/api/me');
  assert.equal(me.data.authenticated, true);
  c.csrf = me.data.csrfToken;
  return c;
}

test('portal serves dynamic manifest apps and strict portal headers', async (t) => {
  const s = await startPortal();
  t.after(() => s.close());
  const c = client(s.base);
  const health = await c.req('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.service, 'artcraft-host');
  const apps = await c.req('/api/apps');
  assert.equal(apps.status, 200);
  assert.deepEqual(apps.data.apps.map((a) => a.id), ['wordcraft', 'gridcraft']);
  assert.equal(apps.data.apps[0].version, '0.22.0');
  assert.equal(apps.data.apps[0].iconUrl, '/app-icons/wordcraft.png');
  assert.equal(apps.data.apps[0].supportsDriveBridge, true);
  assert.ok(apps.data.apps[0].extensions.includes('docx'));
  const home = await fetch(`${s.base}/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /ArtCraft/);
  assert.match(home.headers.get('content-security-policy'), /script-src 'self'/);
  assert.match(home.headers.get('content-security-policy'), /frame-src 'self'/);
  assert.equal(home.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  const appPage = await fetch(`${s.base}/apps/wordcraft/index.html`);
  assert.equal(appPage.status, 200);
  assert.ok(!(appPage.headers.get('content-security-policy') || '').includes('script-src'));
});

test('Google OAuth cookie session, Drive-only save/list/open/download, rename/delete and CSRF', async (t) => {
  const s = await startPortal();
  t.after(() => s.close());
  const c = await signIn(s.base);
  assert.equal(c.cookies.get('artcraft_session')?.includes('refresh-secret-1'), false);
  assert.ok(c.cookies.get('artcraft_session')?.startsWith('v1.'));

  const empty = await c.req('/api/drive/files');
  assert.equal(empty.status, 200);
  assert.equal(empty.data.folder.id, 'folder-artcraft');
  assert.deepEqual(empty.data.files, []);
  assert.equal(s.mock.folder, 'folder-artcraft');

  const bytes = Buffer.from('Hello from WordCraft');
  const noCsrf = await c.req('/api/drive/save', { method: 'POST', csrf: false, headers: { 'X-File-Name': encodeURIComponent('Notes.docx'), 'X-File-Mime': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'X-Save-Mode': 'save' }, body: bytes });
  assert.equal(noCsrf.status, 403);

  const saved = await c.req('/api/drive/save', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent('Notes.docx'), 'X-File-Mime': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'X-Save-Mode': 'save' }, body: bytes });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.file.name, 'Notes.docx');
  assert.equal(saved.data.file.appId, 'wordcraft');
  assert.equal(s.mock.files.get(saved.data.file.id).bytes.toString(), 'Hello from WordCraft');

  const list = await c.req('/api/drive/files');
  assert.equal(list.data.files.length, 1);
  assert.equal(list.data.files[0].appId, 'wordcraft');

  const opened = await c.req(`/api/drive/file/${saved.data.file.id}`);
  assert.equal(opened.status, 200);
  assert.equal(opened.data.toString(), 'Hello from WordCraft');
  assert.equal(decodeURIComponent(opened.headers.get('x-file-name')), 'Notes.docx');
  const dl = await c.req(`/api/drive/file/${saved.data.file.id}?download=1`);
  assert.match(dl.headers.get('content-disposition'), /^attachment;/);

  const updated = await c.req('/api/drive/save', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent('Notes.docx'), 'X-File-Mime': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'X-Save-Mode': 'save', 'X-Drive-Id': saved.data.file.id }, body: Buffer.from('Updated bytes') });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.file.id, saved.data.file.id);
  assert.equal(s.mock.files.get(saved.data.file.id).bytes.toString(), 'Updated bytes');

  const copy = await c.req('/api/drive/save', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent('Export.pdf'), 'X-File-Mime': 'application/pdf', 'X-Save-Mode': 'export' }, body: Buffer.from('PDF copy') });
  assert.equal(copy.status, 200);
  assert.notEqual(copy.data.file.id, saved.data.file.id);

  const renamed = await c.req(`/api/drive/file/${saved.data.file.id}`, { method: 'PATCH', body: { name: 'Final notes.docx' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.file.name, 'Final notes.docx');

  const deleted = await c.req(`/api/drive/file/${copy.data.file.id}`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  assert.equal(s.mock.files.has(copy.data.file.id), false);

  // Nothing was written into the portal directory by uploads/saves.
  const leftover = fs.readdirSync(s.tmp).filter((n) => !['static', 'session.key'].includes(n));
  assert.deepEqual(leftover, []);

  const logout = await c.req('/api/auth/logout', { method: 'POST' });
  assert.equal(logout.status, 200);
  const me = await c.req('/api/me');
  assert.equal(me.data.authenticated, false);
  assert.equal((await c.req('/api/drive/files')).status, 401);
});

test('Google setup probe reports redirect_uri_mismatch and blocks broken sign-in', async (t) => {
  const s = await startPortal({ probeReady: false });
  t.after(() => s.close());
  const c = client(s.base);
  const me = await c.req('/api/me');
  assert.equal(me.data.google.configured, true);
  assert.equal(me.data.google.oauthReady, false);
  assert.equal(me.data.google.reason, 'redirect_uri_mismatch');
  assert.equal(me.data.google.redirectUri, 'http://127.0.0.1/auth/google/callback');
  const start = await c.req('/api/auth/google/start');
  assert.equal(start.status, 302);
  assert.equal(start.headers.get('location'), '/?google=setup_required');
});

test('unconfigured Google stays honest and apps remain usable', async (t) => {
  const s = await startPortal({ credentials: false });
  t.after(() => s.close());
  const c = client(s.base);
  const me = await c.req('/api/me');
  assert.equal(me.data.google.configured, false);
  const start = await c.req('/api/auth/google/start');
  assert.equal(start.headers.get('location'), '/?google=not_configured');
  assert.equal((await c.req('/api/drive/files')).status, 401);
});

test('upload size cap and tampered session cookie are rejected', async (t) => {
  const s = await startPortal({ maxUploadBytes: 1024 });
  t.after(() => s.close());
  const c = await signIn(s.base);
  const tooBig = await c.req('/api/drive/save', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent('big.bin'), 'X-Save-Mode': 'save' }, body: Buffer.alloc(4096, 1) });
  assert.equal(tooBig.status, 413);
  c.cookies.set('artcraft_session', 'v1.bad.tampered.value');
  const me = await c.req('/api/me');
  assert.equal(me.data.authenticated, false);
});

test('Drive call rejects invalid ids and requires auth', async (t) => {
  const s = await startPortal();
  t.after(() => s.close());
  const c = client(s.base);
  assert.equal((await c.req('/api/drive/files')).status, 401);
  assert.ok([401, 404].includes((await c.req('/api/drive/file/../../etc/passwd')).status));
  const signed = await signIn(s.base);
  assert.equal((await signed.req('/api/drive/file/..%2F..%2Fetc%2Fpasswd')).status, 400);
});

test('capability detection, official logos and size metadata adapt to each release', async (t) => {
  const s = await startPortal({
    staticApps: [
      { id: 'wordcraft', name: 'WordCraft', version: '1.0.0', description: 'Docs', icon: 'word.ico', sizeBytes: 1234, hosting: '# Hosting\nA page framing WordCraft with `?host=parent` can receive saves.' },
      { id: 'designcraft', name: 'DesignCraft', version: '2.0.0', description: 'Layout', hosting: '# Hosting\n## Embedding in a page\nSave and Export (browser downloads) are blocked without allow-downloads.' },
      { id: 'mystery', name: 'Mystery', version: '3.0.0', description: 'Future app' },
    ],
  });
  t.after(() => s.close());
  const c = client(s.base);
  const res = await c.req('/api/apps');
  assert.equal(res.status, 200);
  const apps = Object.fromEntries(res.data.apps.map((a) => [a.id, a]));
  assert.equal(apps.wordcraft.supportsDriveBridge, true);
  assert.equal(apps.designcraft.supportsDriveBridge, false);
  assert.equal(apps.mystery.supportsDriveBridge, false);
  assert.equal(apps.wordcraft.iconUrl, '/app-icons/wordcraft.png');
  assert.equal(apps.designcraft.iconUrl, '/app-icons/designcraft.png');
  assert.equal(apps.wordcraft.sizeBytes, 1234);
  assert.equal(apps.mystery.iconUrl, null);
});

test('resumable save streams bounded chunks and upload queue rejects overload', async (t) => {
  const s = await startPortal({ uploadChunkBytes: 128, maxConcurrentUploads: 1, maxQueuedUploads: 0 });
  t.after(() => s.close());
  const c = await signIn(s.base);
  s.mock.slowUploadMs = 5;
  const payload = Buffer.alloc(600, 7);
  const saved = await c.req('/api/drive/save', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent('Chunked.docx'), 'X-File-Mime': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'X-Save-Mode': 'save' }, body: payload });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const stored = s.mock.files.get(saved.data.file.id);
  assert.equal(stored.bytes.length, 600);
  assert.ok(stored.bytes.equals(payload));
  const chunkCalls = s.mock.calls.filter((call) => call.method === 'PUT' && call.href.startsWith('https://www.googleapis.com/upload-session/'));
  assert.equal(chunkCalls.length, 5);
  assert.deepEqual(chunkCalls.map((call) => Number(call.headers['Content-Length'])), [128, 128, 128, 128, 88]);
  assert.deepEqual(chunkCalls.map((call) => call.headers['Content-Range']), ['bytes 0-127/600', 'bytes 128-255/600', 'bytes 256-383/600', 'bytes 384-511/600', 'bytes 512-599/600']);
  const leftover = fs.readdirSync(s.tmp).filter((n) => !['static', 'session.key'].includes(n));
  assert.deepEqual(leftover, []);

  s.mock.slowUploadMs = 200;
  const headers = { 'X-File-Name': encodeURIComponent('Small.docx'), 'X-File-Mime': 'application/octet-stream', 'X-Save-Mode': 'save' };
  const [first, second] = await Promise.all([
    c.req('/api/drive/save', { method: 'POST', headers, body: Buffer.from('one') }),
    c.req('/api/drive/save', { method: 'POST', headers, body: Buffer.from('two') }),
  ]);
  const statuses = [first.status, second.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 429]);
});
