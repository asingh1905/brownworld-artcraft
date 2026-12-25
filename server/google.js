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

const JSON_TIMEOUT = 30_000;
const UPLOAD_TIMEOUT = 120_000;
const timeout = (ms) => AbortSignal.timeout(ms);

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
      const response = await this.fetch(`${AUTH_URL}?${params.toString()}`, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': 'ArtCraft-Host/1.0' }, signal: timeout(JSON_TIMEOUT) });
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
    const response = await this.fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: timeout(JSON_TIMEOUT) });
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
    const response = await this.fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: timeout(JSON_TIMEOUT) });
    const data = await readJson(response);
    if (!response.ok || !data.access_token) {
      if (data.error === 'invalid_grant') throw new AuthExpiredError();
      throw new GoogleError(data.error_description || data.error || 'Could not refresh Google access.', 502, 'token_refresh');
    }
    return { token: data.access_token, expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000 };
  }

  async fetchUserInfo(accessToken) {
    const response = await this.fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` }, signal: timeout(JSON_TIMEOUT) });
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
    const response = await this.fetch(url, { ...options, headers, signal: options.signal || timeout(JSON_TIMEOUT) });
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

  async download(session, fileId, { signal = null } = {}) {
    return this.withAccess(session, async (token) => {
      const response = await this.fetch(`${DRIVE_API}/${encodeURIComponent(fileId)}?alt=media`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: signal || timeout(UPLOAD_TIMEOUT),
      });
      if (!response.ok) {
        const data = await readJson(response);
        throw new GoogleError(data.error?.message || 'Could not download that Drive file.', response.status === 404 ? 404 : 502, 'drive_download');
      }
      return response;
    });
  }

  // Streams the incoming request straight to Google Drive with the resumable protocol.
  // Memory stays bounded to one chunk per active save; the full file never sits in RAM.
  async saveStream(session, { name, mime = 'application/octet-stream', total, driveId = null, body }) {
    const folderId = await this.ensureFolder(session);
    const token = await this.accessTokenFor(session);
    const fields = encodeURIComponent(this.fileFields());
    const baseHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mime,
      'X-Upload-Content-Length': String(total),
    };
    const initUrl = driveId
      ? `${DRIVE_UPLOAD}/${encodeURIComponent(driveId)}?uploadType=resumable&fields=${fields}`
      : `${DRIVE_UPLOAD}?uploadType=resumable&fields=${fields}`;
    const initBody = driveId
      ? { name: this.safeName(name), mimeType: mime }
      : { name: this.safeName(name), parents: [folderId], mimeType: mime };
    const init = await this.fetch(initUrl, {
      method: driveId ? 'PATCH' : 'POST',
      headers: baseHeaders,
      body: JSON.stringify(initBody),
      signal: timeout(JSON_TIMEOUT),
    });
    if (!init.ok) {
      const data = await readJson(init);
      throw new GoogleError(data.error?.message || 'Could not start the Google Drive upload.', init.status === 401 ? 401 : 502, 'drive_upload');
    }
    const sessionUrl = init.headers.get('location');
    if (!sessionUrl) throw new GoogleError('Google Drive did not return an upload session.', 502, 'drive_upload');
    await init.arrayBuffer().catch(() => {});

    const chunkSize = Math.max(1, Number(this.config.uploadChunkBytes) || 8 * 1024 * 1024);
    let sent = 0;
    let buffered = [];
    let bufferedBytes = 0;
    let completed = null;

    const sendChunk = async (chunk) => {
      if (!chunk.length) return;
      const start = sent;
      const end = sent + chunk.length - 1;
      sent += chunk.length;
      const response = await this.fetch(sessionUrl, {
        method: 'PUT',
        headers: { 'Content-Length': String(chunk.length), 'Content-Range': `bytes ${start}-${end}/${total}` },
        body: chunk,
        redirect: 'manual',
        signal: timeout(UPLOAD_TIMEOUT),
      });
      if (response.status === 308) {
        await response.arrayBuffer().catch(() => {});
        return;
      }
      if (response.status === 200 || response.status === 201) {
        completed = response;
        return;
      }
      const data = await readJson(response);
      throw new GoogleError(data.error?.message || `Google Drive upload failed (${response.status}).`, response.status === 401 ? 401 : 502, 'drive_upload');
    };

    try {
      for await (const part of body) {
        const buf = Buffer.isBuffer(part) ? part : Buffer.from(part);
        if (sent + bufferedBytes + buf.length > total) {
          throw Object.assign(new Error('Upload exceeded Content-Length.'), { status: 400 });
        }
        buffered.push(buf);
        bufferedBytes += buf.length;
        if (bufferedBytes >= chunkSize) {
          let merged = Buffer.concat(buffered, bufferedBytes);
          buffered = [];
          bufferedBytes = 0;
          while (merged.length >= chunkSize) {
            const piece = merged.subarray(0, chunkSize);
            merged = merged.subarray(chunkSize);
            await sendChunk(Buffer.from(piece));
          }
          if (merged.length > 0) {
            buffered.push(merged);
            bufferedBytes = merged.length;
          }
        }
      }
      if (sent + bufferedBytes < total) {
        throw Object.assign(new Error('Upload ended before Content-Length bytes were received.'), { status: 400 });
      }
      if (bufferedBytes > 0) {
        const merged = Buffer.concat(buffered, bufferedBytes);
        buffered = [];
        bufferedBytes = 0;
        await sendChunk(merged);
      }
      if (sent !== total) throw Object.assign(new Error('Upload size did not match Content-Length.'), { status: 400 });
      if (!completed) throw new GoogleError('Google Drive did not confirm the upload.', 502, 'drive_upload');
      let meta = null;
      try { meta = await completed.json(); } catch {}
      const id = meta?.id || driveId;
      if (!id) throw new GoogleError('Google Drive upload did not return a file id.', 502, 'drive_upload');
      if (!meta || !meta.name) {
        meta = await this.driveRequest(token, `${DRIVE_API}/${encodeURIComponent(id)}?fields=${fields}`);
      }
      return meta;
    } catch (error) {
      if (error instanceof AuthExpiredError || error instanceof GoogleError) throw error;
      if (error?.status === 400) throw error;
      throw new GoogleError('The upload was interrupted or Google Drive rejected it. Please try again.', 400, 'upload_interrupted');
    }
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
