const root = document.getElementById('root');
const state = {
  me: null,
  apps: [],
  appsUpdatedAt: null,
  appsSource: '',
  appFilter: 'all',
  drive: { files: [], folder: null, loaded: false, loading: false, loadingMore: false, error: '', nextPageToken: null, truncated: false },
  workspace: null,
  probeTimer: null,
  probeAttempts: 0,
  toastTimer: null,
};

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const initials = (name) => String(name || 'A').trim().split(/\s+/).slice(0, 2).map((x) => x[0] || '').join('').toUpperCase() || 'A';
const safeReturnTo = (raw) => {
  const s = String(raw || '/').trim();
  if (!s.startsWith('/') || s.startsWith('//') || s.includes('\\')) return '/';
  if (s === '/login' || s.startsWith('/login?') || s === '/signin' || s.startsWith('/signin?')) return '/';
  return s;
};
const currentReturnTo = () => safeReturnTo(`${location.pathname}${location.search}`);
const googleStartUrl = (returnTo = currentReturnTo()) => {
  const target = safeReturnTo(returnTo);
  return target === '/' ? '/api/auth/google/start' : `/api/auth/google/start?returnTo=${encodeURIComponent(target)}`;
};
const loginPageUrl = (returnTo = currentReturnTo()) => {
  const target = safeReturnTo(returnTo);
  return target === '/' ? '/login' : `/login?returnTo=${encodeURIComponent(target)}`;
};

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

const OAUTH_MESSAGES = {
  not_configured: 'Google Drive is not configured on this server yet.',
  setup_required: 'Google Drive needs the Authorized redirect URI added in Google Cloud Console.',
  state: 'That sign-in session expired or did not match. Please try signing in again.',
  denied: 'Google sign-in was cancelled before finishing.',
  scope_missing: 'Please keep the Google Drive permission checked so ArtCraft can save your files.',
  refresh_token: 'Google did not return a reusable Drive token. Try again and approve the consent prompt.',
  error: 'Google sign-in could not complete. Please try again.',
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
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.textContent = message;
  document.body.appendChild(el);
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.remove(), 4800);
}

const MIME_BY_EXT = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  docm: 'application/vnd.ms-word.document.macroEnabled.12',
  odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  tsv: 'text/tab-separated-values',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pptm: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
  potx: 'application/vnd.openxmlformats-officedocument.presentationml.template',
  ppsx: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  odp: 'application/vnd.oasis.opendocument.presentation',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp',
  svg: 'image/svg+xml', svgz: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff', avif: 'image/avif', heic: 'image/heic',
  psd: 'image/vnd.adobe.photoshop', ai: 'application/postscript', eps: 'application/postscript',
  txt: 'text/plain', md: 'text/markdown', markdown: 'text/markdown', csv: 'text/csv',
  html: 'text/html', htm: 'text/html', json: 'application/json', zip: 'application/zip',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm', avi: 'video/x-msvideo',
  wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff', mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg', m4a: 'audio/mp4', opus: 'audio/opus',
  dwg: 'application/acad', dxf: 'image/vnd.dxf', stl: 'model/stl', step: 'model/step', stp: 'model/step', iges: 'model/iges', igs: 'model/iges',
  fig: 'application/figma',
};
function extOf(name) {
  const base = String(name || '').split('/').pop();
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '';
}
function mimeFor(name) { return MIME_BY_EXT[extOf(name)] || 'application/octet-stream'; }

function withTimeout(ms, externalSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Request timed out.')), ms);
  let onAbort = null;
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort(externalSignal.reason);
    else {
      onAbort = () => controller.abort(externalSignal.reason);
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      if (externalSignal && onAbort) externalSignal.removeEventListener('abort', onAbort);
    },
  };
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
  const timeout = withTimeout(options.timeoutMs || 15_000, options.signal);
  let response;
  try {
    response = await fetch(path, { method, headers, body, credentials: 'same-origin', signal: timeout.signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error('The request timed out. Please try again.');
    throw err;
  } finally {
    timeout.done();
  }
  const type = response.headers.get('content-type') || '';
  let data = null;
  if (type.includes('application/json')) { try { data = await response.json(); } catch {} }
  if (!response.ok) {
    const error = new Error(data?.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.code = data?.code || '';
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
function formatNameList(names) {
  if (!names.length) return 'none yet';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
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
    right = `<span class="account-chip" title="${esc(me.user.email)}"><span class="account-dot">${esc(initials(me.user.name))}</span><span class="email">${esc(me.user.email)}</span></span><button class="btn btn-small" id="logoutBtn">Sign out</button>`;
  } else if (me?.google?.configured) {
    right = `<a class="btn btn-primary btn-small" href="${esc(loginPageUrl())}" data-route>Sign in</a>`;
  } else {
    right = `<a class="btn btn-small" href="/login" data-route>Connect Drive</a>`;
  }
  return `<header class="site-header"><div class="header-inner">
    <a class="brand" href="/" data-route><img class="brand-logo" src="/assets/brand-logo-192.png" alt="BrownWorld ArtCraft" width="36" height="36"><strong>BrownWorld ArtCraft</strong></a>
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
  if (g.probeChecked && !g.oauthReady && g.reason === 'redirect_uri_mismatch') {
    return `<div class="notice" id="drive-setup"><strong>Google Cloud redirect URI check reported a mismatch.</strong>
      <p>Confirm this exact Authorized redirect URI is saved under <em>APIs &amp; Services → Credentials → your OAuth 2.0 Client ID → Authorized redirect URIs</em>:</p>
      <div class="copy-row"><code>${esc(g.redirectUri)}</code><button class="btn btn-small" data-copy="${esc(g.redirectUri)}">Copy URL</button></div>
      <p class="hint">You can still try signing in above; Google Cloud changes can take a moment to propagate.</p></div>`;
  }
  return '';
}

function googleButtonHtml(label = 'Sign in with Google', { returnTo = currentReturnTo(), fullWidth = false } = {}) {
  if (state.me?.authenticated) return `<span class="status-note">Signed in as ${esc(state.me.user.email)}</span>`;
  if (state.me?.google?.configured) {
    return `<a class="btn btn-primary${fullWidth ? ' btn-google' : ''}" href="${esc(googleStartUrl(returnTo))}">${esc(label)}</a>`;
  }
  return `<a class="btn${fullWidth ? ' btn-google' : ''}" href="/login" data-route>Connect Google Drive</a>`;
}

function footerHtml() {
  return `<footer class="site-footer">
    <div>BrownWorld ArtCraft serves open-source apps by <a href="https://github.com/storytold" target="_blank" rel="noopener">storytold</a>, served unmodified from their official web releases (MIT / Apache-2.0). Builds update from GitHub releases.${state.appsUpdatedAt ? ` Last updated ${esc(fmtDate(state.appsUpdatedAt))}.` : ''}</div>
    <div><a href="/privacy" data-route>Privacy &amp; Google permissions</a> · <a href="/login" data-route>Sign in</a> · <a href="https://github.com/asingh1905/brownworld-artcraft" target="_blank" rel="noopener">source &amp; setup guide</a></div>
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
  return `<a class="app-card" style="--tone:${tone}" href="/workspace/${encodeURIComponent(app.id)}" data-route data-app-id="${esc(app.id)}">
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
        <div class="file-list">${state.drive.loading && !state.drive.loaded ? `<div class="empty"><span class="spinner"></span> Loading your Drive…</div>` : state.drive.error ? `<div class="empty"><strong>Could not load Drive</strong>${esc(state.drive.error)}</div>` : driveRowsHtml(recent, true)}</div>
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
          <p class="eyebrow">BrownWorld ArtCraft · creative web studio</p>
          <h1>Your studio, <em>right here.</em></h1>
          <p class="lead">The real open-source Craft apps — documents, spreadsheets, slides, PDFs, photos, vector art, video, audio and CAD — served unmodified from their official web releases. Work in the app; signed-in saves go straight to your own Google Drive.</p>
          <div class="hero-actions">
            ${googleButtonHtml('Sign in with Google', { returnTo: '/' })}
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

      <section class="trust-row" aria-label="How BrownWorld ArtCraft works">
        <div class="trust-item"><span class="trust-num">${state.apps.length}</span><div><strong>Official apps, auto-updated</strong><span>Exact GitHub release builds; versions come from the live manifest, not hard-coded pages.</span></div></div>
        <div class="trust-item"><span class="trust-num">${driveCount}</span><div><strong>Drive or computer saves</strong><span>Save/export to your Google Drive, download to your PC, or choose both on every save.</span></div></div>
        <div class="trust-item"><span class="trust-num">${deviceCount}</span><div><strong>Device-save apps, clearly marked</strong><span>Save to your device inside the app, then upload to Drive anytime from the toolbar.</span></div></div>
      </section>

      <div class="section-head" id="apps">
        <div><h2>Apps</h2><p>${filteredApps().length} of ${state.apps.length} shown${state.appsUpdatedAt ? ' · checked ' + esc(fmtShortDate(state.appsUpdatedAt)) : ''}</p></div>
        <div class="filter-row" role="group" aria-label="Filter apps">
          <button class="filter-btn ${state.appFilter === 'all' ? 'active' : ''}" data-filter="all">All</button>
          <button class="filter-btn ${state.appFilter === 'drive' ? 'active' : ''}" data-filter="drive">Saves to Drive (${driveCount})</button>
          <button class="filter-btn ${state.appFilter === 'device' ? 'active' : ''}" data-filter="device">Saves to device (${deviceCount})</button>
        </div>
      </div>
      <section class="app-grid" id="appGrid">${appsGridHtml()}</section>

      <section class="drive-preview" id="drive-info">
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
    if (count) count.textContent = `${filteredApps().length} of ${state.apps.length} shown${state.appsUpdatedAt ? ' · checked ' + fmtShortDate(state.appsUpdatedAt) : ''}`;
  }));
  if (signedIn && !state.drive.loaded && !state.drive.loading) {
    loadDriveFiles(false).then(() => {
      if (!state.workspace && location.pathname === '/') renderHome();
    }).catch((error) => {
      handleError(error);
      if (!state.workspace && location.pathname === '/') renderHome();
    });
  }
}

function renderLogin() {
  destroyWorkspace();
  document.body.classList.remove('workspace-mode');
  const params = new URLSearchParams(location.search);
  const returnTo = safeReturnTo(params.get('returnTo'));
  const googleErr = params.get('google');
  const expired = params.has('expired');
  const me = state.me;
  let alertHtml = '';
  if (googleErr) {
    alertHtml = `<div class="alert-box" role="alert">${esc(OAUTH_MESSAGES[googleErr] || OAUTH_MESSAGES.error)}</div>`;
  } else if (expired) {
    alertHtml = `<div class="alert-box" role="alert">Your Google session ended. Please sign in again to reconnect your Drive.</div>`;
  }

  let body = '';
  if (me?.authenticated) {
    body = `<div class="alert-box ok">Signed in as <strong>${esc(me.user.email)}</strong>.</div>
      <div class="hero-actions">
        <a class="btn btn-primary" href="${esc(returnTo)}" data-route>Continue</a>
        <a class="btn" href="/drive" data-route>Open Google Drive</a>
      </div>`;
  } else if (!me?.google?.configured) {
    body = `${alertHtml}<p>Google OAuth isn't configured on this server yet. The official ArtCraft apps still run and save files locally to your device.</p>${setupNoticeHtml()}<div class="hero-actions" style="margin-top:16px"><a class="btn btn-primary" href="/" data-route>Browse apps</a></div>`;
  } else {
    body = `${alertHtml}
      ${googleButtonHtml('Continue with Google', { returnTo, fullWidth: true })}
      ${setupNoticeHtml()}
      <ul class="login-list">
        <li>Uses Google's per-file <code>drive.file</code> scope — ArtCraft can only access files it creates or opens inside its <strong>ArtCraft</strong> folder.</li>
        <li>Your documents never stay on this server. Saves stream directly to your own Google Drive.</li>
        <li>Don't want to sign in? <a href="${esc(returnTo)}" data-route style="text-decoration:underline">Continue in local mode</a> and save files on your device.</li>
      </ul>`;
  }

  root.innerHTML = `${headerHtml('login')}
    <main class="page">
      <div class="login-wrap">
        <div class="login-card">
          <p class="eyebrow">Google Drive connection</p>
          <h1>Sign in to BrownWorld ArtCraft</h1>
          <p>Connect your Google account so supported apps open and save files directly inside an <strong>ArtCraft</strong> folder in your own Drive.</p>
          ${body}
        </div>
      </div>
      ${footerHtml()}
    </main>`;
  bindCommon();
}

function renderDrive() {
  destroyWorkspace();
  document.body.classList.remove('workspace-mode');
  const me = state.me;
  const bridgeNames = state.apps.filter((a) => appBridge(a)).map((a) => a.name);
  const deviceNames = state.apps.filter((a) => !appBridge(a)).map((a) => a.name);
  let main = '';
  if (!me?.authenticated) {
    main = `<h1 class="page-title">Google Drive</h1>
      <p class="page-lead">Files live in a folder called <strong>ArtCraft</strong> inside your own Google Drive. This server never stores your documents or asks for access to your whole Drive.</p>
      <div class="signin-panel"><h2>Connect your Google Drive</h2><p>Sign in with Google to see files in your ArtCraft folder and save from apps that support the Drive bridge.</p>${googleButtonHtml('Sign in with Google', { returnTo: '/drive' })}</div>
      ${setupNoticeHtml()}
      <div class="notice" style="background:var(--card);border-color:var(--line);max-width:780px;margin-top:18px"><strong>Which apps can save here?</strong><p>${esc(formatNameList(bridgeNames))} save through the ArtCraft bridge. ${deviceNames.length ? `${esc(formatNameList(deviceNames))} currently save to your device in their upstream builds — you can upload those files here once you're signed in.` : ''}</p></div>`;
  } else {
    const moreBtn = state.drive.nextPageToken
      ? `<div class="drive-more"><button class="btn btn-small" id="driveLoadMore" ${state.drive.loadingMore ? 'disabled' : ''}>${state.drive.loadingMore ? '<span class="spinner"></span> Loading…' : 'Load more files'}</button></div>`
      : '';
    main = `<div style="display:flex;align-items:flex-end;justify-content:space-between;gap:18px;flex-wrap:wrap">
        <div><h1 class="page-title">Google Drive</h1><p class="page-lead" style="margin-bottom:10px">Files in your ArtCraft folder. They belong to your Google account — nothing is kept on this server.</p></div>
        ${state.drive.folder ? `<a class="gdrive-folder" href="${esc(state.drive.folder.url)}" target="_blank" rel="noopener">ArtCraft folder in Drive ↗</a>` : ''}
      </div>
      <div class="capability-strip"><span class="cap-badge drive">ArtCraft bridge apps save straight here</span><span class="cap-badge local">Device-save apps: upload with the button below</span></div>
      <div class="drive-toolbar">
        <input class="search-input" id="driveSearch" placeholder="Search files…" aria-label="Search Drive files">
        <span class="spacer"></span>
        <button class="btn btn-small" id="driveRefresh" ${state.drive.loading ? 'disabled' : ''}>Refresh</button>
        <button class="btn btn-primary btn-small" id="driveUploadBtn">Upload from this device</button>
        <input type="file" id="driveUploadInput" hidden>
      </div>
      <div class="file-list" id="driveFilesList">
        <div class="file-row head"><span>Name</span><span>App</span><span>Size</span><span>Modified</span><span></span></div>
        ${state.drive.loading && !state.drive.loaded ? `<div class="empty"><span class="spinner"></span> Loading your Drive…</div>` : state.drive.error && !state.drive.loaded ? `<div class="empty"><strong>Could not load Drive</strong>${esc(state.drive.error)}<div style="margin-top:12px"><button class="btn btn-small" id="driveRetryBtn">Try again</button></div></div>` : driveRowsHtml(state.drive.files)}
        ${moreBtn}
      </div>
      ${state.drive.error && state.drive.loaded ? `<p class="tiny muted" style="margin-top:8px">Last refresh error: ${esc(state.drive.error)}</p>` : ''}`;
  }
  root.innerHTML = `${headerHtml('drive')}<main class="page">${main}${footerHtml()}</main>`;
  bindCommon();
  if (me?.authenticated) {
    bindDriveActions(() => renderDrive());
    const syncInput = () => {
      const query = (document.getElementById('driveSearch')?.value || '').trim().toLowerCase();
      const files = state.drive.files.filter((f) => !query || f.name.toLowerCase().includes(query));
      const list = document.getElementById('driveFilesList');
      if (list) {
        const moreBtn = !query && state.drive.nextPageToken
          ? `<div class="drive-more"><button class="btn btn-small" id="driveLoadMore" ${state.drive.loadingMore ? 'disabled' : ''}>${state.drive.loadingMore ? '<span class="spinner"></span> Loading…' : 'Load more files'}</button></div>`
          : '';
        list.innerHTML = `<div class="file-row head"><span>Name</span><span>App</span><span>Size</span><span>Modified</span><span></span></div>${driveRowsHtml(files)}${moreBtn}`;
      }
      bindDriveActions(() => renderDrive());
      bindLoadMore();
    };
    const bindLoadMore = () => {
      document.getElementById('driveLoadMore')?.addEventListener('click', async () => {
        if (!state.drive.nextPageToken || state.drive.loadingMore) return;
        state.drive.loadingMore = true;
        renderDrive();
        try {
          await loadDriveFiles(true, { pageToken: state.drive.nextPageToken, append: true });
        } catch (e) {
          handleError(e);
        } finally {
          state.drive.loadingMore = false;
          if (location.pathname === '/drive') renderDrive();
        }
      });
    };
    document.getElementById('driveSearch')?.addEventListener('input', syncInput);
    bindLoadMore();
    const doRefresh = async () => {
      state.drive.loading = true;
      renderDrive();
      try { await loadDriveFiles(false); } catch (e) { handleError(e); }
      finally { if (location.pathname === '/drive') renderDrive(); }
    };
    document.getElementById('driveRefresh')?.addEventListener('click', doRefresh);
    document.getElementById('driveRetryBtn')?.addEventListener('click', doRefresh);
    const uploadBtn = document.getElementById('driveUploadBtn');
    const uploadInput = document.getElementById('driveUploadInput');
    uploadBtn?.addEventListener('click', () => uploadInput?.click());
    uploadInput?.addEventListener('change', async () => {
      const file = uploadInput.files?.[0];
      uploadInput.value = '';
      if (!file) return;
      try {
        toast(`Uploading ${file.name} to your Google Drive…`);
        await saveBytesToDrive({ name: file.name, body: file, mime: file.type || mimeFor(file.name), mode: 'saveAs' });
        toast('Saved to your Google Drive.');
        await loadDriveFiles(true);
        if (location.pathname === '/drive') renderDrive();
      } catch (e) { handleError(e); }
    });
    if (!state.drive.loaded && !state.drive.loading && !state.drive.error) {
      doRefresh();
    }
  }
}

function renderPrivacy() {
  destroyWorkspace();
  document.body.classList.remove('workspace-mode');
  const redirectUri = state.me?.google?.redirectUri || `${location.origin}/auth/google/callback`;
  const bridgeNames = state.apps.filter((a) => appBridge(a)).map((a) => a.name);
  const deviceNames = state.apps.filter((a) => !appBridge(a)).map((a) => a.name);
  root.innerHTML = `${headerHtml('privacy')}
    <main class="page"><article class="prose">
      <p class="eyebrow">Non-sensitive details, plainly explained</p>
      <h1>Privacy, Google access &amp; BrownWorld ArtCraft</h1>
      <p class="lead">BrownWorld ArtCraft is a launcher for the official open-source Craft web apps. It does not have user accounts, a document database, or a personal cloud. Your files live where you choose: in your own Google Drive (when signed in) or on your device.</p>

      <section>
        <h2>What Google permissions we request</h2>
        <table>
          <thead><tr><th>Scope</th><th>Why</th><th>Where the token lives</th></tr></thead>
          <tbody>
            <tr><td><code>openid</code> <code>email</code> <code>profile</code></td><td>To show your name and email in the header and confirm which Google account is connected.</td><td>Encrypted HttpOnly session cookie; email/name returned to the page from <code>/api/me</code>.</td></tr>
            <tr><td><code>https://www.googleapis.com/auth/drive.file</code></td><td>To list and save files ArtCraft creates or opens inside an <strong>ArtCraft</strong> folder, and to rename or move those files to Trash at your request.</td><td>Refresh token encrypted with AES-256-GCM inside the HttpOnly session cookie; short-lived access tokens cached only in server memory.</td></tr>
          </tbody>
        </table>
        <p><code>drive.file</code> is a per-file Drive scope: this host can only see files it creates or opens. It <strong>cannot</strong> browse your whole Drive, read unrelated documents, change sharing permissions, or access Gmail/Photos/Calendar. You can revoke access at any time from <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener">Google Account → Third-party access</a>, and Sign out clears the session cookie here and revokes the token.</p>
      </section>

      <section>
        <h2>What this server stores — and what it doesn't</h2>
        <ul>
          <li><strong>No user file database.</strong> There is no SQLite/MySQL user database, and no document contents are written to server disk.</li>
          <li><strong>No local personal cloud.</strong> Saves are streamed directly from your browser through this host to Google's Drive API; this server holds at most one bounded chunk (8 MB) per active save in memory.</li>
          <li><strong>Stateless session.</strong> Your session is one encrypted, HttpOnly, SameSite=Lax (Secure on HTTPS) cookie containing your Google profile basics, refresh token, an expiry, and a CSRF token. If you sign out it is cleared. Server logs contain request errors and upload status, not file contents or token values.</li>
          <li><strong>Server config only.</strong> The operator keeps <code>.env</code> (OAuth client secret and session encryption key) to run the service; these are never sent to browsers.</li>
        </ul>
      </section>

      <section>
        <h2>OAuth flow &amp; security details</h2>
        <ul>
          <li>Redirect URI: <code>${esc(redirectUri)}</code>.</li>
          <li>Sign-in uses an encrypted, single-use state cookie with PKCE (<code>S256</code>), <code>access_type=offline</code>, and <code>prompt=consent</code>. The callback verifies that the <code>drive.file</code> scope was granted before creating a session.</li>
          <li>All Drive calls are proxied by the Node server. Page JavaScript never receives the refresh token or access token.</li>
          <li>Every mutating request (save, rename, trash, sign out) requires the per-session <code>X-CSRF-Token</code> header. File downloads add <code>Content-Security-Policy: sandbox; default-src 'none'</code> and force attachment downloads for active content types such as HTML or SVG.</li>
        </ul>
      </section>

      <section>
        <h2>Drive bridge vs device-save apps</h2>
        <p>The upstream apps expose a shared bridge (<code>?host=parent</code>) that sends Open/Save messages to the host. Currently <strong>${bridgeNames.length} app${bridgeNames.length === 1 ? '' : 's'}</strong> implement it: ${esc(formatNameList(bridgeNames))}. When signed in, those apps open/save through your Google Drive.</p>
        <p>${deviceNames.length ? `<strong>${esc(formatNameList(deviceNames))}</strong> do not yet expose the bridge in their official releases. They run unmodified and save/download to your device. After saving, use <em>Upload saved file</em> in the workspace (signed in) or the Drive page's upload button to place the file in your Drive.` : 'All currently installed apps support the Drive bridge.'} The host detects bridge support from each release's <code>HOSTING.md</code>, so future upstream releases are handled automatically.</p>
      </section>

      <section>
        <h2>Auto-updates and server safety</h2>
        <ul>
          <li><code>artcraft-upstream-updater.timer</code> checks official GitHub releases hourly, verifies SHA-256 digests when published, pre-compresses large WebAssembly assets for fast delivery, atomically flips symlinks, and rebuilds the manifest from disk.</li>
          <li><code>artcraft-host-updater.timer</code> pulls this repo's <code>main</code> every 5 minutes, restarts the host via <code>scripts/run_host.sh</code>, verifies <code>/api/health</code> JSON matches the new commit, and rolls back automatically on failure.</li>
          <li>Deleting a file from the ArtCraft portal moves it to your <strong>Google Drive Trash</strong> so it can be recovered.</li>
        </ul>
      </section>

      <section>
        <h2>Honest limits</h2>
        <p>This is a community/self-hosted service, not an audit-certified enterprise platform. Heavy editing (video, photo, CAD, motion graphics) happens inside your device's browser/GPU — the server only sends static WebAssembly files and proxies saves. Full details live in the <a href="https://github.com/asingh1905/brownworld-artcraft" target="_blank" rel="noopener">GitHub repository</a>.</p>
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
      logout.disabled = true;
      try {
        await api('/api/auth/logout', { method: 'POST' });
        state.me.authenticated = false;
        state.me.user = null;
        state.me.csrfToken = null;
        state.drive = { files: [], folder: null, loaded: false, loading: false, loadingMore: false, error: '', nextPageToken: null, truncated: false };
        toast('Signed out.');
        navigate('/');
      } catch (e) {
        logout.disabled = false;
        toast(e?.message || 'Could not sign out. Please try again.', 'error');
      }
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
      const ok = await confirmDialog('Move to Google Drive trash?', `“${file.name}” will be moved to your Google Drive Trash. You can restore it from Drive if needed.`, 'Move to trash');
      if (!ok) return;
      try {
        await api(`/api/drive/file/${encodeURIComponent(file.id)}`, { method: 'DELETE' });
        toast('Moved to Google Drive trash.');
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
    const open = canOpen ? `<a class="btn btn-small" href="/workspace/${encodeURIComponent(app.id)}?file=${encodeURIComponent(file.id)}" data-route>Open</a>` : '';
    const dlHref = `/api/drive/file/${encodeURIComponent(file.id)}?download=1`;
    if (compact) {
      return `<div class="file-row" style="display:flex;align-items:center;gap:10px;padding:10px 12px">
        <div class="file-main" style="flex:1;min-width:0">${fileIconHtml(file)}<span class="file-name">${esc(file.name)}</span></div>
        <div class="file-actions">${open || `<a class="btn btn-small" href="${dlHref}">Save</a>`}</div>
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
        <a class="btn btn-small" href="${dlHref}" title="Download">Save</a>
        <a class="btn btn-small" href="${esc(file.webViewLink)}" target="_blank" rel="noopener" title="Open in Google Drive">Drive ↗</a>
        <button class="btn btn-small" data-rename="${esc(file.id)}">Rename</button>
        <button class="btn btn-small btn-danger" data-delete="${esc(file.id)}">Trash</button>
      </div>
    </div>`;
  }).join('');
}

async function loadDriveFiles(quiet = false, { pageToken = '', append = false } = {}) {
  if (!state.me?.authenticated) return;
  if (!quiet) { state.drive.loading = true; state.drive.error = ''; }
  try {
    const qs = pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : '';
    const data = await api(`/api/drive/files${qs}`);
    const incoming = data.files || [];
    if (append) {
      const seen = new Set(state.drive.files.map((f) => f.id));
      state.drive.files = [...state.drive.files, ...incoming.filter((f) => !seen.has(f.id))];
    } else {
      state.drive.files = incoming;
    }
    state.drive.folder = data.folder || state.drive.folder;
    state.drive.nextPageToken = data.nextPageToken || null;
    state.drive.truncated = Boolean(data.truncated);
    state.drive.loaded = true;
    state.drive.error = '';
  } catch (error) {
    state.drive.error = error.message;
    throw error;
  } finally {
    state.drive.loading = false;
  }
}

function showWorkspaceReauthBanner(ws) {
  if (!ws?.pageEl) return;
  let banner = document.getElementById('wsReauthBanner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'wsReauthBanner';
    banner.className = 'local-banner error';
    const wrap = ws.pageEl.querySelector('.app-frame-wrap');
    if (wrap) ws.pageEl.insertBefore(banner, wrap);
    else ws.pageEl.appendChild(banner);
  }
  banner.innerHTML = `<span>Your Google session expired — your work is still open here. Save a copy to your device or <a class="banner-btn" href="${esc(loginPageUrl())}" target="_blank" rel="noopener">sign in again in a new tab ↗</a>.</span>`;
  setSaveState(ws, 'Session expired', 'error');
}

function handleError(error) {
  if (error?.status === 401) {
    state.me.authenticated = false;
    state.me.user = null;
    state.me.csrfToken = null;
    state.drive = { files: [], folder: null, loaded: false, loading: false, loadingMore: false, error: '', nextPageToken: null, truncated: false };
    if (state.workspace) {
      toast('Your Google session ended. Your editor stays open so you can save locally.', 'error');
      showWorkspaceReauthBanner(state.workspace);
      return;
    }
    toast('Your Google session ended. Please sign in again.', 'error');
    if (location.pathname === '/drive') renderDrive();
    else if (location.pathname === '/privacy') renderPrivacy();
    else if (location.pathname === '/login' || location.pathname === '/signin') renderLogin();
    else renderHome();
    return;
  }
  toast(error?.message || 'Something went wrong.', 'error');
}

/* ---------- modal helpers ---------- */
function openModal({ title, subtitle = '', body = '', actions = '', wide = false, onClose = null }) {
  document.querySelectorAll('.modal-backdrop').forEach((n) => n.remove());
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><div><h3>${esc(title)}</h3>${subtitle ? `<p class="modal-sub">${esc(subtitle)}</p>` : ''}</div><button class="icon-btn" data-close-modal aria-label="Close">×</button></div>
    <div class="modal-body">${body}</div>${actions ? `<div class="modal-actions">${actions}</div>` : ''}</div>`;
  document.body.appendChild(backdrop);
  let closed = false;
  const close = (reason = 'dismiss') => {
    if (closed) return;
    closed = true;
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    if (previousFocus && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    if (onClose && reason !== 'action') onClose(reason);
  };
  const onKey = (e) => { if (e.key === 'Escape') close('escape'); };
  document.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop || e.target.closest('[data-close-modal]')) close('backdrop'); });
  return { element: backdrop.querySelector('.modal'), close };
}
function confirmDialog(title, message, confirmLabel = 'Confirm') {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => { if (settled) return; settled = true; resolve(val); };
    const modal = openModal({
      title,
      body: `<p style="color:var(--ink-2);margin:0">${esc(message)}</p>`,
      actions: `<button class="btn" data-cancel>Cancel</button><button class="btn btn-danger" data-ok>${esc(confirmLabel)}</button>`,
      onClose: () => done(false),
    });
    modal.element.querySelector('[data-cancel]').onclick = () => { modal.close('action'); done(false); };
    modal.element.querySelector('[data-ok]').onclick = () => { modal.close('action'); done(true); };
    setTimeout(() => modal.element.querySelector('[data-cancel]')?.focus(), 20);
  });
}
function promptDialog(title, label, value = '') {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => { if (settled) return; settled = true; resolve(val); };
    const modal = openModal({
      title,
      body: `<div class="form-row"><label for="promptInput">${esc(label)}</label><input class="field" id="promptInput" value="${esc(value)}" maxlength="200"></div>`,
      actions: `<button class="btn" data-cancel>Cancel</button><button class="btn btn-primary" data-ok>Save</button>`,
      onClose: () => done(null),
    });
    const input = modal.element.querySelector('#promptInput');
    const submit = () => { const v = input.value.trim(); modal.close('action'); done(v || null); };
    modal.element.querySelector('[data-cancel]').onclick = () => { modal.close('action'); done(null); };
    modal.element.querySelector('[data-ok]').onclick = submit;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    setTimeout(() => { input.focus(); input.select(); }, 25);
  });
}

/* ---------- Google Drive bytes ---------- */
async function saveBytesToDrive({ name, bytes, body, mime, mode = 'save', driveId = null }) {
  const payload = body !== undefined ? body : bytes;
  const headers = {
    'Content-Type': 'application/octet-stream',
    'X-File-Name': encodeURIComponent(name || 'Untitled'),
    'X-File-Mime': mime || mimeFor(name),
    'X-Save-Mode': mode,
  };
  if (driveId) headers['X-Drive-Id'] = driveId;
  if (state.me?.csrfToken) headers['X-CSRF-Token'] = state.me.csrfToken;
  const response = await fetch('/api/drive/save', { method: 'POST', headers, body: payload, credentials: 'same-origin' });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error || 'Could not save to Google Drive.');
    error.status = response.status;
    throw error;
  }
  return data.file;
}
async function fetchDriveBytes(fileId) {
  const timeout = withTimeout(120_000);
  let response;
  try {
    response = await fetch(`/api/drive/file/${encodeURIComponent(fileId)}`, { credentials: 'same-origin', signal: timeout.signal });
  } finally {
    timeout.done();
  }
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
    if (ws.menuClickHandler) document.removeEventListener('click', ws.menuClickHandler);
    if (ws.iframe) {
      if (ws.onFrameLoad) ws.iframe.removeEventListener('load', ws.onFrameLoad);
      try { ws.iframe.src = 'about:blank'; } catch {}
    }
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
  ws.loadTimer = setInterval(() => updateLoading(ws), 600);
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
  if (seconds > 8 || (size > 100 * 1024 * 1024 && seconds > 4)) {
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
async function reloadFrame(ws, { confirmDirty = true } = {}) {
  if (confirmDirty && ws.hostMode && ws.dirty) {
    const ok = await confirmDialog('Reload app?', 'Unsaved changes inside the app may be lost.', 'Reload');
    if (!ok) return;
  }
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
  const signedIn = Boolean(state.me?.authenticated);
  const hostMode = Boolean(signedIn && bridge);
  const params = new URLSearchParams(location.search);
  const requestedFileId = params.get('file');
  const driveFileId = hostMode ? requestedFileId : null;
  const compat = params.get('webgl') === '1';
  const signInHref = loginPageUrl(currentReturnTo());
  const saveDest = getSaveDest();
  const localBanner = hostMode
    ? ''
    : bridge
      ? (requestedFileId
          ? `<div class="local-banner"><span>Sign in with Google to open that Drive file. <a class="banner-btn" href="${esc(signInHref)}" data-route>Sign in to open</a></span></div>`
          : `<div class="local-banner"><span>Not signed in: saves download directly to your computer. ${state.me?.google?.configured ? `<a class="banner-btn" href="${esc(signInHref)}" data-route>Sign in with Google</a> to also save or export to Google Drive.` : ''}</span></div>`)
      : `<div class="local-banner"><span><strong>${esc(app.name)}</strong> saves directly to your computer. ${signedIn ? 'After saving/exporting inside the app, click <strong>Upload to Drive</strong> to store or edit it in your ArtCraft Drive folder.' : `Want to back up to Drive? <a class="banner-btn" href="${esc(signInHref)}" data-route>Sign in with Google</a>.`}</span></div>`;
  const bridgeHostActions = `
    <select id="wsSaveDest" class="ws-select" aria-label="Where to save files" title="Default save destination">
      <option value="ask" ${saveDest === 'ask' ? 'selected' : ''}>Ask me</option>
      <option value="drive" ${saveDest === 'drive' ? 'selected' : ''}>Drive</option>
      <option value="device" ${saveDest === 'device' ? 'selected' : ''}>Computer</option>
    </select>
    <button class="btn btn-primary btn-small ws-btn" id="wsSaveBtn" title="Save or export your file">Save / Export</button>
    <div class="ws-more-wrap">
      <button class="btn btn-small ws-btn ws-more-btn" id="wsMoreBtn" aria-expanded="false" aria-haspopup="menu" title="More options">More ▾</button>
      <div class="ws-menu" id="wsMenu" role="menu" hidden>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsDriveBtn">Open from Google Drive</button>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsOpenLocal">Open from Computer</button>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsDownloadBtn">Download copy to PC</button>
        <div class="ws-menu-sep"></div>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsFullscreen">Full screen</button>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsHideBar">Hide toolbar</button>
        <a class="ws-menu-item" role="menuitem" href="/apps/${encodeURIComponent(app.id)}/" target="_blank" rel="noopener">Open in new tab ↗</a>
      </div>
    </div>
  `;
  const nonBridgeActions = signedIn
    ? `<button class="btn btn-primary btn-small ws-btn" id="wsUploadDriveBtn" title="Upload a saved file from your computer to Google Drive">Upload to Drive</button>
    <div class="ws-more-wrap">
      <button class="btn btn-small ws-btn ws-more-btn" id="wsMoreBtn" aria-expanded="false" aria-haspopup="menu" title="More options">More ▾</button>
      <div class="ws-menu" id="wsMenu" role="menu" hidden>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsDriveBtn">View Drive files</button>
        <div class="ws-menu-sep"></div>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsFullscreen">Full screen</button>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsHideBar">Hide toolbar</button>
        <a class="ws-menu-item" role="menuitem" href="/apps/${encodeURIComponent(app.id)}/" target="_blank" rel="noopener">Open in new tab ↗</a>
      </div>
    </div>`
    : `${state.me?.google?.configured ? `<a class="btn btn-primary btn-small ws-btn" href="${esc(signInHref)}" data-route>Sign in</a>` : `<a class="btn btn-small ws-btn" href="/login" data-route>Drive setup</a>`}
    <div class="ws-more-wrap">
      <button class="btn btn-small ws-btn ws-more-btn" id="wsMoreBtn" aria-expanded="false" aria-haspopup="menu" title="More options">More ▾</button>
      <div class="ws-menu" id="wsMenu" role="menu" hidden>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsFullscreen">Full screen</button>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsHideBar">Hide toolbar</button>
        <a class="ws-menu-item" role="menuitem" href="/apps/${encodeURIComponent(app.id)}/" target="_blank" rel="noopener">Open in new tab ↗</a>
      </div>
    </div>`;
  const signedOutBridgeActions = `${state.me?.google?.configured ? `<a class="btn btn-primary btn-small ws-btn" href="${esc(signInHref)}" data-route>Sign in</a>` : `<a class="btn btn-small ws-btn" href="/login" data-route>Drive setup</a>`}
    <div class="ws-more-wrap">
      <button class="btn btn-small ws-btn ws-more-btn" id="wsMoreBtn" aria-expanded="false" aria-haspopup="menu" title="More options">More ▾</button>
      <div class="ws-menu" id="wsMenu" role="menu" hidden>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsFullscreen">Full screen</button>
        <button type="button" class="ws-menu-item" role="menuitem" id="wsHideBar">Hide toolbar</button>
        <a class="ws-menu-item" role="menuitem" href="/apps/${encodeURIComponent(app.id)}/" target="_blank" rel="noopener">Open in new tab ↗</a>
      </div>
    </div>`;
  root.innerHTML = `<div class="workspace-page" id="workspacePage">
    <header class="workspace-bar">
      <div class="ws-left">
        <a class="back-link" href="/" data-route>← Apps</a>
        <span class="ws-divider"></span>
        <span class="ws-app">${iconHtml(app, 'file-icon')}<span>${esc(app.name)}</span></span>
        <span class="ws-file" id="wsFile">${hostMode ? (driveFileId ? 'Opening from Drive…' : 'New file') : (bridge ? 'On this computer' : 'Device save')}</span>
        <span class="save-state" id="wsSaveState">${hostMode ? 'Preparing…' : (bridge ? 'Local mode' : 'Device save')}</span>
      </div>
      <div class="ws-actions">
        ${hostMode ? bridgeHostActions : (bridge ? signedOutBridgeActions : nonBridgeActions)}
      </div>
    </header>
    ${localBanner}
    <div class="app-frame-wrap">
      <iframe id="appFrame" class="app-frame" title="${esc(app.name)}" allow="fullscreen; clipboard-read; clipboard-write" allowfullscreen></iframe>
      <div class="app-loading" id="appLoading" role="status" aria-live="polite">
        <div class="loader-card">
          ${iconHtml(app, 'app-icon')}
          <div class="loader-eyebrow">BrownWorld ArtCraft web build${app.version ? ' · v' + esc(app.version) : ''}</div>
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
    ready: false, pendingOpen: null, currentFileId: null, currentFileName: null, dirty: false, dirtyRev: 0, saveTimer: null,
    saveInFlight: false, saveChain: Promise.resolve(), autoSave: true, lastState: null, compat, loadStarted: 0,
    loadTimer: null, loadFinished: false, fsHandler: null, barHiddenByUser: false, openSeq: 0,
  };
  state.workspace = ws;

  // Compact "More ▾" dropdown menu
  const moreBtn = document.getElementById('wsMoreBtn');
  const wsMenu = document.getElementById('wsMenu');
  const closeWsMenu = () => {
    if (!wsMenu || !moreBtn) return;
    wsMenu.hidden = true;
    moreBtn.setAttribute('aria-expanded', 'false');
  };
  moreBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = wsMenu.hidden;
    wsMenu.hidden = !open;
    moreBtn.setAttribute('aria-expanded', String(open));
  });
  wsMenu?.addEventListener('click', (e) => {
    if (e.target.closest('.ws-menu-item')) closeWsMenu();
  });
  ws.menuClickHandler = (e) => {
    if (wsMenu && !wsMenu.hidden && !e.target.closest('.ws-more-wrap')) closeWsMenu();
  };
  document.addEventListener('click', ws.menuClickHandler);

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
  document.getElementById('loaderCompat')?.addEventListener('click', async () => {
    if (ws.hostMode && ws.dirty) {
      const ok = await confirmDialog('Switch to WebGL mode?', 'Reloading will discard any unsaved changes inside the app.', 'Reload');
      if (!ok) return;
    }
    ws.compat = true;
    toast('Reloading with WebGL compatibility mode…');
    reloadFrame(ws, { confirmDirty: false });
  });
  document.getElementById('loaderDismiss')?.addEventListener('click', () => finishLoading(ws, 'Continuing…'));
  ws.iframe.src = iframeSrcFor(ws);
  startLoading(ws);

  // Workspace actions
  const localInput = document.getElementById('wsLocalInput');
  document.getElementById('wsOpenLocal')?.addEventListener('click', async () => {
    if (ws.dirty) {
      const ok = await confirmDialog('Open a local file?', 'Changes in the current file may not be saved yet.', 'Choose file');
      if (!ok) return;
    }
    localInput?.click();
  });
  localInput?.addEventListener('change', async () => {
    const file = localInput.files?.[0];
    localInput.value = '';
    if (!file) return;
    const seq = ++ws.openSeq;
    const bytes = await file.arrayBuffer();
    if (state.workspace !== ws || ws.openSeq !== seq) return;
    ws.currentFileId = null;
    ws.currentFileName = file.name;
    setFileLabel(ws, file.name);
    ws.pendingOpen = { name: file.name, bytes };
    flushPendingOpen(ws);
    if (!ws.ready) setSaveState(ws, 'Opening…');
  });
  document.getElementById('wsSaveDest')?.addEventListener('change', (e) => {
    const dest = setSaveDest(e.target.value);
    if (!ws.dirty && !ws.saveInFlight && !ws.currentFileId) setSaveState(ws, saveDestBadgeText());
    toast(dest === 'ask' ? 'ArtCraft will ask where to save/export each time.' : (dest === 'drive' ? 'Saves & exports will go to Google Drive.' : 'Saves & exports will download to your computer.'));
  });
  document.getElementById('wsSaveBtn')?.addEventListener('click', () => openSaveExportMenu(ws));
  document.getElementById('wsDownloadBtn')?.addEventListener('click', () => {
    if (ws.lastSavedBytes) {
      downloadBytesToDevice(ws.lastSavedBytes, ws.lastSavedName || ws.currentFileName || 'Untitled', mimeFor(ws.lastSavedName || ws.currentFileName));
      toast(`Downloaded “${ws.lastSavedName || ws.currentFileName || 'Untitled'}” to your computer.`);
    } else if (ws.currentFileId) {
      window.location.href = `/api/drive/file/${encodeURIComponent(ws.currentFileId)}?download=1`;
      toast('Downloading current file from Google Drive…');
    } else {
      toast('Save or export inside the app first, then choose Download to Computer.');
    }
  });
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
      const uploaded = await saveBytesToDrive({ name: file.name, body: file, mime: file.type || mimeFor(file.name), mode: 'saveAs' });
      state.drive.files = [uploaded, ...state.drive.files.filter((f) => f.id !== uploaded.id)];
      toast(`Saved “${uploaded.name}” to your Google Drive.`);
    } catch (error) { handleError(error); }
  });

  if (hostMode && driveFileId) {
    const seq = ++ws.openSeq;
    fetchDriveBytes(driveFileId).then(({ bytes, name }) => {
      if (state.workspace !== ws || ws.openSeq !== seq) return;
      ws.currentFileId = driveFileId;
      ws.currentFileName = name;
      setFileLabel(ws, name);
      ws.pendingOpen = { name, bytes };
      setSaveState(ws, 'Opening…');
      flushPendingOpen(ws);
    }).catch((error) => {
      if (state.workspace !== ws || ws.openSeq !== seq) return;
      handleError(error);
      setSaveState(ws, 'Could not open file', 'error');
      finishLoading(ws, 'Could not open file');
    });
  }
  if (window.__artcraftHandoff) {
    if (bridge) {
      const handoff = window.__artcraftHandoff;
      window.__artcraftHandoff = null;
      ws.currentFileName = handoff.name;
      ws.currentFileId = null;
      setFileLabel(ws, handoff.name);
      ws.pendingOpen = { name: handoff.name, bytes: handoff.bytes };
      flushPendingOpen(ws);
    } else {
      window.__artcraftHandoff = null;
    }
  }
}

function flushPendingOpen(ws) {
  if (!ws.ready || !ws.pendingOpen || !ws.hostMode) return;
  const { name, bytes } = ws.pendingOpen;
  ws.pendingOpen = null;
  setFileLabel(ws, name);
  postToApp(ws, { type: `${ws.app.id}:open`, name, bytes }, [bytes]);
}

function getSaveDest() {
  try {
    const v = localStorage.getItem('artcraft_save_dest');
    if (v === 'drive' || v === 'device' || v === 'ask') return v;
  } catch {}
  return 'ask';
}
function setSaveDest(dest) {
  const safe = (dest === 'drive' || dest === 'device' || dest === 'ask') ? dest : 'ask';
  try { localStorage.setItem('artcraft_save_dest', safe); } catch {}
  return safe;
}
function saveDestBadgeText() {
  const d = getSaveDest();
  if (d === 'drive') return 'Saves to Drive';
  if (d === 'device') return 'Saves to Computer';
  return 'Ask where to save';
}
function downloadBytesToDevice(bytes, name, mime) {
  const blob = new Blob([bytes], { type: mime || mimeFor(name) || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name || 'Untitled';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
function promptSaveChoice({ name, size, mode, defaultDest = 'ask' }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => { if (settled) return; settled = true; resolve(val); };
    const isExport = mode === 'export';
    const title = isExport ? 'Export file — choose destination' : (mode === 'saveAs' ? 'Save copy — choose destination' : 'Save file — choose destination');
    const body = `
      <div class="form-row">
        <label for="saveChoiceName">File name</label>
        <input class="field" id="saveChoiceName" value="${esc(name)}" maxlength="180">
      </div>
      <div class="save-choice-meta muted tiny">Size: ${fmtBytes(size)} · Format: ${esc((extOf(name) || 'file').toUpperCase())}</div>
      <div class="save-dest-grid">
        <button type="button" class="save-dest-card" data-dest="drive">
          <strong>Save to Google Drive</strong>
          <span>Stores inside your ArtCraft folder in Drive. Edit or share anywhere.</span>
        </button>
        <button type="button" class="save-dest-card" data-dest="device">
          <strong>Download to Computer</strong>
          <span>Saves directly to your Downloads folder. Nothing sent to Drive.</span>
        </button>
        <button type="button" class="save-dest-card" data-dest="both">
          <strong>Save to Both</strong>
          <span>Saves to Google Drive and downloads a copy to your computer.</span>
        </button>
      </div>
      <label class="save-remember"><input type="checkbox" id="saveRememberChoice"> Remember my choice (you can change it anytime in the top bar)</label>
    `;
    const modal = openModal({
      title,
      subtitle: 'Pick where this file should go.',
      body,
      actions: `<button class="btn" data-cancel>Cancel</button>`,
      onClose: () => done(null),
    });
    const nameInput = modal.element.querySelector('#saveChoiceName');
    const rem = modal.element.querySelector('#saveRememberChoice');
    modal.element.querySelector('[data-cancel]').onclick = () => { modal.close('action'); done(null); };
    modal.element.querySelectorAll('[data-dest]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dest = btn.dataset.dest;
        const finalName = (nameInput.value || '').trim() || name || 'Untitled';
        if (rem.checked && (dest === 'drive' || dest === 'device')) {
          setSaveDest(dest);
          const sel = document.getElementById('wsSaveDest');
          if (sel) sel.value = dest;
        }
        modal.close('action');
        done({ dest, name: finalName });
      });
    });
    setTimeout(() => nameInput?.focus(), 20);
  });
}

function toArrayBuffer(data) {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  return null;
}

function saveFromApp(ws, message) {
  ws.saveChain = ws.saveChain.then(() => runSaveFromApp(ws, message)).catch(() => {});
  return ws.saveChain;
}

async function runSaveFromApp(ws, message) {
  if (state.workspace !== ws) return;
  const bytes = toArrayBuffer(message.bytes);
  if (!bytes) {
    setSaveState(ws, 'Save failed', 'error');
    if (message.id) postToApp(ws, { type: `${ws.app.id}:save-failed`, id: message.id, error: 'Invalid file bytes.' });
    return;
  }
  const origName = String(message.name || ws.currentFileName || 'Untitled');
  const isExport = Boolean(message.export);
  const isSaveAs = Boolean(message.saveAs);
  const mode = isExport ? 'export' : isSaveAs ? 'saveAs' : 'save';
  ws.lastSavedBytes = bytes.slice(0);
  ws.lastSavedName = origName;

  // Determine destination (unless forced by explicit toolbar action)
  let dest = message._forceDest || getSaveDest();
  let finalName = origName;
  if (dest === 'ask' && !message._autoSave) {
    const choice = await promptSaveChoice({ name: origName, size: bytes.byteLength, mode });
    if (!choice) {
      setSaveState(ws, ws.dirty ? 'Unsaved changes' : 'Ready');
      if (message.id) postToApp(ws, { type: `${ws.app.id}:save-failed`, id: message.id, error: 'Cancelled by user.' });
      return;
    }
    dest = choice.dest;
    finalName = choice.name;
    ws.lastSavedName = finalName;
  } else if (dest === 'ask' && message._autoSave) {
    dest = 'drive';
  }

  const mime = mimeFor(finalName);
  const revAtStart = ws.dirtyRev;
  ws.saveInFlight = true;
  try {
    if (dest === 'device') {
      downloadBytesToDevice(bytes, finalName, mime);
      if (ws.dirtyRev === revAtStart) {
        ws.dirty = false;
        clearTimeout(ws.saveTimer);
        setSaveState(ws, `Downloaded · ${timeNow()}`, 'saved');
      }
      toast(`Downloaded “${finalName}” to your computer.`);
      if (message.id) postToApp(ws, { type: `${ws.app.id}:saved`, id: message.id });
      return;
    }

    setSaveState(ws, dest === 'both' ? 'Saving to Drive & PC…' : 'Saving to Google Drive…', 'saving');
    const file = await saveBytesToDrive({ name: finalName, bytes, mime, mode, driveId: mode === 'save' ? ws.currentFileId : null });
    if (state.workspace !== ws) return;
    if (mode !== 'export') {
      ws.currentFileId = file.id;
      ws.currentFileName = file.name || finalName;
      setFileLabel(ws, ws.currentFileName);
      state.drive.files = [file, ...state.drive.files.filter((f) => f.id !== file.id)];
    }
    if (dest === 'both') {
      downloadBytesToDevice(bytes, file.name || finalName, mime);
    }
    if (ws.dirtyRev === revAtStart) {
      ws.dirty = false;
      clearTimeout(ws.saveTimer);
      setSaveState(ws, dest === 'both' ? `Saved to Drive + PC · ${timeNow()}` : `Saved to Drive · ${timeNow()}`, 'saved');
    } else {
      setSaveState(ws, 'Unsaved changes');
    }
    toast(dest === 'both' ? `Saved “${file.name || finalName}” to Drive and downloaded to your computer.` : `Saved “${file.name || finalName}” to Google Drive.`);
    if (message.id) postToApp(ws, { type: `${ws.app.id}:saved`, id: message.id });
    loadDriveFiles(true).catch(() => {});
  } catch (error) {
    if (message.id) postToApp(ws, { type: `${ws.app.id}:save-failed`, id: message.id, error: error?.message || 'Save failed.' });
    if (error?.status === 401) { handleError(error); return; }
    setSaveState(ws, 'Not saved', 'error');
    toast(error?.message || 'Could not save to Google Drive.', 'error');
  } finally {
    ws.saveInFlight = false;
  }
}

function openSaveExportMenu(ws) {
  if (!ws?.hostMode) return;
  const currentDest = getSaveDest();
  const hasCurrent = Boolean(ws.currentFileId);
  const body = `
    <div class="save-dest-grid">
      <button type="button" class="save-dest-card" data-act="trigger-ask">
        <strong>Save / Export (Choose destination)</strong>
        <span>Triggers save inside ${esc(ws.app.name)} and lets you pick Drive, Computer, or Both.</span>
      </button>
      <button type="button" class="save-dest-card" data-act="trigger-drive">
        <strong>Save straight to Google Drive</strong>
        <span>Updates the file inside your ArtCraft folder in Google Drive.</span>
      </button>
      <button type="button" class="save-dest-card" data-act="trigger-device">
        <strong>Download / Export to Computer</strong>
        <span>Downloads the file straight to your computer without uploading to Drive.</span>
      </button>
      <button type="button" class="save-dest-card" data-act="trigger-both">
        <strong>Save to Drive + Download Copy</strong>
        <span>Keeps a copy in Google Drive and downloads one to your computer.</span>
      </button>
      ${hasCurrent ? `<button type="button" class="save-dest-card" data-act="rename-current">
        <strong>Rename current Drive file</strong>
        <span>Currently named “${esc(ws.currentFileName || 'Untitled')}”.</span>
      </button>` : ''}
    </div>
    <p class="tiny muted" style="margin:12px 0 0;">Default on Ctrl/⌘+S: <strong>${currentDest === 'ask' ? 'Ask me every time' : (currentDest === 'drive' ? 'Google Drive' : 'Computer download')}</strong> (change in the top toolbar).</p>
  `;
  const modal = openModal({
    title: 'Save & Export Options',
    subtitle: `${ws.app.name} · ${ws.currentFileName || 'New file'}`,
    body,
    actions: `<button class="btn" data-close-modal>Close</button>`,
  });
  modal.element.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const act = btn.dataset.act;
      modal.close('action');
      if (act === 'rename-current' && ws.currentFileId) {
        const nextName = await promptDialog('Rename Drive file', 'New file name', ws.currentFileName || 'Untitled');
        if (!nextName || nextName === ws.currentFileName) return;
        try {
          await api(`/api/drive/file/${encodeURIComponent(ws.currentFileId)}`, { method: 'PATCH', body: { name: nextName } });
          ws.currentFileName = nextName;
          setFileLabel(ws, nextName);
          toast(`Renamed to “${nextName}”.`);
          loadDriveFiles(true).catch(() => {});
        } catch (err) { handleError(err); }
        return;
      }
      const forceMap = {
        'trigger-ask': 'ask',
        'trigger-drive': 'drive',
        'trigger-device': 'device',
        'trigger-both': 'both',
      };
      ws.nextSaveDest = forceMap[act] || null;
      const triggered = await triggerAppSave(ws, { interactive: true });
      if (!triggered && ws.lastSavedBytes) {
        ws.nextSaveDest = null;
        await runSaveFromApp(ws, {
          name: ws.lastSavedName || ws.currentFileName || 'Untitled',
          bytes: ws.lastSavedBytes,
          _forceDest: forceMap[act] || 'ask',
        });
      }
    });
  });
}

async function triggerAppSave(ws, { interactive = false } = {}) {
  if (!ws?.hostMode) return false;
  const apiObj = ws.iframe?.contentWindow?.[ws.app.id];
  if (apiObj && typeof apiObj.execute === 'function') {
    for (const command of ['file.save', 'doc.save']) {
      try { await apiObj.execute(command, {}); return true; } catch {}
    }
    if (ws.dirty) setSaveState(ws, 'Unsaved changes');
    if (interactive) toast('Now press File → Save (or Ctrl/⌘+S) inside the app to complete your choice.');
    return false;
  }
  ws.autoSave = false;
  if (ws.dirty) setSaveState(ws, 'Unsaved changes');
  toast('Use File → Save or Ctrl/⌘+S inside the app — ArtCraft will route it to Drive or your computer.');
  return false;
}
function scheduleAutoSave(ws) {
  clearTimeout(ws.saveTimer);
  if (!ws.autoSave || !ws.dirty || !ws.hostMode || getSaveDest() !== 'drive') return;
  ws.saveTimer = setTimeout(() => { if (state.workspace === ws && ws.dirty && !ws.saveInFlight && getSaveDest() === 'drive') triggerAppSave(ws); }, 4000);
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
    const hadPending = Boolean(ws.pendingOpen);
    flushPendingOpen(ws);
    if (hadPending || ws.openSeq > 0) setSaveState(ws, 'Opening…');
    else if (ws.currentFileId) setSaveState(ws, 'Ready', '');
    else setSaveState(ws, saveDestBadgeText());
  } else if (kind === 'save') {
    const msg = ws.nextSaveDest ? { ...message, _forceDest: ws.nextSaveDest } : message;
    ws.nextSaveDest = null;
    saveFromApp(ws, msg);
  } else if (kind === 'dirty') {
    ws.dirty = Boolean(message.dirty);
    if (ws.dirty) {
      ws.dirtyRev += 1;
      setSaveState(ws, 'Unsaved changes');
      if (ws.autoSave) scheduleAutoSave(ws);
    } else {
      clearTimeout(ws.saveTimer);
      if (ws.lastState?.kind !== 'saving') setSaveState(ws, ws.currentFileId ? 'No unsaved changes' : 'Ready', ws.currentFileId ? 'saved' : '');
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
  if (!bytes || !target || !appBridge(target)) {
    window.__artcraftHandoff = null;
    toast(`This file belongs to ${target ? target.name : 'another app'}, which doesn't support opening handoffs here.`, 'error');
    return;
  }
  postToApp(ws, { type: `${ws.app.id}:handoff-done`, name, app: target.id });
  window.__artcraftHandoff = { name, bytes };
  navigate(`/workspace/${encodeURIComponent(target.id)}`);
}

async function openDrivePicker(ws) {
  if (!state.me?.authenticated) { navigate(loginPageUrl(currentReturnTo())); return; }
  if (ws.dirty) {
    const ok = await confirmDialog('Open another file?', 'Changes in the current file may not be saved yet. Save it first with Ctrl/⌘+S if needed.', 'Open anyway');
    if (!ok) return;
  }
  try { await loadDriveFiles(true); } catch (error) { handleError(error); return; }
  const files = state.drive.files;
  const body = files.length
    ? `<div class="picker-list">${files.map((file) => {
        const app = file.appId ? appById(file.appId) : null;
        const openable = Boolean(app && appBridge(app));
        const actionLabel = openable ? (app.id === ws.app.id ? 'Open' : `Open in ${app.name}`) : 'Unsupported';
        return `<button class="picker-row" data-pick="${esc(file.id)}" ${openable ? '' : 'disabled'}>${fileIconHtml(file)}<span style="min-width:0;flex:1"><span class="file-name">${esc(file.name)}</span><span class="meta" style="display:block">${esc(app?.name || file.ext || 'File')} · ${fmtBytes(file.size)} · ${fmtDate(file.modifiedTime)}${openable ? '' : ' · no Drive bridge'}</span></span><span class="muted tiny">${esc(actionLabel)}</span></button>`;
      }).join('')}</div>`
    : `<div class="empty"><strong>No files in ArtCraft yet</strong>Save from an app first, or upload from the Google Drive page.</div>`;
  const modal = openModal({ title: 'Open from Google Drive', subtitle: 'Choose a file from the ArtCraft folder in your Drive.', body, wide: true, actions: `<button class="btn" data-close-modal>Cancel</button>` });
  modal.element.querySelectorAll('[data-pick]').forEach((btn) => btn.addEventListener('click', async () => {
    const file = files.find((f) => f.id === btn.dataset.pick);
    if (!file) return;
    modal.close('action');
    const targetApp = file.appId ? appById(file.appId) : null;
    if (targetApp && targetApp.id !== ws.app.id && appBridge(targetApp)) {
      navigate(`/workspace/${encodeURIComponent(targetApp.id)}?file=${encodeURIComponent(file.id)}`);
      return;
    }
    const seq = ++ws.openSeq;
    try {
      setSaveState(ws, 'Opening from Drive…');
      const { bytes, name } = await fetchDriveBytes(file.id);
      if (state.workspace !== ws || ws.openSeq !== seq) return;
      ws.currentFileId = file.id;
      ws.currentFileName = name;
      setFileLabel(ws, name);
      ws.pendingOpen = { name, bytes };
      flushPendingOpen(ws);
    } catch (error) {
      if (state.workspace === ws && ws.openSeq === seq) handleError(error);
    }
  }));
}

/* ---------- router ---------- */
function navigate(path, { replace = false } = {}) {
  if (state.workspace?.hostMode && state.workspace.dirty) {
    if (!window.confirm('This file has unsaved changes. Leave anyway?')) return;
  }
  window.__artcraftHandoff = window.__artcraftHandoff && path.startsWith('/workspace/') ? window.__artcraftHandoff : null;
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  render();
  const hashIndex = path.indexOf('#');
  if (hashIndex >= 0) {
    const id = path.slice(hashIndex + 1);
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }
}
function setPageTitle(title) {
  document.title = title ? `${title} — BrownWorld ArtCraft` : 'BrownWorld ArtCraft — Creative Web Studio in Your Browser';
}
function render() {
  const path = location.pathname;
  if (path.startsWith('/workspace/')) {
    const raw = path.slice('/workspace/'.length).split('/')[0] || '';
    let appId = raw;
    try { appId = decodeURIComponent(raw); } catch {}
    const app = appById(appId);
    setPageTitle(app ? app.name : 'Workspace');
    renderWorkspace(appId);
  } else if (path === '/drive') { setPageTitle('Google Drive'); renderDrive(); }
  else if (path === '/privacy') { setPageTitle('Privacy & Permissions'); renderPrivacy(); }
  else if (path === '/login' || path === '/signin') { setPageTitle('Sign In'); renderLogin(); }
  else { setPageTitle(''); renderHome(); }
}

function handleQueryMessages() {
  const params = new URLSearchParams(location.search);
  let dirtyUrl = false;
  if (params.has('connected')) {
    if (state.me?.authenticated) toast('Google Drive connected. Files you save now go into your Drive.');
    params.delete('connected');
    dirtyUrl = true;
  }
  const onLogin = location.pathname === '/login' || location.pathname === '/signin';
  const code = params.get('google');
  if (code && !onLogin) {
    toast(OAUTH_MESSAGES[code] || OAUTH_MESSAGES.error, 'error');
    params.delete('google');
    dirtyUrl = true;
  }
  if (params.has('expired') && !onLogin) {
    toast('Your Google session ended. Please sign in again.', 'error');
    params.delete('expired');
    dirtyUrl = true;
  }
  if (dirtyUrl) {
    const qs = params.toString();
    history.replaceState({}, '', `${location.pathname}${qs ? '?' + qs : ''}${location.hash}`);
  }
}

function setupProbePoll() {
  clearTimeout(state.probeTimer);
  const g = state.me?.google;
  if (!g?.configured || state.me?.authenticated) return;
  const runProbe = async () => {
    if (document.hidden || state.me?.authenticated || state.probeAttempts >= 8) return;
    state.probeAttempts += 1;
    try {
      const status = await api('/api/google/status', { timeoutMs: 8_000 });
      state.me.google = { ...status, probeChecked: true };
      if (!state.workspace && (location.pathname === '/' || location.pathname === '/drive' || location.pathname === '/login' || location.pathname === '/signin')) {
        if (!status.oauthReady && status.reason === 'redirect_uri_mismatch') render();
      }
      if (status.oauthReady) return;
    } catch {}
    const delay = Math.min(60_000, 12_000 * state.probeAttempts);
    state.probeTimer = setTimeout(runProbe, delay);
  };
  state.probeTimer = setTimeout(runProbe, 2_500);
}

async function init() {
  try {
    const [me, apps] = await Promise.all([api('/api/me'), api('/api/apps')]);
    state.me = me;
    state.apps = apps.apps || [];
    state.appsUpdatedAt = apps.updatedAt || null;
    state.appsSource = apps.source || '';
  } catch (error) {
    root.innerHTML = `<div class="loading-screen"><img class="loading-logo" src="/assets/brand-logo-192.png" alt="BrownWorld ArtCraft" width="52" height="52"><p>Could not reach the BrownWorld ArtCraft server.</p><button class="btn" id="retryBoot">Try again</button></div>`;
    document.getElementById('retryBoot')?.addEventListener('click', () => location.reload());
    return;
  }
  handleQueryMessages();
  bindGlobalEvents();
  render();
  setupProbePoll();
  if (state.me.authenticated && location.pathname !== '/drive' && !location.pathname.startsWith('/workspace/')) {
    loadDriveFiles(false).then(() => {
      if (!state.workspace && location.pathname === '/') renderHome();
    }).catch((error) => {
      if (error?.status === 401) {
        state.me.authenticated = false;
        state.me.user = null;
        state.me.csrfToken = null;
        if (!state.workspace) render();
      }
    });
  }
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
