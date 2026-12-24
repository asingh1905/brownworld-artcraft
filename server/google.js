import { tokenFingerprint } from './session.js';

export class GoogleError extends Error {
  constructor(message, status = 502, code = 'google_error') {
    super(message);
    this.name = 'GoogleError';
    this.status = status;
    this.code = code;
  }
}

export class AuthExpiredError extends GoogleError {
  constructor(message = 'Your Google session has expired. Please sign in again.') {
    super(message, 401, 'auth_expired');
    this.name = 'AuthExpiredError';
  }
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

async function readJson(response) {
  const text = await response.text();
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { raw: text }; }
}

export class GoogleClient {
  constructor(config, fetchImpl = fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this.accessCache = new Map();
    this.folderCache = new Map();
    this.probeCache = null;
  }

  get configured() {
    return Boolean(this.config.googleClientId && this.config.googleClientSecret);
  }

  _require() {
    if (!this.configured) throw new GoogleError('Google OAuth is not configured on this server.', 503, 'not_configured');
  }

  buildAuthUrl(state, loginHint = '') {
    this._require();
    const params = new URLSearchParams({
      client_id: this.config.googleClientId,
      redirect_uri: this.config.googleRedirectUri,
      response_type: 'code',
      scope: `openid email profile ${this.config.driveScope}`,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
    });
    if (loginHint) params.set('login_hint', loginHint);
    return `${AUTH_URL}?${params.toString()}`;
  }

  async probeOAuth() {
    if (!this.configured) {
      return { configured: false, oauthReady: false, redirectUri: this.config.googleRedirectUri, reason: 'not_configured' };
    }
    if (this.probeCache && Date.now() < this.probeCache.until) return this.probeCache.value;
    const base = { configured: true, redirectUri: this.config.googleRedirectUri };
    let value = { ...base, oauthReady: false, reason: 'probe_failed' };
    try {
      const params = new URLSearchParams({
        client_id: this.config.googleClientId,
        redirect_uri: this.config.googleRedirectUri,
        response_type: 'code',
        scope: 'openid email',
        state: 'server-probe',
      });
      const response = await this.fetch(`${AUTH_URL}?${params.toString()}`, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': 'ArtCraft-Host/1.0' } });
      const location = response.headers.get('location') || '';
      const parsedLocation = location ? new URL(location, 'https://accounts.google.com') : null;
      const errorText = (() => {
        if (!parsedLocation) return '';
        const raw = parsedLocation.searchParams.get('authError') || '';
        let decoded = raw;
        try { decoded += ' ' + Buffer.from(raw, 'base64url').toString('utf8'); } catch {}
        return decoded;
      })();
      const isErrorPage = Boolean(parsedLocation && parsedLocation.pathname.includes('/signin/oauth/error'));
      const mismatchInError = /redirect_uri_mismatch/i.test(errorText);
      const invalidClient = /invalid_client|OAuth client was not found/i.test(errorText);
      if (response.status === 200) {
        const body = await response.text();
        const mismatch = /redirect_uri_mismatch/i.test(body) || /OAuth client was not found/i.test(body);
        value = mismatch
          ? { ...base, oauthReady: false, reason: /OAuth client was not found/i.test(body) ? 'invalid_client' : 'redirect_uri_mismatch' }
          : { ...base, oauthReady: true, reason: '' };
      } else if (response.status >= 300 && response.status < 400) {
        if (isErrorPage) {
          value = { ...base, oauthReady: false, reason: mismatchInError ? 'redirect_uri_mismatch' : invalidClient ? 'invalid_client' : 'oauth_error' };
        } else {
          value = { ...base, oauthReady: true, reason: '' };
        }
      }
    } catch {
      value = { ...base, oauthReady: false, reason: 'network' };
    }
    this.probeCache = { until: Date.now() + 30_000, value };
    return value;
  }

  async exchangeCode(code) {
    this._require();
    const body = new URLSearchParams({
      code: String(code || ''),
      client_id: this.config.googleClientId,
      client_secret: this.config.googleClientSecret,
      redirect_uri: this.config.googleRedirectUri,
      grant_type: 'authorization_code',
    });
    const response = await this.fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    const data = await readJson(response);
    if (!response.ok || !data.access_token) throw new GoogleError(data.error_description || data.error || 'Google sign-in could not complete.', 502, 'oauth_exchange');
    return data;
  }

  async refreshAccess(refreshToken) {
    this._require();
    const body = new URLSearchParams({
      refresh_token: refreshToken,
      client_id: this.config.googleClientId,
      client_secret: this.config.googleClientSecret,
      grant_type: 'refresh_token',
    });
    const response = await this.fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    const data = await readJson(response);
    if (!response.ok || !data.access_token) {
      if (data.error === 'invalid_grant') throw new AuthExpiredError();
      throw new GoogleError(data.error_description || data.error || 'Could not refresh Google access.', 502, 'token_refresh');
    }
    return { token: data.access_token, expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000 };
  }

  async fetchUserInfo(accessToken) {
    const response = await this.fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
    const data = await readJson(response);
    if (!response.ok || !data.email) throw new GoogleError('Could not read your Google profile.', 502, 'userinfo');
    return data;
  }

  cacheKey(session) { return session.sub || tokenFingerprint(session.refreshToken); }

  async accessTokenFor(session, force = false) {
    const key = this.cacheKey(session);
    if (!force) {
      const cached = this.accessCache.get(key);
      if (cached && Date.now() < cached.expiresAt - 30_000) return cached.token;
    }
    const fresh = await this.refreshAccess(session.refreshToken);
    this.accessCache.set(key, fresh);
    return fresh.token;
  }

  async withAccess(session, fn) {
    let token = await this.accessTokenFor(session);
    try {
      return await fn(token);
    } catch (error) {
      if (error instanceof GoogleError && error.status === 401) {
        token = await this.accessTokenFor(session, true);
        return fn(token);
      }
      throw error;
    }
  }

  async driveRequest(token, url, options = {}) {
    const headers = { Authorization: `Bearer ${token}`, ...(options.headers || {}) };
    const response = await this.fetch(url, { ...options, headers });
    const data = await readJson(response);
    if (!response.ok) {
      const message = data.error?.message || data.error_description || data.error || `Google Drive request failed (${response.status}).`;
      throw new GoogleError(message, response.status === 401 ? 401 : 502, 'drive_error');
    }
    return data;
  }

  async ensureFolder(session) {
    const key = this.cacheKey(session);
    if (this.folderCache.has(key)) return this.folderCache.get(key);
    return this.withAccess(session, async (token) => {
      const q = "name = 'ArtCraft' and mimeType = 'application/vnd.google-apps.folder' and trashed = false";
      const found = await this.driveRequest(token, `${DRIVE_API}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name,webViewLink)')}&pageSize=10`);
      let folder = found.files?.[0];
      if (!folder) {
        folder = await this.driveRequest(token, DRIVE_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'ArtCraft', mimeType: 'application/vnd.google-apps.folder' }),
        });
      }
      this.folderCache.set(key, folder.id);
      return folder.id;
    });
  }

  fileFields() {
    return 'id,name,mimeType,size,modifiedTime,createdTime,webViewLink,trashed';
  }

  async listFiles(session) {
    const folderId = await this.ensureFolder(session);
    return this.withAccess(session, async (token) => {
      const q = `'${folderId}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`;
      const fields = `nextPageToken,files(${this.fileFields()})`;
      const files = [];
      let pageToken = '';
      for (let page = 0; page < 5; page += 1) {
        const url = `${DRIVE_API}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}&orderBy=${encodeURIComponent('modifiedTime desc')}&pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
        const data = await this.driveRequest(token, url);
        files.push(...(data.files || []));
        if (!data.nextPageToken) break;
        pageToken = data.nextPageToken;
      }
      return { folderId, files };
    });
  }

  async fileMeta(session, fileId) {
    return this.withAccess(session, (token) => this.driveRequest(token, `${DRIVE_API}/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(this.fileFields())}`));
  }

  async download(session, fileId) {
    return this.withAccess(session, async (token) => {
      const response = await this.fetch(`${DRIVE_API}/${encodeURIComponent(fileId)}?alt=media`, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) {
        const data = await readJson(response);
        throw new GoogleError(data.error?.message || 'Could not download that Drive file.', response.status === 404 ? 404 : 502, 'drive_download');
      }
      return response;
    });
  }

  async saveFile(session, { name, mime = 'application/octet-stream', bytes, driveId = null }) {
    const folderId = await this.ensureFolder(session);
    return this.withAccess(session, async (token) => {
      let id = driveId;
      if (id) {
        // Update bytes of an existing file without changing its Drive identity.
        const response = await this.fetch(`${DRIVE_UPLOAD}/${encodeURIComponent(id)}?uploadType=media`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': mime },
          body: bytes,
        });
        if (!response.ok) {
          const data = await readJson(response);
          throw new GoogleError(data.error?.message || 'Could not update Google Drive file.', 502, 'drive_update');
        }
        const meta = await this.driveRequest(token, `${DRIVE_API}/${encodeURIComponent(id)}?fields=${encodeURIComponent(this.fileFields())}`);
        return meta;
      }
      const created = await this.driveRequest(token, DRIVE_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: this.safeName(name), parents: [folderId], mimeType: mime }),
      });
      id = created.id;
      const response = await this.fetch(`${DRIVE_UPLOAD}/${encodeURIComponent(id)}?uploadType=media`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': mime },
        body: bytes,
      });
      if (!response.ok) {
        const data = await readJson(response);
        throw new GoogleError(data.error?.message || 'Could not upload bytes to Google Drive.', 502, 'drive_upload');
      }
      return this.driveRequest(token, `${DRIVE_API}/${encodeURIComponent(id)}?fields=${encodeURIComponent(this.fileFields())}`);
    });
  }

  safeName(name) {
    const cleaned = String(name || 'Untitled').replace(/[\\/:*?"<>|\r\n\0]/g, '_').trim().slice(0, 180);
    return cleaned || 'Untitled';
  }

  async deleteFile(session, fileId) {
    return this.withAccess(session, async (token) => {
      const response = await this.fetch(`${DRIVE_API}/${encodeURIComponent(fileId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok && response.status !== 404) {
        const data = await readJson(response);
        throw new GoogleError(data.error?.message || 'Could not delete that Drive file.', 502, 'drive_delete');
      }
      return true;
    });
  }

  async renameFile(session, fileId, name) {
    return this.withAccess(session, (token) => this.driveRequest(token, `${DRIVE_API}/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(this.fileFields())}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: this.safeName(name) }),
    }));
  }
}
