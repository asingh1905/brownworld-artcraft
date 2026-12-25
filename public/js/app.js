const root = document.getElementById('root');
const state = {
  me: null,
  apps: [],
  appsUpdatedAt: null,
  appsSource: '',
  appFilter: 'all',
  drive: { files: [], folder: null, loaded: false, loading: false, error: '' },
  workspace: null,
  probeTimer: null,
  toastTimer: null,
};

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const initials = (name) => String(name || 'A').trim().split(/\s+/).slice(0, 2).map((x) => x[0] || '').join('').toUpperCase() || 'A';

const TAGLINES = {
  pdfcraft: 'Read, edit, organise and sign PDFs, right in the browser.',
  wordcraft: 'Write documents, letters, reports and notes in a calm editor.',
  gridcraft: 'Spreadsheets with formulas, charts and real workbook files.',
  deckcraft: 'Build presentations and present them full screen.',
  photocraft: 'Edit photos, retouch and export finished images.',
  vectorcraft: 'Draw vector artwork and export clean vector files.',
  lightcraft: 'Non-destructive tonal and colour editing for photographs.',
  designcraft: 'Lay out pages, posters and editorial designs.',
  figcraft: 'Interface design and prototyping on a shared canvas.',
  effectcraft: 'Motion graphics and compositing for short pieces.',
  filmcraft: 'Cut video, colour and mix a soundtrack in one place.',
  soundcraft: 'A browser digital audio workstation for recording and mixing.',
  cadcraft: 'Draft 2D and 3D computer-aided designs.',
};
const CATEGORY_TONES = {
  PDF: '#b25030', Writing: '#2c5a4c', Spreadsheets: '#1e6c58', Presentations: '#a6512b', Photos: '#436881',
  Vector: '#7a4a8c', Retouching: '#5c7337', Layout: '#9a5a2c', 'Interface design': '#345f92', Motion: '#8a4e70',
  Video: '#3a607c', Audio: '#775f24', CAD: '#35635f', Creative: '#2c5a4c',
};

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
function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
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
function mimeFor(name) { return MIME_BY_EXT[extOf(name)] || 'application/octet-stream'; }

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
function appTone(app) { return CATEGORY_TONES[app?.category] || CATEGORY_TONES.Creative; }
function appTagline(app) { return TAGLINES[app?.id] || app?.description || `Open the official ${app?.name || 'ArtCraft'} web app.`; }
function appBridge(app) { return Boolean(app?.supportsDriveBridge); }
function iconHtml(app, cls = 'app-icon') {
  if (app?.iconUrl) return `<div class="${cls}"><img src="${esc(app.iconUrl)}" alt="" loading="lazy"></div>`;
  return `<div class="${cls}"><span>${esc((app?.name || 'A').trim()[0] || 'A')}</span></div>`;
}
function fileIconHtml(file) {
  const app = file.appId ? appById(file.appId) : null;
  if (app?.iconUrl || file.iconUrl) return `<div class="file-icon"><img src="${esc(app?.iconUrl || file.iconUrl)}" alt="" loading="lazy"></div>`;
  return `<div class="file-icon"><span>${esc((file.appName || file.appId || file.ext || 'file').slice(0, 2).toUpperCase())}</span></div>`;
}

function headerHtml(active) {
  const me = state.me;
  let right = '';
  if (me?.authenticated) {
    right = `<span class="account-chip"><span class="account-dot">${esc(initials(me.user.name))}</span><span class="email">${esc(me.user.email)}</span></span><button class="btn btn-quiet btn-small" id="logoutBtn">Sign out</button>`;
  } else if (me?.google?.oauthReady) {
    right = `<a class="btn btn-primary btn-small" href="/api/auth/google/start">Sign in with Google</a>`;
  } else {
    right = `<a class="btn btn-small" href="/#drive-setup">Connect Drive</a>`;
  }
  return `<header class="site-header"><div class="header-inner">
    <a class="brand" href="/" data-route><span class="brand-mark">A</span><strong>ArtCraft</strong><span>by BrownWorld</span></a>
    <nav class="site-nav" aria-label="Main">
      <a class="nav-link ${active === 'apps' ? 'active' : ''}" href="/" data-route>Apps</a>
      <a class="nav-link ${active === 'drive' ? 'active' : ''}" href="/drive" data-route>Google Drive</a>
      <a class="nav-link ${active === 'privacy' ? 'active' : ''}" href="/privacy" data-route>Privacy &amp; access</a>
    </nav>
    <div class="header-right">${right}</div>
  </div></header>`;
}

function setupNoticeHtml() {
  const g = state.me?.google;
  if (state.me?.authenticated) return '';
  if (!g?.configured) {
    return `<div class="notice" id="drive-setup"><strong>Google Drive isn't configured on this server yet.</strong>
      <p>Add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> for a Google OAuth web client. The official apps still open and work with files on your computer.</p>
      <p class="hint">Setup notes are in the repository README and docs/DEPLOYMENT.md.</p></div>`;
  }
  if (!g.oauthReady) {
    return `<div class="notice" id="drive-setup"><strong>Google Drive needs one Google Cloud step.</strong>
      <p>Add this exact Authorized redirect URI under <em>APIs &amp; Services → Credentials → your OAuth 2.0 Client ID → Authorized redirect URIs</em>:</p>
      <div class="copy-row"><code>${esc(g.redirectUri)}</code><button class="btn btn-small" data-copy="${esc(g.redirectUri)}">Copy URL</button></div>
      <p class="hint">This page checks automatically and turns on Google sign-in within ~12 seconds once saved.</p></div>`;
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
    <div>ArtCraft apps are open-source projects by <a href="https://github.com/storytold" target="_blank" rel="noopener">storytold</a>, served unmodified from their official web releases (MIT / Apache-2.0). Builds update from GitHub releases.${state.appsUpdatedAt ? ` Checked ${esc(fmtDate(state.appsUpdatedAt))}.` : ''}</div>
    <div><a href="/privacy" data-route>Privacy &amp; Google permissions</a> · <a href="https://github.com/asingh1905/brownworld-artcraft" target="_blank" rel="noopener">source &amp; setup guide</a></div>
  </footer>`;
}

function capabilityBadge(app) {
  return appBridge(app)
    ? `<span class="cap-badge drive">Google Drive save</span>`
    : `<span class="cap-badge local">Saves to device</span>`;
}

function appCardHtml(app) {
  const tone = appTone(app);
  const size = Number(app.sizeBytes || 0);
  const large = size > 80 * 1024 * 1024;
  return `<a class="app-card" style="--tone:${tone}" href="/workspace/${esc(app.id)}" data-route data-app-id="${esc(app.id)}">
    <div class="app-card-top">${iconHtml(app)}<div class="app-card-meta"><span class="category-chip">${esc(app.category || 'Creative')}</span><span class="app-version">${app.version ? 'v' + esc(app.version) : ''}</span></div></div>
    <h3>${esc(app.name)}</h3>
    <p class="app-desc">${esc(appTagline(app))}</p>
    <div class="app-badges">${capabilityBadge(app)}${large ? `<span class="cap-badge large">Large build${size ? ' · ' + fmtBytes(size) : ''}</span>` : ''}</div>
    <div class="app-card-footer"><span>Open ${esc(app.name)} →</span><span>${appBridge(app) ? 'Drive bridge ready' : 'Local files'}</span></div>
  </a>`;
}

function filteredApps() {
  if (state.appFilter === 'drive') return state.apps.filter((a) => appBridge(a));
  if (state.appFilter === 'device') return state.apps.filter((a) => !appBridge(a));
  return state.apps;
}

function appsGridHtml() {
  const apps = filteredApps();
  if (!apps.length) return `<div class="empty" style="grid-column:1/-1"><strong>No official apps installed yet</strong>The updater installs them from GitHub releases automatically. Run scripts/update_upstream_apps.sh or wait for the timer.</div>`;
  return apps.map(appCardHtml).join('');
}

function renderHome() {
  destroyWorkspace();
  document.body.classList.remove('workspace-mode');
  const me = state.me;
  const signedIn = Boolean(me?.authenticated);
  const driveCount = state.apps.filter((a) => appBridge(a)).length;
  const deviceCount = state.apps.length - driveCount;
  const logoRow = state.apps.slice(0, 10).map((a) => a.iconUrl ? `<img src="${esc(a.iconUrl)}" alt="${esc(a.name)}" title="${esc(a.name)}" loading="lazy">` : '').join('');
  const recent = state.drive.files.slice(0, 4);
  const driveBlock = signedIn
    ? `<div class="panel">
        <div class="section-head" style="margin:0 0 10px"><div><h3>Recent in Google Drive</h3><p class="panel-sub" style="margin:2px 0 0">Inside the <strong>ArtCraft</strong> folder in your own Drive.</p></div><a class="btn btn-small" href="/drive" data-route>All files</a></div>
        <div class="file-list">${driveRowsHtml(recent, true)}</div>
      </div>`
    : `<div class="panel">
        <h3>Files live in your Google Drive</h3>
        <p class="panel-sub">ArtCraft keeps no copy of your documents on this server.</p>
        <p>Sign in with Google and app saves go straight into a folder called <strong>ArtCraft</strong> in your own Drive. Signed out, each app works normally with files on your computer.</p>
      </div>`;
  root.innerHTML = `${headerHtml('apps')}
    <main class="page">
      <section class="hero">
        <div class="hero-copy">
          <p class="eyebrow">Official ArtCraft apps · in your browser</p>
          <h1>Your studio, <em>right here.</em></h1>
          <p class="lead">The real open-source Craft apps — documents, spreadsheets, slides, PDFs, photos, vector art, video, audio and CAD — served unmodified from their official web releases. Work in the app; signed-in saves go straight to your own Google Drive.</p>
          <div class="hero-actions">
            ${googleButtonHtml('Sign in with Google')}
            <a class="btn" href="#apps">Browse the apps</a>
            ${signedIn ? `<a class="btn btn-quiet" href="/drive" data-route>Open Google Drive</a>` : ''}
          </div>
          <div class="hero-logo-row"><span class="lbl">The suite ·</span>${logoRow}</div>
          ${setupNoticeHtml()}
        </div>
        <figure class="hero-visual">
          <div class="hero-frame"><img src="/assets/studio-preview.jpg" alt="Real screenshots of PdfCraft, WordCraft, GridCraft and DeckCraft running in ArtCraft" width="1100" height="704"></div>
          <figcaption><span>Real apps. Unmodified upstream builds.</span><span>${state.apps.length} official web apps</span></figcaption>
        </figure>
      </section>

      <section class="trust-row" aria-label="How ArtCraft works">
        <div class="trust-item"><span class="trust-num">${state.apps.length}</span><div><strong>Official apps, auto-updated</strong><span>Exact GitHub release builds; versions come from the live manifest, not hard-coded pages.</span></div></div>
        <div class="trust-item"><span class="trust-num">${driveCount}</span><div><strong>Save straight to your Drive</strong><span>Apps with the ArtCraft bridge open/save into the ArtCraft folder in your own Google Drive.</span></div></div>
        <div class="trust-item"><span class="trust-num">${deviceCount}</span><div><strong>Device-save apps, clearly marked</strong><span>Their upstream builds have no Drive bridge yet; save on your device and upload from Drive.</span></div></div>
      </section>

      <div class="section-head" id="apps">
        <div><h2>Apps</h2><p>${filteredApps().length} of ${state.apps.length} shown${state.appsUpdatedAt ? ' · manifest checked ' + esc(fmtShortDate(state.appsUpdatedAt)) : ''}</p></div>
        <div class="filter-row" role="group" aria-label="Filter apps">
          <button class="filter-btn ${state.appFilter === 'all' ? 'active' : ''}" data-filter="all">All</button>
          <button class="filter-btn ${state.appFilter === 'drive' ? 'active' : ''}" data-filter="drive">Saves to Drive (${driveCount})</button>
          <button class="filter-btn ${state.appFilter === 'device' ? 'active' : ''}" data-filter="device">Saves to device (${deviceCount})</button>
        </div>
      </div>
      <section class="app-grid" id="appGrid">${appsGridHtml()}</section>

      <section class="drive-preview" id="drive-setup">
        ${driveBlock}
        <div class="panel">
          <h3>Built to stay out of the way</h3>
          <p class="panel-sub">A quiet launcher for the whole Craft family.</p>
          <p>Each app runs locally in your browser as WebAssembly. This host opens the app, bridges open/save to your Google Drive where the app supports it, and stores nothing on the server.</p>
          <p>No local accounts, no personal cloud, no traffic analytics. Read exactly what Google permissions are used and why on the <a href="/privacy" data-route style="text-decoration:underline">Privacy &amp; access</a> page.</p>
          <div style="margin-top:14px" class="filter-row"><a class="btn" href="/privacy" data-route>Privacy &amp; permissions</a><a class="btn" href="https://github.com/asingh1905/brownworld-artcraft" target="_blank" rel="noopener">Source &amp; setup guide ↗</a></div>
        </div>
      </section>
      ${footerHtml()}
    </main>`;
  bindCommon();
  bindDriveActions(() => renderHome());
  document.querySelectorAll('[data-filter]').forEach((btn) => btn.addEventListener('click', () => {
    state.appFilter = btn.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('active', b === btn));
    const grid = document.getElementById('appGrid');
    if (grid) grid.innerHTML = appsGridHtml();
    const count = document.querySelector('#apps p');
    if (count) count.textContent = `${filteredApps().length} of ${state.apps.length} shown${state.appsUpdatedAt ? ' · manifest checked ' + fmtShortDate(state.appsUpdatedAt) : ''}`;
  }));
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
      <p class="page-lead">Files live in a folder called <strong>ArtCraft</strong> inside your own Google Drive. This server never stores your documents or asks for access to your whole Drive.</p>
      <div class="signin-panel"><h2>Connect your Google Drive</h2><p>Sign in with Google to see files in your ArtCraft folder and save from apps that support the Drive bridge.</p>${googleButtonHtml('Sign in with Google')}</div>
      ${setupNoticeHtml()}
      <div class="notice" style="background:var(--card);border-color:var(--line);max-width:780px;margin-top:18px"><strong>Which apps can save here?</strong><p>PdfCraft, WordCraft, GridCraft, DeckCraft, LightCraft, FigCraft, FilmCraft and CADCraft save through the ArtCraft bridge. PhotoCraft, VectorCraft, DesignCraft, EffectCraft and SoundCraft currently save to your device in their upstream builds — you can upload those files here once you're signed in.</p></div>`;
  } else {
    main = `<div style="display:flex;align-items:flex-end;justify-content:space-between;gap:18px;flex-wrap:wrap">
        <div><h1 class="page-title">Google Drive</h1><p class="page-lead" style="margin-bottom:10px">Files in your ArtCraft folder. They belong to your Google account — nothing is kept on this server.</p></div>
        ${state.drive.folder ? `<a class="gdrive-folder" href="${esc(state.drive.folder.url)}" target="_blank" rel="noopener">ArtCraft folder in Drive ↗</a>` : ''}
      </div>
      <div class="capability-strip"><span class="cap-badge drive">ArtCraft bridge apps save straight here</span><span class="cap-badge local">Device-save apps: upload with the button below</span></div>
      <div class="drive-toolbar">
        <input class="search-input" id="driveSearch" placeholder="Search files…" aria-label="Search Drive files">
        <span class="spacer"></span>
        <button class="btn btn-small" id="driveRefresh">Refresh</button>
        <button class="btn btn-primary btn-small" id="driveUploadBtn">Upload from this device</button>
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
      state.drive.loading = true; renderDrive();
      try { await loadDriveFiles(); } catch (e) { handleError(e); return; }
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
      renderDrive();
      loadDriveFiles().then(() => { if (location.pathname === '/drive') renderDrive(); }).catch(handleError);
    }
  }
}

function renderPrivacy() {
  destroyWorkspace();
  document.body.classList.remove('workspace-mode');
  const redirectUri = state.me?.google?.redirectUri || `${location.origin}/auth/google/callback`;
  root.innerHTML = `${headerHtml('privacy')}
    <main class="page"><article class="prose">
      <p class="eyebrow">Non-sensitive details, plainly explained</p>
      <h1>Privacy, Google access &amp; how this host works</h1>
      <p class="lead">ArtCraft is a host page for the official open-source ArtCraft web apps. It does not have user accounts, a document database, or a personal cloud. Your files live where you choose: in your own Google Drive (when signed in) or on your device.</p>

      <section>
        <h2>What Google permissions we request</h2>
        <table>
          <thead><tr><th>Scope</th><th>Why</th><th>Where the token lives</th></tr></thead>
          <tbody>
            <tr><td><code>openid</code> <code>email</code> <code>profile</code></td><td>To show your name and email in the header and confirm which Google account is connected.</td><td>Encrypted HttpOnly session cookie; email/name returned to the page from <code>/api/me</code>.</td></tr>
            <tr><td><code>https://www.googleapis.com/auth/drive.file</code></td><td>To list and save files ArtCraft creates or opens inside an <strong>ArtCraft</strong> folder, and to rename/delete those files at your request.</td><td>Refresh token encrypted with AES-256-GCM inside the HttpOnly session cookie; short-lived access tokens cached only in server memory.</td></tr>
          </tbody>
        </table>
        <p><code>drive.file</code> is a per-file Drive scope: this host can only see files it creates or opens. It <strong>cannot</strong> browse your whole Drive, read unrelated documents, change sharing permissions, or access Gmail/Photos/Calendar. You can revoke access at any time from <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener">Google Account → Third-party access</a>, and Sign out clears the session cookie here.</p>
      </section>

      <section>
        <h2>What this server stores — and what it doesn't</h2>
        <ul>
          <li><strong>No user file database.</strong> There is no SQLite/MySQL user database, and no document contents are written to server disk.</li>
          <li><strong>No local personal cloud.</strong> Saves are streamed directly from your browser through this host to Google's Drive API; this server holds at most one bounded chunk (8 MB) per active save in memory.</li>
          <li><strong>Stateless session.</strong> Your session is one encrypted, HttpOnly, Secure, SameSite=Lax cookie containing your Google profile basics, refresh token, an expiry, and a CSRF token. If you sign out it is cleared. Server logs contain request errors and upload status, not file contents or token values.</li>
          <li><strong>Server config only.</strong> The operator keeps <code>.env</code> (OAuth client secret and session encryption key) to run the service; these are never sent to browsers.</li>
        </ul>
      </section>

      <section>
        <h2>OAuth flow &amp; verification details</h2>
        <ul>
          <li>Redirect URI: <code>${esc(redirectUri)}</code>. It is registered on the Google OAuth web client and the host probes Google automatically to detect <code>redirect_uri_mismatch</code>.</li>
          <li>Sign-in uses an encrypted, single-use state cookie (10 minutes), <code>access_type=offline</code>, and <code>prompt=consent</code> so a refresh token can be kept for later auto-saves.</li>
          <li>All Drive calls are proxied by the Node server. Page JavaScript never receives the refresh token or access token.</li>
          <li>Every mutating request (save, rename, delete, sign out) requires the per-session <code>X-CSRF-Token</code> header; cookies are HttpOnly, Secure on HTTPS, and SameSite=Lax.</li>
        </ul>
      </section>

      <section>
        <h2>Drive bridge vs device-save apps</h2>
        <p>The upstream apps expose a shared bridge (<code>?host=parent</code>) that sends Open/Save messages to the host. Currently <strong>8 apps</strong> implement it: PdfCraft, WordCraft, GridCraft, DeckCraft, LightCraft, FigCraft, FilmCraft and CADCraft. When signed in, those apps open/save through your Google Drive; the host also asks them to save when edits are pending where their command API supports it.</p>
        <p><strong>PhotoCraft, VectorCraft, DesignCraft, EffectCraft and SoundCraft</strong> do not yet expose the bridge in their official releases. They run unmodified and save/download to your device. After saving, use <em>Upload saved file</em> in the workspace (signed in) or the Drive page's upload button to place the file in your Drive. The host detects bridge support from each release's <code>HOSTING.md</code>, so new upstream releases that add or remove the bridge are handled automatically.</p>
      </section>

      <section>
        <h2>Auto-updates and server safety</h2>
        <ul>
          <li><code>artcraft-upstream-updater.timer</code> checks official GitHub releases hourly, installs new web zips untouched, atomically flips symlinks, and rebuilds the manifest from disk. A failed download never hides an installed app or deletes a working version.</li>
          <li><code>artcraft-host-updater.timer</code> pulls this repo's <code>main</code> every 5 minutes, installs deps, restarts the host via <code>scripts/run_host.sh</code> (adapts to entrypoint changes in <code>package.json</code>), then checks <code>/api/health</code>; if the new version is unhealthy it rolls back to the previous commit automatically.</li>
          <li>The host runs as an isolated systemd service with bounded memory and <code>OOMScoreAdjust</code>, so a problem there cannot stop Nginx, Minecraft, or other services. Large saves stream in 8 MB chunks with a small concurrency queue; excess simultaneous saves get a clear 429 retry message instead of growing memory without bound.</li>
        </ul>
      </section>

      <section>
        <h2>Honest limits</h2>
        <p>This is a community/self-hosted service, not an audit-certified enterprise platform. Heavy editing (video, photo, CAD, motion graphics) happens inside your device's browser/GPU — the server only sends static WebAssembly files and proxies saves. Google's <code>drive.file</code> scope means your entire Drive is not browsable here. Interactive Google consent has to be clicked by you; we can verify everything up to Google's sign-in page, not your password. Full details, app verification notes and known headless-test limitations live in the <a href="https://github.com/asingh1905/brownworld-artcraft" target="_blank" rel="noopener">GitHub repository</a>.</p>
      </section>
    </article>${footerHtml()}</main>`;
  bindCommon();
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

function driveRowsHtml(files, compact = false) {
  if (!files.length) {
    return `<div class="empty"><strong>No files in ArtCraft yet</strong>Open a bridge app and save, or upload a file from your device. It will be stored in <em>your</em> Google Drive under “ArtCraft”.</div>`;
  }
  return files.map((file) => {
    const app = file.appId ? appById(file.appId) : null;
    const canOpen = app && appBridge(app);
    const open = canOpen ? `<a class="btn btn-small" href="/workspace/${esc(app.id)}?file=${esc(file.id)}" data-route>Open</a>` : '';
    if (compact) {
      return `<div class="file-row" style="display:flex;align-items:center;gap:10px;padding:10px 12px">
        <div class="file-main" style="flex:1;min-width:0">${fileIconHtml(file)}<span class="file-name">${esc(file.name)}</span></div>
        <div class="file-actions">${open || `<a class="btn btn-small" href="/api/drive/file/${esc(file.id)}?download=1">Save</a>`}</div>
      </div>`;
    }
    const appLabel = app ? `${esc(app.name)}${appBridge(app) ? '' : ' · device-save'}` : (file.ext ? esc(file.ext.toUpperCase()) : 'File');
    return `<div class="file-row">
      <div class="file-main">${fileIconHtml(file)}<span class="file-name" title="${esc(file.name)}">${esc(file.name)}</span></div>
      <span class="muted">${appLabel}</span>
      <span class="muted">${fmtBytes(file.size)}</span>
      <span class="muted">${fmtDate(file.modifiedTime)}</span>
      <div class="file-actions">
        ${open}
        <a class="btn btn-small" href="/api/drive/file/${esc(file.id)}?download=1" title="Download">Save</a>
        <a class="btn btn-small" href="${esc(file.webViewLink)}" target="_blank" rel="noopener" title="Open in Google Drive">Drive ↗</a>
        <button class="btn btn-small" data-rename="${esc(file.id)}">Rename</button>
        <button class="btn btn-small btn-danger" data-delete="${esc(file.id)}">Delete</button>
      </div>
    </div>`;
  }).join('');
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
  document.querySelectorAll('.modal-backdrop').forEach((n) => n.remove());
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
    const modal = openModal({ title, body: `<p style="color:var(--ink-2);margin:0">${esc(message)}</p>`, actions: `<button class="btn" data-cancel>Cancel</button><button class="btn btn-danger" data-ok>${esc(confirmLabel)}</button>` });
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

/* ---------- Google Drive bytes ---------- */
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

/* ---------- workspace ---------- */
function destroyWorkspace() {
  const ws = state.workspace;
  if (ws) {
    clearTimeout(ws.saveTimer);
    if (ws.loadTimer) clearInterval(ws.loadTimer);
    if (ws.fsHandler) document.removeEventListener('fullscreenchange', ws.fsHandler);
    state.workspace = null;
  }
  document.querySelectorAll('.modal-backdrop').forEach((n) => n.remove());
  document.body.classList.remove('workspace-mode');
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
function iframeSrcFor(ws) {
  const params = new URLSearchParams();
  if (ws.hostMode) {
    params.set('host', 'parent');
    if (state.me?.user?.name) params.set('author', state.me.user.name);
  }
  if (ws.compat) params.set('webgl', '1');
  const q = params.toString();
  return `/apps/${encodeURIComponent(ws.app.id)}/${q ? '?' + q : ''}`;
}
function collectedBytes(ws) {
  try {
    const prefix = `${location.origin}/apps/${ws.app.id}/`;
    let total = 0;
    for (const entry of ws.iframe.contentWindow.performance.getEntriesByType('resource')) {
      if (entry.name.startsWith(prefix)) total += Number(entry.transferSize || entry.decodedBodySize || 0);
    }
    return total;
  } catch { return 0; }
}
function appBooted(ws) {
  try {
    const doc = ws.iframe?.contentDocument;
    if (!doc || !doc.body) return false;
    const loader = doc.querySelector('[id$="_loading"]');
    if (loader) {
      const style = doc.defaultView.getComputedStyle(loader);
      if (style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) > 0 && loader.offsetParent !== null) return false;
    }
    const canvas = doc.querySelector('canvas');
    if (canvas) return true;
    if (!loader && doc.body.children.length > 0 && doc.readyState !== 'loading') return true;
    return false;
  } catch { return false; }
}
function startLoading(ws) {
  ws.loadFinished = false;
  ws.loadId = (ws.loadId || 0) + 1;
  ws.reloading = false;
  const overlay = document.getElementById('appLoading');
  if (!overlay) return;
  overlay.classList.remove('is-hidden');
  const help = document.getElementById('loaderHelp');
  if (help) help.hidden = true;
  ws.loadStarted = performance.now();
  if (ws.loadTimer) clearInterval(ws.loadTimer);
  ws.loadTimer = setInterval(() => updateLoading(ws), 220);
  updateLoading(ws);
}
function updateLoading(ws) {
  if (state.workspace !== ws || ws.loadFinished) return;
  if (!ws.hostMode && appBooted(ws)) { finishLoading(ws, 'Ready'); return; }
  const seconds = (performance.now() - ws.loadStarted) / 1000;
  const size = Number(ws.app.sizeBytes || 0);
  const loaded = collectedBytes(ws);
  let pct;
  if (size > 0 && loaded > 0) pct = Math.min(92, Math.max(5, (loaded / size) * 100));
  else pct = Math.min(82, 6 + seconds * 3.2);
  const fill = document.getElementById('loaderFill');
  if (fill) fill.style.width = `${pct.toFixed(1)}%`;
  const elapsed = document.getElementById('loaderElapsed');
  if (elapsed) elapsed.textContent = fmtDuration(seconds);
  const bytesEl = document.getElementById('loaderBytes');
  if (bytesEl) bytesEl.textContent = size > 0 && loaded > 0 ? `${fmtBytes(loaded)} of ~${fmtBytes(size)} loaded` : (size > 0 ? `Approx. ${fmtBytes(size)} build` : 'Browser-local WebAssembly');
  const status = document.getElementById('loaderStatus');
  if (status) {
    if (seconds < 2.5) status.textContent = `Downloading ${ws.app.name}…`;
    else if (seconds < 8) status.textContent = 'Starting the app engine…';
    else if (seconds < 22) status.textContent = 'Still starting — large builds can take a moment on first load.';
    else status.textContent = 'Taking longer than usual. You can keep waiting, reload, or open it in a new tab.';
  }
  if (seconds > 8 || size > 100 * 1024 * 1024 && seconds > 4) {
    const help = document.getElementById('loaderHelp');
    if (help) help.hidden = false;
    const hint = document.getElementById('loaderHint');
    if (hint) hint.textContent = size > 80 * 1024 * 1024 ? 'This is one of the larger upstream builds. The first visit downloads the WebAssembly assets; the browser caches them for next time.' : 'First visits download the WebAssembly assets; later visits load from browser cache.';
  }
}
function finishLoading(ws, text = 'Ready') {
  if (!ws || ws.loadFinished) return;
  ws.loadFinished = true;
  const loadId = ws.loadId;
  if (ws.loadTimer) { clearInterval(ws.loadTimer); ws.loadTimer = null; }
  const fill = document.getElementById('loaderFill');
  if (fill) fill.style.width = '100%';
  const status = document.getElementById('loaderStatus');
  if (status) status.textContent = text;
  const overlay = document.getElementById('appLoading');
  const help = document.getElementById('loaderHelp');
  if (help) help.hidden = true;
  if (overlay) setTimeout(() => { if (state.workspace === ws && ws.loadId === loadId && ws.loadFinished) overlay.classList.add('is-hidden'); }, 260);
}
function reloadFrame(ws) {
  ws.ready = false;
  ws.reloading = true;
  startLoading(ws);
  if (ws.iframe) {
    ws.iframe.src = 'about:blank';
    setTimeout(() => {
      if (state.workspace !== ws) return;
      ws.reloading = false;
      ws.iframe.src = iframeSrcFor(ws);
    }, 90);
  }
}

function renderWorkspace(appId) {
  destroyWorkspace();
  const app = appById(appId);
  if (!app) {
    document.body.classList.remove('workspace-mode');
    root.innerHTML = `${headerHtml('apps')}<main class="page"><div class="ws-missing"><h1 class="page-title">App not found</h1><p class="page-lead">That app isn't installed here. Head back to the app list.</p><a class="btn btn-primary" href="/" data-route>Back to apps</a></div></main>`;
    bindCommon();
    return;
  }
  document.body.classList.add('workspace-mode');
  const bridge = appBridge(app);
  const hostMode = Boolean(state.me?.authenticated && bridge);
  const params = new URLSearchParams(location.search);
  const driveFileId = hostMode ? params.get('file') : null;
  const compat = params.get('webgl') === '1';
  const signedIn = Boolean(state.me?.authenticated);
  const localBanner = hostMode ? '' : bridge
    ? `<div class="local-banner"><span>Not signed in: files open and save on your computer. ${state.me?.google?.oauthReady ? '<a href="/api/auth/google/start">Sign in with Google</a> to save them to your Drive instead.' : 'Google Drive setup is needed on this server to save to Drive.'}</span></div>`
    : `<div class="local-banner"><span>${signedIn ? 'This upstream build saves files to your device — it has no Google Drive bridge. Save inside the app, then use “Upload saved file” to add it to your Drive.' : 'This upstream build saves files to your device. Sign in with Google to add the upload-to-Drive helper.'}</span></div>`;
  const signedOutActions = bridge
    ? (state.me?.google?.oauthReady ? `<a class="btn btn-primary btn-small ws-btn" href="/api/auth/google/start">Sign in to save to Drive</a>` : `<a class="btn btn-small ws-btn" href="/#drive-setup" data-route>Drive setup</a>`)
    : (signedIn ? `<button class="btn btn-small ws-btn" id="wsUploadDriveBtn">Upload saved file</button>` : (state.me?.google?.oauthReady ? `<a class="btn btn-primary btn-small ws-btn" href="/api/auth/google/start">Sign in for upload helper</a>` : `<a class="btn btn-small ws-btn" href="/#drive-setup" data-route>Drive setup</a>`));
  root.innerHTML = `<div class="workspace-page" id="workspacePage">
    <header class="workspace-bar">
      <a class="back-link" href="/" data-route>← Apps</a><span class="ws-divider"></span>
      <span class="ws-app">${iconHtml(app, 'file-icon')}<span>${esc(app.name)}</span></span>
      <span class="ws-file" id="wsFile">${hostMode ? (driveFileId ? 'Opening from Drive…' : 'New file') : (bridge ? 'On this computer' : 'Saves to this device')}</span>
      <span class="save-state" id="wsSaveState">${hostMode ? 'Preparing…' : (bridge ? 'Local file mode' : 'Device save')}</span>
      <div class="ws-actions">
        ${hostMode ? `<button class="btn btn-quiet btn-small ws-btn" id="wsDriveBtn">Drive files</button><button class="btn btn-quiet btn-small ws-btn" id="wsOpenLocal">Open from computer</button><button class="btn btn-quiet btn-small ws-btn" id="wsSaveBtn">Save</button>` : signedOutActions}
        <button class="btn btn-quiet btn-small ws-btn" id="wsFullscreen" title="Full screen">Full screen</button>
        <button class="btn btn-quiet btn-small ws-btn" id="wsHideBar" title="Hide toolbar">Hide bar</button>
        <a class="btn btn-quiet btn-small ws-btn" href="/apps/${encodeURIComponent(app.id)}/" target="_blank" rel="noopener">New tab ↗</a>
      </div>
    </header>
    ${localBanner}
    <div class="app-frame-wrap">
      <iframe id="appFrame" class="app-frame" title="${esc(app.name)}" allow="fullscreen; clipboard-read; clipboard-write" allowfullscreen></iframe>
      <div class="app-loading" id="appLoading" role="status" aria-live="polite">
        <div class="loader-card">
          ${iconHtml(app, 'app-icon')}
          <div class="loader-eyebrow">Official ArtCraft web build${app.version ? ' · v' + esc(app.version) : ''}</div>
          <h2>${esc(app.name)}</h2>
          <p class="loader-status" id="loaderStatus">Starting ${esc(app.name)}…</p>
          <div class="load-track"><div class="load-fill" id="loaderFill"></div></div>
          <div class="loader-meta"><span id="loaderElapsed">0s</span><span id="loaderBytes">Preparing…</span></div>
          <p class="loader-hint" id="loaderHint">First loads download the WebAssembly app once; the browser caches it after that.</p>
          <div class="loader-help" id="loaderHelp" hidden>
            <button class="btn btn-small" id="loaderReload">Reload</button>
            <button class="btn btn-small" id="loaderCompat">Try WebGL mode</button>
            <button class="btn btn-small" id="loaderDismiss">Hide loader</button>
            <a class="btn btn-small" href="/apps/${encodeURIComponent(app.id)}/" target="_blank" rel="noopener">Open in new tab ↗</a>
          </div>
        </div>
      </div>
    </div>
    <div class="show-bar" id="showBar" hidden><button class="btn btn-small" id="showBarBtn">Show toolbar</button></div>
    <input type="file" id="wsLocalInput" hidden>
    <input type="file" id="wsUploadDriveInput" hidden>
  </div>`;
  bindCommon();

  const ws = {
    app, iframe: document.getElementById('appFrame'), pageEl: document.getElementById('workspacePage'), hostMode, bridge,
    ready: false, pendingOpen: null, currentFileId: null, currentFileName: null, dirty: false, saveTimer: null,
    autoSave: true, lastState: null, compat, loadStarted: 0, loadTimer: null, loadFinished: false, fsHandler: null,
    barHiddenByUser: false,
  };
  state.workspace = ws;

  // Fullscreen + focus mode (hide/show toolbar)
  const fullBtn = document.getElementById('wsFullscreen');
  const hideBtn = document.getElementById('wsHideBar');
  const showBar = document.getElementById('showBar');
  const showBarBtn = document.getElementById('showBarBtn');
  const applyFocus = (on) => {
    ws.pageEl.classList.toggle('focus-mode', on);
    showBar.hidden = !on;
    if (on) showBarBtn.focus({ preventScroll: true });
  };
  hideBtn?.addEventListener('click', () => { ws.barHiddenByUser = true; applyFocus(true); });
  showBarBtn?.addEventListener('click', async () => {
    ws.barHiddenByUser = false;
    applyFocus(false);
    if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch {} }
    hideBtn?.focus({ preventScroll: true });
  });
  fullBtn?.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) { await document.exitFullscreen(); return; }
      if (ws.pageEl.requestFullscreen) { await ws.pageEl.requestFullscreen(); applyFocus(true); }
      else applyFocus(true);
    } catch { applyFocus(true); }
  });
  ws.fsHandler = () => {
    if (document.fullscreenElement) {
      applyFocus(true);
      if (fullBtn) fullBtn.textContent = 'Exit full screen';
    } else {
      if (fullBtn) fullBtn.textContent = 'Full screen';
      if (!ws.barHiddenByUser) applyFocus(false);
    }
  };
  document.addEventListener('fullscreenchange', ws.fsHandler);

  // Loading overlay + frame load handling
  ws.onFrameLoad = () => {
    if (ws.reloading || ws.iframe.getAttribute('src') === 'about:blank') return;
    if (ws.hostMode && !ws.ready) {
      const status = document.getElementById('loaderStatus');
      if (status) status.textContent = 'Connecting to the app…';
    }
    if (!ws.hostMode) updateLoading(ws);
  };
  ws.iframe.addEventListener('load', ws.onFrameLoad);
  document.getElementById('loaderReload')?.addEventListener('click', () => reloadFrame(ws));
  document.getElementById('loaderCompat')?.addEventListener('click', () => {
    ws.compat = true;
    toast('Reloading with WebGL compatibility mode…');
    reloadFrame(ws);
  });
  document.getElementById('loaderDismiss')?.addEventListener('click', () => finishLoading(ws, 'Continuing…'));
  ws.iframe.src = iframeSrcFor(ws);
  startLoading(ws);

  // Workspace actions
  const localInput = document.getElementById('wsLocalInput');
  document.getElementById('wsOpenLocal')?.addEventListener('click', () => localInput?.click());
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
    if (!ws.ready) setSaveState(ws, 'Opening…');
  });
  document.getElementById('wsSaveBtn')?.addEventListener('click', () => triggerAppSave(ws));
  document.getElementById('wsDriveBtn')?.addEventListener('click', () => openDrivePicker(ws));
  const uploadDriveBtn = document.getElementById('wsUploadDriveBtn');
  const uploadDriveInput = document.getElementById('wsUploadDriveInput');
  uploadDriveBtn?.addEventListener('click', () => uploadDriveInput?.click());
  uploadDriveInput?.addEventListener('change', async () => {
    const file = uploadDriveInput.files?.[0];
    uploadDriveInput.value = '';
    if (!file) return;
    try {
      toast(`Uploading ${file.name} to your Google Drive…`);
      const uploaded = await saveBytesToDrive({ name: file.name, bytes: await file.arrayBuffer(), mime: file.type || mimeFor(file.name), mode: 'saveAs' });
      state.drive.files = [uploaded, ...state.drive.files.filter((f) => f.id !== uploaded.id)];
      toast(`Saved “${uploaded.name}” to your Google Drive.`);
    } catch (error) { handleError(error); }
  });

  if (hostMode && driveFileId) {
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
      finishLoading(ws, 'Could not open file');
    });
  }
  if (window.__artcraftHandoff && bridge) {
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
  if (!ws.ready || !ws.pendingOpen || !ws.hostMode) return;
  const { name, bytes } = ws.pendingOpen;
  ws.pendingOpen = null;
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
  if (!ws?.hostMode) return false;
  const apiObj = ws.iframe?.contentWindow?.[ws.app.id];
  if (apiObj && typeof apiObj.execute === 'function') {
    for (const command of ['file.save', 'doc.save']) {
      try { await apiObj.execute(command, {}); return true; } catch {}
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
  ws.saveTimer = setTimeout(() => { if (state.workspace === ws && ws.dirty) triggerAppSave(ws); }, 2600);
}

function handleAppMessage(ws, message) {
  if (!ws || !ws.hostMode || !message || typeof message !== 'object') return;
  const prefix = `${ws.app.id}:`;
  if (typeof message.type !== 'string' || !message.type.startsWith(prefix)) return;
  const kind = message.type.slice(prefix.length);
  if (kind === 'ready') {
    ws.ready = true;
    postToApp(ws, { type: `${ws.app.id}:host`, version: '1', handoff: true, export: true });
    finishLoading(ws, 'Ready');
    flushPendingOpen(ws);
    if (ws.currentFileId) setSaveState(ws, 'Ready', ''); else setSaveState(ws, 'New file · saves to Drive');
  } else if (kind === 'save') {
    saveFromApp(ws, message);
  } else if (kind === 'dirty') {
    ws.dirty = Boolean(message.dirty);
    if (ws.dirty) {
      setSaveState(ws, 'Unsaved changes');
      if (ws.autoSave) scheduleAutoSave(ws);
    } else {
      clearTimeout(ws.saveTimer);
      if (ws.lastState?.kind !== 'saving') setSaveState(ws, ws.currentFileId ? `Saved to Drive · ${timeNow()}` : 'Ready', ws.currentFileId ? 'saved' : '');
    }
  } else if (kind === 'failed') {
    const text = message.error || 'The app could not open or save that file.';
    finishLoading(ws, 'App reported an error');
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
  if (!bytes || !target) { toast(`This file belongs to ${target ? target.name : 'another app'}, which isn't available here.`, 'error'); return; }
  postToApp(ws, { type: `${ws.app.id}:handoff-done`, name, app: target.id });
  window.__artcraftHandoff = { name, bytes };
  navigate(`/workspace/${target.id}`);
}

async function openDrivePicker(ws) {
  if (!ws?.hostMode) return;
  if (ws.dirty) {
    const ok = await confirmDialog('Open another file?', 'Changes in the current file may not be saved yet. Save it first with Ctrl/⌘+S if needed.', 'Open anyway');
    if (!ok) return;
  }
  try { await loadDriveFiles(true); } catch (error) { handleError(error); return; }
  const files = state.drive.files;
  const body = files.length
    ? `<div class="picker-list">${files.map((file) => {
        const app = file.appId ? appById(file.appId) : null;
        const openable = app && appBridge(app);
        return `<button class="picker-row" data-pick="${esc(file.id)}" ${openable ? '' : 'disabled'}>${fileIconHtml(file)}<span style="min-width:0;flex:1"><span class="file-name">${esc(file.name)}</span><span class="meta" style="display:block">${esc(app?.name || file.ext || 'File')} · ${fmtBytes(file.size)} · ${fmtDate(file.modifiedTime)}${openable ? '' : ' · device-save app'}</span></span><span class="muted tiny">${openable || !app ? 'Open' : 'Not supported'}</span></button>`;
      }).join('')}</div>`
    : `<div class="empty"><strong>No files in ArtCraft yet</strong>Save from an app first, or upload from the Google Drive page.</div>`;
  const modal = openModal({ title: 'Open from Google Drive', subtitle: 'Choose a file from the ArtCraft folder in your Drive.', body, wide: true, actions: `<button class="btn" data-close-modal>Cancel</button>` });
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
    renderWorkspace(decodeURIComponent(path.slice('/workspace/'.length).split('/')[0] || ''));
  } else if (path === '/drive') renderDrive();
  else if (path === '/privacy') renderPrivacy();
  else renderHome();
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
        if (!state.workspace) { if (location.pathname === '/drive') renderDrive(); else if (location.pathname === '/') renderHome(); }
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
    root.innerHTML = `<div class="loading-screen"><div class="loading-mark">A</div><p>Could not reach the ArtCraft server.</p><button class="btn" id="retryBoot">Try again</button></div>`;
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
    if (href === '#apps') {
      event.preventDefault();
      document.getElementById('apps')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (!href || !href.startsWith('/') || href.startsWith('//') || href.startsWith('/api/') || href.startsWith('/apps/') || href.startsWith('/auth/')) return;
    if (link.target === '_blank' || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (link.hasAttribute('download') || event.defaultPrevented) return;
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
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.workspace?.pageEl?.classList.contains('focus-mode') && !document.fullscreenElement) {
      state.workspace.barHiddenByUser = false;
      state.workspace.pageEl.classList.remove('focus-mode');
      const showBar = document.getElementById('showBar'); if (showBar) showBar.hidden = true;
    }
  });
}

init();
