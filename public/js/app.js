const root = document.getElementById('root');
const state = {
  me: null,
  apps: [],
  appsUpdatedAt: null,
  appsSource: '',
  drive: { files: [], folder: null, loaded: false, loading: false, error: '' },
  workspace: null,
  probeTimer: null,
  toastTimer: null,
};

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const initials = (name) => String(name || 'A').trim().split(/\s+/).slice(0, 2).map((x) => x[0] || '').join('').toUpperCase() || 'A';

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return v + ' B';
  if (v < 1048576) return (v / 1024).toFixed(1) + ' KB';
  if (v < 1073741824) return (v / 1048576).toFixed(1) + ' MB';
  return (v / 1073741824).toFixed(2) + ' GB';
}
function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
function fmtShortDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
function timeNow() {
  return new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
function toast(message, kind = '') {
  document.querySelectorAll('.toast').forEach((n) => n.remove());
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = message;
  document.body.appendChild(el);
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.remove(), 4800);
}

const MIME_BY_EXT = {
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', json: 'application/json', zip: 'application/zip',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac',
  dwg: 'application/acad', dxf: 'image/vnd.dxf', stl: 'model/stl', fig: 'application/figma',
};
function extOf(name) {
  const base = String(name || '').split('/').pop();
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}
function mimeFor(name) {
  return MIME_BY_EXT[extOf(name)] || 'application/octet-stream';
}

async function api(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  let body = options.body;
  if (body !== undefined && body !== null && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && typeof body !== 'string') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && state.me?.csrfToken) headers['X-CSRF-Token'] = state.me.csrfToken;
  const response = await fetch(path, { method, headers, body, credentials: 'same-origin' });
  const type = response.headers.get('content-type') || '';
  let data = null;
  if (type.includes('application/json')) { try { data = await response.json(); } catch {} }
  if (!response.ok) {
    const error = new Error(data?.error || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return data;
}

function appById(id) { return state.apps.find((a) => a.id === id) || null; }
function appForFileName(name) {
  const ext = extOf(name);
  if (!ext) return null;
  return state.apps.find((a) => Array.isArray(a.extensions) && a.extensions.includes(ext)) || null;
}
function iconHtml(app, cls = 'app-icon') {
  if (app?.iconUrl) return `<div class="${cls}"><img src="${esc(app.iconUrl)}" alt="" loading="lazy"></div>`;
  return `<div class="${cls}"><span>${esc((app?.name || 'A').trim()[0] || 'A')}</span></div>`;
}
function fileIconHtml(file) {
  const app = file.appId ? appById(file.appId) : null;
  if (app?.iconUrl) return `<div class="file-icon"><img src="${esc(app.iconUrl)}" alt="" loading="lazy"></div>`;
  return `<div class="file-icon"><span>${esc((file.appName || file.appId || file.ext || 'file').slice(0, 2).toUpperCase())}</span></div>`;
}

function headerHtml(active) {
  const me = state.me;
  let right = '';
  if (me?.authenticated) {
    right = `<span class="account-chip"><span class="account-dot">${esc(initials(me.user.name))}</span><span>${esc(me.user.email)}</span></span><button class="btn btn-quiet btn-small" id="logoutBtn">Sign out</button>`;
  } else if (me?.google?.oauthReady) {
    right = `<a class="btn btn-small" href="/api/auth/google/start">Sign in with Google</a>`;
  } else {
    right = `<a class="btn btn-small" href="/#drive-setup">Connect Google Drive</a>`;
  }
  return `<header class="site-header">
    <a class="brand" href="/" data-route><strong>ArtCraft</strong><span>by BrownWorld</span></a>
    <nav class="site-nav">
      <a class="nav-link ${active === 'apps' ? 'active' : ''}" href="/" data-route>Apps</a>
      <a class="nav-link ${active === 'drive' ? 'active' : ''}" href="/drive" data-route>Google Drive</a>
    </nav>
    <div class="header-right">${right}</div>
  </header>`;
}

function setupNoticeHtml() {
  const g = state.me?.google;
  if (state.me?.authenticated) return '';
  if (!g?.configured) {
    return `<div class="notice" id="drive-setup"><strong>Google Drive isn't configured on this server yet.</strong>
      <p>Add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> to the server environment for a Google OAuth web client. You can still open every app and use it with files on your computer.</p>
      <p class="hint">Setup instructions are in the repository's README and docs/DEPLOYMENT.md.</p></div>`;
  }
  if (!g.oauthReady) {
    return `<div class="notice" id="drive-setup"><strong>Google Drive needs one Google Cloud step.</strong>
      <p>Google rejected the redirect URL for this domain. Add this exact URL under <em>APIs &amp; Services → Credentials → your OAuth 2.0 Client ID → Authorized redirect URIs</em>:</p>
      <div class="copy-row"><code>${esc(g.redirectUri)}</code><button class="btn btn-small" data-copy="${esc(g.redirectUri)}">Copy URL</button></div>
      <p class="hint">This page checks automatically and turns on Google sign-in as soon as that redirect URI is saved.</p></div>`;
  }
  return '';
}

function googleButtonHtml(label = 'Sign in with Google') {
  if (state.me?.authenticated) return `<span class="status-note">Signed in as ${esc(state.me.user.email)}</span>`;
  if (state.me?.google?.oauthReady) return `<a class="btn btn-primary" href="/api/auth/google/start">${esc(label)}</a>`;
  return `<a class="btn" href="/#drive-setup">Connect Google Drive</a>`;
}

function footerHtml() {
  return `<footer class="site-footer">
    <div>ArtCraft apps are open-source projects by <a href="https://github.com/storytold" target="_blank" rel="noopener">storytold</a>, served unmodified from their official web releases (MIT / Apache-2.0). Builds refresh automatically from GitHub releases.${state.appsUpdatedAt ? ` Last checked ${esc(fmtDate(state.appsUpdatedAt))}.` : ''}</div>
    <div>Hosted by BrownWorld · <a href="https://github.com/asingh1905/brownworld-artcraft" target="_blank" rel="noopener">source &amp; setup guide</a></div>
  </footer>`;
}

function driveRowsHtml(files, compact = false) {
  if (!files.length) {
    return `<div class="empty"><strong>No files in ArtCraft yet</strong>Open an app and save, or upload a file from your computer. It will be stored in your Google Drive under “ArtCraft”.</div>`;
  }
  return files.map((file) => {
    const app = file.appId ? appById(file.appId) : null;
    const open = app ? `<a class="btn btn-small" href="/workspace/${esc(app.id)}?file=${esc(file.id)}" data-route>Open</a>` : '';
    if (compact) {
      return `<div class="file-row" style="grid-template-columns:minmax(0,1fr) auto">
        <div class="file-main">${fileIconHtml(file)}<span class="file-name">${esc(file.name)}</span></div>
        <div class="file-actions">${open || `<span class="muted tiny">${esc(file.ext || 'file')}</span>`}</div>
      </div>`;
    }
    return `<div class="file-row">
      <div class="file-main">${fileIconHtml(file)}<span class="file-name" title="${esc(file.name)}">${esc(file.name)}</span></div>
      <span class="muted">${esc(file.appName || (file.ext ? file.ext.toUpperCase() : 'File'))}</span>
      <span class="muted">${fmtBytes(file.size)}</span>
      <span class="muted">${fmtDate(file.modifiedTime)}</span>
      <div class="file-actions">
        ${open}
        <a class="btn btn-small" href="/api/drive/file/${esc(file.id)}?download=1" title="Download">Save</a>
        <a class="btn btn-small" href="${esc(file.webViewLink)}" target="_blank" rel="noopener" title="Open in Google Drive">Drive ↗</a>
        <button class="btn btn-small" data-rename="${esc(file.id)}" title="Rename">Rename</button>
        <button class="btn btn-small btn-danger" data-delete="${esc(file.id)}" title="Delete">Delete</button>
      </div>
    </div>`;
  }).join('');
}

function renderHome() {
  destroyWorkspace();
  document.body.classList.remove('workspace-mode');
  const me = state.me;
  const signedIn = Boolean(me?.authenticated);
  const appsHtml = state.apps.length
    ? state.apps.map((app) => `<a class="app-card" href="/workspace/${esc(app.id)}" data-route>
        <div class="app-card-top">${iconHtml(app)}<span class="app-version">${app.version ? 'v' + esc(app.version) : ''}</span></div>
        <h3>${esc(app.name)}</h3>
        <p class="app-desc">${esc(app.description || 'Open the official ' + app.name + ' web app.')}</p>
        <div class="app-card-footer"><span>Open ${esc(app.name)}</span><span>${esc(app.category || 'Creative')}</span></div>
      </a>`).join('')
    : `<div class="empty" style="grid-column:1/-1"><strong>No official apps installed yet</strong>The server updates them from GitHub releases automatically. Run scripts/update_upstream_apps.sh or wait for the updater timer.</div>`;
  const recent = state.drive.files.slice(0, 4);
  const driveBlock = signedIn
    ? `<div class="panel">
        <div class="section-head" style="margin:0 0 10px"><div><h3>Recent in Google Drive</h3><p class="panel-sub" style="margin:2px 0 0">Your ArtCraft folder in your own Drive.</p></div><a class="btn btn-small" href="/drive" data-route>All files</a></div>
        <div class="file-list">${driveRowsHtml(recent, true)}</div>
      </div>`
    : `<div class="panel">
        <h3>Files live in your Google Drive</h3>
        <p class="panel-sub">ArtCraft does not keep a copy of your documents on this server.</p>
        <p class="muted" style="font-size:13.5px;line-height:1.65">Sign in with Google once and every app save lands in a folder called <strong>ArtCraft</strong> in your own Drive. Until then, each app works in its normal browser mode — opening and saving files on your computer.</p>
      </div>`;
  root.innerHTML = `${headerHtml('apps')}
    <main class="page">
      <section class="hero">
        <div>
          <p class="eyebrow">Official ArtCraft apps · in your browser</p>
          <h1>Your studio, <em>right here.</em></h1>
          <p class="lead">The real open-source Craft apps — documents, spreadsheets, slides, PDFs, photos, vector art, video, audio and CAD — running as web apps on this domain. Pick one and start working. Save into your own Google Drive when you're signed in.</p>
          <div class="hero-actions">
            ${googleButtonHtml('Sign in with Google')}
            <a class="btn" href="#apps">Browse the apps</a>
            ${signedIn ? `<a class="btn btn-quiet" href="/drive" data-route>Open Google Drive</a>` : ''}
          </div>
          ${setupNoticeHtml()}
        </div>
        <aside class="hero-note">
          <h2>How files work here</h2>
          <p>The apps are the exact upstream web builds, kept up to date automatically from their GitHub releases — nothing rewritten or faked.</p>
          <ul>
            <li>Google Drive only: files are saved in your Drive, not in a server cloud.</li>
            <li>Signed out: apps open and save files on your computer as usual.</li>
            <li>Signed in: Save in any app writes straight to Drive.</li>
          </ul>
        </aside>
      </section>

      <div class="section-head" id="apps"><div><h2>Apps</h2><p>${state.apps.length} official ArtCraft web apps${state.appsUpdatedAt ? ' · checked ' + esc(fmtShortDate(state.appsUpdatedAt)) : ''}</p></div>${googleButtonHtml('Sign in for Drive saving')}</div>
      <section class="app-grid">${appsHtml}</section>

      <section class="drive-preview">
        ${driveBlock}
        <div class="panel">
          <h3>About ArtCraft</h3>
          <p class="panel-sub">A quiet home for the whole Craft family.</p>
          <p class="muted" style="font-size:13.5px;line-height:1.65">Each app runs locally in your browser as WebAssembly. The host page you're looking at is deliberately small: it opens the apps, bridges their Open/Save to your Google Drive, and stays out of the way.</p>
          <p class="muted" style="font-size:13.5px;line-height:1.65">Want to run it yourself? The source, one-line updater and setup notes are in the GitHub repo.</p>
          <div style="margin-top:14px"><a class="btn" href="https://github.com/asingh1905/brownworld-artcraft" target="_blank" rel="noopener">View source on GitHub ↗</a></div>
        </div>
      </section>
      ${footerHtml()}
    </main>`;
  bindCommon();
  bindDriveActions(null);
  if (signedIn && !state.drive.loaded && !state.drive.loading) {
    loadDriveFiles(true).then(() => { if (!state.workspace && location.pathname === '/') renderHome(); }).catch(handleError);
  }
}

function renderDrive() {
  destroyWorkspace();
  document.body.classList.remove('workspace-mode');
  const me = state.me;
  let main = '';
  if (!me?.authenticated) {
    main = `<h1 class="page-title">Google Drive</h1>
      <p class="page-lead">Your ArtCraft files live in a folder called <strong>ArtCraft</strong> inside your own Google Drive. This server never stores your documents.</p>
      <div class="signin-panel"><h2>Connect your Google Drive</h2><p>Sign in with Google to see the files in your ArtCraft folder and save from every app.</p>${googleButtonHtml('Sign in with Google')}</div>
      ${setupNoticeHtml()}`;
  } else {
    main = `<div style="display:flex;align-items:flex-end;justify-content:space-between;gap:18px;flex-wrap:wrap">
        <div><h1 class="page-title">Google Drive</h1><p class="page-lead" style="margin-bottom:10px">Files in your ArtCraft folder. They belong to your Google account — nothing is kept on this server.</p></div>
        ${state.drive.folder ? `<a class="gdrive-folder" href="${esc(state.drive.folder.url)}" target="_blank" rel="noopener">ArtCraft folder in Drive ↗</a>` : ''}
      </div>
      <div class="drive-toolbar">
        <input class="search-input" id="driveSearch" placeholder="Search files…" aria-label="Search Drive files">
        <span class="spacer"></span>
        <button class="btn btn-small" id="driveRefresh">Refresh</button>
        <button class="btn btn-primary btn-small" id="driveUploadBtn">Upload a file</button>
        <input type="file" id="driveUploadInput" hidden>
      </div>
      <div class="file-list" id="driveFilesList">
        <div class="file-row head"><span>Name</span><span>App</span><span>Size</span><span>Modified</span><span></span></div>
        ${state.drive.loading ? `<div class="empty"><span class="spinner"></span> Loading your Drive…</div>` : state.drive.error ? `<div class="empty"><strong>Could not load Drive</strong>${esc(state.drive.error)}</div>` : driveRowsHtml(state.drive.files)}
      </div>`;
  }
  root.innerHTML = `${headerHtml('drive')}<main class="page">${main}${footerHtml()}</main>`;
  bindCommon();
  if (me?.authenticated) {
    bindDriveActions(() => renderDrive());
    const syncInput = () => {
      const query = (document.getElementById('driveSearch')?.value || '').trim().toLowerCase();
      const files = state.drive.files.filter((f) => !query || f.name.toLowerCase().includes(query));
      const list = document.getElementById('driveFilesList');
      if (list) list.innerHTML = `<div class="file-row head"><span>Name</span><span>App</span><span>Size</span><span>Modified</span><span></span></div>${driveRowsHtml(files)}`;
      bindDriveActions(() => renderDrive());
      bindCommon();
    };
    document.getElementById('driveSearch')?.addEventListener('input', syncInput);
    document.getElementById('driveRefresh')?.addEventListener('click', async () => {
      state.drive.loading = true;
      try { await loadDriveFiles(); } catch (e) { handleError(e); }
      renderDrive();
    });
    const uploadBtn = document.getElementById('driveUploadBtn');
    const uploadInput = document.getElementById('driveUploadInput');
    uploadBtn?.addEventListener('click', () => uploadInput?.click());
    uploadInput?.addEventListener('change', async () => {
      const file = uploadInput.files?.[0];
      uploadInput.value = '';
      if (!file) return;
      try {
        toast('Uploading to your Google Drive…');
        await saveBytesToDrive({ name: file.name, bytes: await file.arrayBuffer(), mime: file.type || mimeFor(file.name), mode: 'saveAs' });
        toast('Saved to your Google Drive.');
        await loadDriveFiles(true);
        renderDrive();
      } catch (e) { handleError(e); }
    });
    if (!state.drive.loaded && !state.drive.loading) {
      state.drive.loading = true;
      loadDriveFiles().then(() => { if (location.pathname === '/drive') renderDrive(); }).catch(handleError);
    }
  }
}

function bindCommon() {
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(btn.dataset.copy); toast('Copied to clipboard.'); }
      catch { toast('Select the URL and copy it manually.'); }
    });
  });
  const logout = document.getElementById('logoutBtn');
  if (logout && !logout.dataset.bound) {
    logout.dataset.bound = '1';
    logout.addEventListener('click', async () => {
      try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
      state.me.authenticated = false;
      state.me.user = null;
      state.me.csrfToken = null;
      state.drive = { files: [], folder: null, loaded: false, loading: false, error: '' };
      toast('Signed out.');
      navigate('/');
    });
  }
}

function bindDriveActions(onChange) {
  document.querySelectorAll('[data-rename]').forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', async () => {
      const file = state.drive.files.find((f) => f.id === btn.dataset.rename);
      if (!file) return;
      const name = await promptDialog('Rename file', 'File name', file.name);
      if (!name || name === file.name) return;
      try {
        await api(`/api/drive/file/${encodeURIComponent(file.id)}`, { method: 'PATCH', body: { name } });
        toast('Renamed.');
        await loadDriveFiles(true);
        if (onChange) onChange(); else if (location.pathname === '/') renderHome();
      } catch (e) { handleError(e); }
    });
  });
  document.querySelectorAll('[data-delete]').forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', async () => {
      const file = state.drive.files.find((f) => f.id === btn.dataset.delete);
      if (!file) return;
      const ok = await confirmDialog('Move to Google Drive trash?', `“${file.name}” will be deleted from your ArtCraft folder in Google Drive.`, 'Delete file');
      if (!ok) return;
      try {
        await api(`/api/drive/file/${encodeURIComponent(file.id)}`, { method: 'DELETE' });
        toast('Deleted from Drive.');
        await loadDriveFiles(true);
        if (onChange) onChange(); else if (location.pathname === '/') renderHome();
      } catch (e) { handleError(e); }
    });
  });
}

async function loadDriveFiles(quiet = false) {
  if (!state.me?.authenticated) return;
  if (!quiet) { state.drive.loading = true; state.drive.error = ''; }
  try {
    const data = await api('/api/drive/files');
    state.drive.files = data.files || [];
    state.drive.folder = data.folder || null;
    state.drive.loaded = true;
    state.drive.error = '';
  } catch (error) {
    state.drive.error = error.message;
    if (!quiet) state.drive.loading = false;
    throw error;
  } finally {
    state.drive.loading = false;
  }
}

function handleError(error) {
  if (error?.status === 401) {
    state.me.authenticated = false;
    state.me.user = null;
    state.me.csrfToken = null;
    state.drive = { files: [], folder: null, loaded: false, loading: false, error: '' };
    toast('Your Google session ended. Please sign in again.');
    if (location.pathname.startsWith('/workspace/')) render(); else if (location.pathname === '/drive') renderDrive(); else renderHome();
    return;
  }
  toast(error?.message || 'Something went wrong.', 'error');
}

/* ---------- modal helpers ---------- */
function openModal({ title, subtitle = '', body = '', actions = '', wide = false }) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><div><h3>${esc(title)}</h3>${subtitle ? `<p class="modal-sub">${esc(subtitle)}</p>` : ''}</div><button class="icon-btn" data-close-modal aria-label="Close">×</button></div>
    <div class="modal-body">${body}</div>${actions ? `<div class="modal-actions">${actions}</div>` : ''}</div>`;
  document.body.appendChild(backdrop);
  const close = () => { backdrop.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop || e.target.closest('[data-close-modal]')) close(); });
  return { element: backdrop.querySelector('.modal'), close };
}
function confirmDialog(title, message, confirmLabel = 'Confirm') {
  return new Promise((resolve) => {
    const modal = openModal({ title, body: `<p style="color:var(--ink-soft);margin:0">${esc(message)}</p>`, actions: `<button class="btn" data-cancel>Cancel</button><button class="btn btn-danger" data-ok>${esc(confirmLabel)}</button>` });
    modal.element.querySelector('[data-cancel]').onclick = () => { modal.close(); resolve(false); };
    modal.element.querySelector('[data-ok]').onclick = () => { modal.close(); resolve(true); };
    modal.element.querySelector('[data-close-modal]')?.addEventListener('click', () => resolve(false));
  });
}
function promptDialog(title, label, value = '') {
  return new Promise((resolve) => {
    const modal = openModal({ title, body: `<div class="form-row"><label for="promptInput">${esc(label)}</label><input class="field" id="promptInput" value="${esc(value)}" maxlength="200"></div>`, actions: `<button class="btn" data-cancel>Cancel</button><button class="btn btn-primary" data-ok>Save</button>` });
    const input = modal.element.querySelector('#promptInput');
    const done = () => { const v = input.value.trim(); modal.close(); resolve(v || null); };
    modal.element.querySelector('[data-cancel]').onclick = () => { modal.close(); resolve(null); };
    modal.element.querySelector('[data-ok]').onclick = done;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(); });
    modal.element.querySelector('[data-close-modal]')?.addEventListener('click', () => resolve(null));
    setTimeout(() => input.focus(), 30);
  });
}

/* ---------- Google Drive byte helpers ---------- */
async function saveBytesToDrive({ name, bytes, mime, mode = 'save', driveId = null }) {
  const headers = {
    'Content-Type': 'application/octet-stream',
    'X-File-Name': encodeURIComponent(name || 'Untitled'),
    'X-File-Mime': mime || mimeFor(name),
    'X-Save-Mode': mode,
  };
  if (driveId) headers['X-Drive-Id'] = driveId;
  if (state.me?.csrfToken) headers['X-CSRF-Token'] = state.me.csrfToken;
  const response = await fetch('/api/drive/save', { method: 'POST', headers, body: bytes, credentials: 'same-origin' });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error || 'Could not save to Google Drive.');
    error.status = response.status;
    throw error;
  }
  return data.file;
}
async function fetchDriveBytes(fileId) {
  const response = await fetch(`/api/drive/file/${encodeURIComponent(fileId)}`, { credentials: 'same-origin' });
  if (!response.ok) {
    let message = 'Could not open that Drive file.';
    try { message = (await response.json()).error || message; } catch {}
    const error = new Error(message); error.status = response.status; throw error;
  }
  const bytes = await response.arrayBuffer();
  let name = response.headers.get('X-File-Name') || 'Untitled';
  try { name = decodeURIComponent(name); } catch {}
  return { bytes, name };
}

/* ---------- workspace + official app bridge ---------- */
function destroyWorkspace() {
  if (state.workspace) {
    clearTimeout(state.workspace.saveTimer);
    state.workspace = null;
  }
  uiCleanupModal();
  document.body.classList.remove('workspace-mode');
}
function uiCleanupModal() {
  document.querySelectorAll('.modal-backdrop').forEach((n) => n.remove());
}
function setSaveState(ws, text, kind = '') {
  const node = document.getElementById('wsSaveState');
  if (!node) return;
  node.textContent = text;
  node.className = 'save-state' + (kind ? ' ' + kind : '');
  ws.lastState = { text, kind };
}
function setFileLabel(ws, text) {
  const node = document.getElementById('wsFile');
  if (node) node.textContent = text;
}
function postToApp(ws, message, transfer = []) {
  const target = ws.iframe?.contentWindow;
  if (!target) return;
  try { target.postMessage(message, location.origin, transfer); } catch {}
}

function renderWorkspace(appId) {
  destroyWorkspace();
  const app = appById(appId);
  if (!app) {
    document.body.classList.remove('workspace-mode');
    root.innerHTML = `${headerHtml('apps')}<main class="page"><div class="ws-missing"><h1 class="page-title">App not found</h1><p class="page-lead">That app isn't installed here. Head back to the apps list.</p><a class="btn btn-primary" href="/" data-route>Back to apps</a></div></main>`;
    bindCommon();
    return;
  }
  document.body.classList.add('workspace-mode');
  const hostMode = Boolean(state.me?.authenticated);
  const params = new URLSearchParams(location.search);
  const driveFileId = params.get('file');
  const src = `/apps/${encodeURIComponent(app.id)}/${hostMode ? `?host=parent&author=${encodeURIComponent(state.me.user?.name || '')}` : ''}`;
  const localBanner = hostMode ? '' : `<div class="local-banner"><span>Not signed in: files open and save on your computer. ${state.me?.google?.oauthReady ? '<a href="/api/auth/google/start">Sign in with Google</a> to save them to your Drive instead.' : 'Google Drive setup is needed on this server to save to Drive.'}</span></div>`;
  root.innerHTML = `<div class="workspace-page">
    <header class="workspace-bar">
      <a class="back-link" href="/" data-route>← Apps</a><span class="ws-divider"></span>
      <span class="ws-app">${iconHtml(app, 'file-icon')}<span>${esc(app.name)}</span></span>
      <span class="ws-file" id="wsFile">${hostMode ? (driveFileId ? 'Opening from Drive…' : 'New file') : 'On this computer'}</span>
      <span class="save-state" id="wsSaveState">${hostMode ? 'Ready' : 'Local mode'}</span>
      <div class="ws-actions">
        ${hostMode ? `<button class="btn btn-quiet btn-small" id="wsDriveBtn">Drive files</button><button class="btn btn-quiet btn-small" id="wsOpenLocal">Open from computer</button><button class="btn btn-quiet btn-small" id="wsSaveBtn">Save</button>` : (state.me?.google?.oauthReady ? `<a class="btn btn-small" href="/api/auth/google/start">Sign in to save to Drive</a>` : `<a class="btn btn-small" href="/#drive-setup" data-route>Drive setup</a>`)}
        <a class="btn btn-quiet btn-small" href="/apps/${encodeURIComponent(app.id)}/" target="_blank" rel="noopener" title="Open the app in its own tab">New tab ↗</a>
      </div>
    </header>
    ${localBanner}
    <iframe id="appFrame" class="app-frame" title="${esc(app.name)}" allow="fullscreen; clipboard-read; clipboard-write" allowfullscreen src="${src}"></iframe>
    <input type="file" id="wsLocalInput" hidden>
  </div>`;
  bindCommon();

  const ws = {
    app, iframe: document.getElementById('appFrame'), hostMode, ready: false, pendingOpen: null,
    currentFileId: null, currentFileName: null, dirty: false, saveTimer: null, autoSave: true, lastState: null,
  };
  state.workspace = ws;

  if (hostMode) {
    const driveBtn = document.getElementById('wsDriveBtn');
    const localBtn = document.getElementById('wsOpenLocal');
    const saveBtn = document.getElementById('wsSaveBtn');
    const localInput = document.getElementById('wsLocalInput');
    driveBtn?.addEventListener('click', () => openDrivePicker(ws));
    localBtn?.addEventListener('click', () => localInput?.click());
    localInput?.addEventListener('change', async () => {
      const file = localInput.files?.[0];
      localInput.value = '';
      if (!file) return;
      const bytes = await file.arrayBuffer();
      ws.currentFileId = null;
      ws.currentFileName = file.name;
      setFileLabel(ws, file.name);
      ws.pendingOpen = { name: file.name, bytes };
      flushPendingOpen(ws);
    });
    saveBtn?.addEventListener('click', () => triggerAppSave(ws));

    if (driveFileId) {
      fetchDriveBytes(driveFileId).then(({ bytes, name }) => {
        if (state.workspace !== ws) return;
        ws.currentFileId = driveFileId;
        ws.currentFileName = name;
        setFileLabel(ws, name);
        ws.pendingOpen = { name, bytes };
        setSaveState(ws, 'Opening…');
        flushPendingOpen(ws);
      }).catch((error) => {
        if (state.workspace !== ws) return;
        handleError(error);
        setSaveState(ws, 'Could not open file', 'error');
      });
    }
  } else if (state.me?.google?.oauthReady) {
    // Keep the Sign in button easy to find in the top bar.
  }
  if (window.__artcraftHandoff) {
    const handoff = window.__artcraftHandoff;
    window.__artcraftHandoff = null;
    ws.currentFileName = handoff.name;
    ws.currentFileId = null;
    setFileLabel(ws, handoff.name);
    ws.pendingOpen = { name: handoff.name, bytes: handoff.bytes };
    flushPendingOpen(ws);
  }
}

function flushPendingOpen(ws) {
  if (!ws.ready || !ws.pendingOpen) return;
  const { name, bytes } = ws.pendingOpen;
  ws.pendingOpen = null;
  if (!ws.hostMode) return;
  setFileLabel(ws, name);
  postToApp(ws, { type: `${ws.app.id}:open`, name, bytes }, [bytes]);
}

function toArrayBuffer(data) {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  return null;
}

async function saveFromApp(ws, message) {
  const bytes = toArrayBuffer(message.bytes);
  if (!bytes) { setSaveState(ws, 'Save failed', 'error'); return; }
  const name = String(message.name || ws.currentFileName || 'Untitled');
  const isExport = Boolean(message.export);
  const isSaveAs = Boolean(message.saveAs);
  const mode = isExport ? 'export' : isSaveAs ? 'saveAs' : 'save';
  const mime = mimeFor(name);
  setSaveState(ws, 'Saving to Google Drive…', 'saving');
  try {
    const file = await saveBytesToDrive({ name, bytes, mime, mode, driveId: mode === 'save' ? ws.currentFileId : null });
    if (mode !== 'export') {
      ws.currentFileId = file.id;
      ws.currentFileName = file.name || name;
      setFileLabel(ws, ws.currentFileName);
      if (location.pathname.startsWith('/workspace/') && !location.search.includes('file=')) {
        // keep URL clean; Drive id is tracked in memory for autosaves and the file is listed in Drive
      }
      state.drive.files = [file, ...state.drive.files.filter((f) => f.id !== file.id)];
    }
    ws.dirty = false;
    clearTimeout(ws.saveTimer);
    setSaveState(ws, `Saved to Drive · ${timeNow()}`, 'saved');
    if (message.id) postToApp(ws, { type: `${ws.app.id}:saved`, id: message.id });
    loadDriveFiles(true).catch(() => {});
  } catch (error) {
    if (error?.status === 401) { handleError(error); return; }
    setSaveState(ws, 'Not saved', 'error');
    toast(error?.message || 'Could not save to Google Drive.', 'error');
  }
}

async function triggerAppSave(ws) {
  if (!ws?.hostMode) return;
  const apiObj = ws.iframe?.contentWindow?.[ws.app.id];
  if (apiObj && typeof apiObj.execute === 'function') {
    for (const command of ['file.save', 'doc.save']) {
      try {
        await apiObj.execute(command, {});
        return true;
      } catch {}
    }
  }
  ws.autoSave = false;
  if (ws.dirty) setSaveState(ws, 'Unsaved changes');
  toast('Use File → Save or Ctrl/⌘+S inside the app — it saves to your Google Drive.');
  return false;
}

function scheduleAutoSave(ws) {
  clearTimeout(ws.saveTimer);
  if (!ws.autoSave || !ws.dirty || !ws.hostMode) return;
  ws.saveTimer = setTimeout(() => {
    if (state.workspace === ws && ws.dirty) triggerAppSave(ws);
  }, 2600);
}

function handleAppMessage(ws, message) {
  if (!message || typeof message !== 'object') return;
  const prefix = `${ws.app.id}:`;
  if (typeof message.type !== 'string' || !message.type.startsWith(prefix)) return;
  const kind = message.type.slice(prefix.length);
  if (kind === 'ready') {
    ws.ready = true;
    postToApp(ws, { type: `${ws.app.id}:host`, version: '1', handoff: true, export: true });
    flushPendingOpen(ws);
    if (ws.hostMode) setSaveState(ws, ws.currentFileId ? 'Ready' : 'New file · saves to Drive');
  } else if (kind === 'save') {
    saveFromApp(ws, message);
  } else if (kind === 'dirty') {
    ws.dirty = Boolean(message.dirty);
    if (ws.dirty) {
      if (ws.autoSave) { setSaveState(ws, 'Unsaved changes'); scheduleAutoSave(ws); }
      else setSaveState(ws, 'Unsaved changes');
    } else {
      clearTimeout(ws.saveTimer);
      if (ws.hostMode && ws.lastState?.kind !== 'saving') setSaveState(ws, ws.currentFileId ? `Saved to Drive · ${timeNow()}` : 'Ready', ws.currentFileId ? 'saved' : '');
    }
  } else if (kind === 'failed') {
    const text = message.error || 'The app could not open or save that file.';
    setSaveState(ws, 'App error', 'error');
    toast(text, 'error');
  } else if (kind === 'handoff') {
    handleHandoff(ws, message);
  }
}

function handleHandoff(ws, message) {
  const name = String(message.name || 'Untitled');
  const bytes = toArrayBuffer(message.bytes);
  const target = appForFileName(name);
  if (!bytes || !target) {
    toast(`This file belongs to ${target ? target.name : 'another app'}, which isn't available here.`, 'error');
    return;
  }
  postToApp(ws, { type: `${ws.app.id}:handoff-done`, name, app: target.id });
  window.__artcraftHandoff = { name, bytes };
  navigate(`/workspace/${target.id}`);
}

async function openDrivePicker(ws) {
  if (!ws.hostMode) return;
  if (ws.dirty) {
    const ok = await confirmDialog('Open another file?', 'Changes in the current file may not be saved yet. You can save it first with Ctrl/⌘+S.', 'Open anyway');
    if (!ok) return;
  }
  try { await loadDriveFiles(true); } catch (error) { handleError(error); return; }
  const files = state.drive.files;
  const body = files.length
    ? `<div class="picker-list">${files.map((file) => {
        const app = file.appId ? appById(file.appId) : null;
        return `<button class="picker-row" data-pick="${esc(file.id)}">${fileIconHtml(file)}<span style="min-width:0;flex:1"><span class="file-name">${esc(file.name)}</span><span class="meta" style="display:block">${esc(app?.name || file.ext || 'File')} · ${fmtBytes(file.size)} · ${fmtDate(file.modifiedTime)}</span></span><span class="muted tiny">Open</span></button>`;
      }).join('')}</div>`
    : `<div class="empty"><strong>No files in ArtCraft yet</strong>Save from an app first, or upload from the Google Drive page.</div>`;
  const modal = openModal({ title: 'Open from Google Drive', subtitle: 'Choose a file from the ArtCraft folder in your Drive.', body, wide: true, actions: `<a class="btn" href="/drive" data-route>Go to Drive</a><button class="btn" data-close-modal>Cancel</button>` });
  modal.element.querySelectorAll('[data-pick]').forEach((btn) => btn.addEventListener('click', async () => {
    const file = files.find((f) => f.id === btn.dataset.pick);
    if (!file) return;
    modal.close();
    try {
      setSaveState(ws, 'Opening from Drive…');
      const { bytes, name } = await fetchDriveBytes(file.id);
      ws.currentFileId = file.id;
      ws.currentFileName = name;
      setFileLabel(ws, name);
      ws.pendingOpen = { name, bytes };
      flushPendingOpen(ws);
    } catch (error) { handleError(error); }
  }));
  modal.element.querySelectorAll('a[data-route]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); modal.close(); navigate(a.getAttribute('href')); }));
}

/* ---------- router ---------- */
function navigate(path, { replace = false } = {}) {
  if (state.workspace?.hostMode && state.workspace.dirty) {
    if (!window.confirm('This file has unsaved changes. Leave anyway?')) return;
  }
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  render();
  const hashIndex = path.indexOf('#');
  if (hashIndex >= 0) {
    const id = path.slice(hashIndex + 1);
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }
}
function render() {
  const path = location.pathname;
  if (path.startsWith('/workspace/')) {
    const appId = decodeURIComponent(path.slice('/workspace/'.length).split('/')[0] || '');
    renderWorkspace(appId);
  } else if (path === '/drive') {
    renderDrive();
  } else {
    renderHome();
  }
}

function handleQueryMessages() {
  const params = new URLSearchParams(location.search);
  if (params.has('connected')) {
    toast('Google Drive connected. Files you save now go into your Drive.');
    history.replaceState({}, '', '/');
  }
  const code = params.get('google');
  if (code) {
    const messages = {
      not_configured: 'Google Drive is not configured on this server yet.',
      setup_required: 'Google Drive needs the redirect URI added in Google Cloud Console first.',
      state: 'That sign-in link expired. Please try again.',
      denied: 'Google sign-in was cancelled.',
      refresh_token: 'Google did not return a reusable token. Please sign in again.',
      error: 'Google sign-in could not complete. Please try again.',
    };
    toast(messages[code] || 'Google sign-in could not complete.', 'error');
    history.replaceState({}, '', '/');
  }
  if (params.has('expired')) { toast('Your Google session ended. Please sign in again.', 'error'); history.replaceState({}, '', '/'); }
}

function setupProbePoll() {
  clearInterval(state.probeTimer);
  const g = state.me?.google;
  if (!g?.configured || g.oauthReady || state.me.authenticated) return;
  state.probeTimer = setInterval(async () => {
    if (document.hidden) return;
    try {
      const status = await api('/api/google/status');
      if (status.oauthReady) {
        state.me.google = status;
        clearInterval(state.probeTimer);
        if (location.pathname === '/' && !state.workspace) renderHome();
      }
    } catch {}
  }, 12_000);
}

async function init() {
  try {
    const [me, apps] = await Promise.all([api('/api/me'), api('/api/apps')]);
    state.me = me;
    state.apps = apps.apps || [];
    state.appsUpdatedAt = apps.updatedAt || null;
    state.appsSource = apps.source || '';
  } catch (error) {
    root.innerHTML = `<div class="loading-screen"><div class="loading-mark">AC</div><p>Could not reach the ArtCraft server.</p><button class="btn" id="retryBoot">Try again</button></div>`;
    document.getElementById('retryBoot')?.addEventListener('click', () => location.reload());
    return;
  }
  handleQueryMessages();
  if (state.me.authenticated) {
    try { await loadDriveFiles(true); } catch (error) { if (error?.status === 401) { state.me.authenticated = false; state.me.user = null; state.me.csrfToken = null; } }
  }
  bindGlobalEvents();
  setupProbePoll();
  render();
}

let globalBound = false;
function bindGlobalEvents() {
  if (globalBound) return;
  globalBound = true;
  window.addEventListener('popstate', render);
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href]');
    if (!link) return;
    const href = link.getAttribute('href');
    if (!href || !href.startsWith('/') || href.startsWith('//') || href.startsWith('/api/') || href.startsWith('/apps/') || href.startsWith('/auth/')) return;
    if (link.target === '_blank' || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (link.hasAttribute('download')) return;
    if (event.defaultPrevented) return;
    event.preventDefault();
    navigate(href);
  });
  window.addEventListener('message', (event) => {
    if (event.origin !== location.origin) return;
    const ws = state.workspace;
    if (!ws || event.source !== ws.iframe?.contentWindow) return;
    handleAppMessage(ws, event.data);
  });
  window.addEventListener('beforeunload', (event) => {
    if (state.workspace?.hostMode && state.workspace.dirty) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

init();
