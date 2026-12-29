import crypto from 'node:crypto';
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
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

const JSON_TIMEOUT = 25_000;
const PROBE_TIMEOUT = 4_000;
const UPLOAD_TIMEOUT = 120_000;
const MAX_CACHE_ENTRIES = 500;
const FOLDER_CACHE_TTL_MS = 30 * 60_000;

const timeout = (ms) => AbortSignal.timeout(ms);

async function readJson(response) {
  const text = await response.text();
  if (!text) return {};
  try { return JSON.parse(text); } catch { return { raw: text }; }
}

function setBounded(map, key, value) {
  if (map.size >= MAX_CACHE_ENTRIES && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function mapDriveStatus(status) {
  if (status === 401 || status === 403 || status === 404 || status === 429) return status;
  return 502;
}

function isValidGoogleUploadUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:' && (u.hostname === 'www.googleapis.com' || u.hostname.endsWith('.googleapis.com'));
  } catch {
    return false;
  }
}

export function createPkcePair() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export class GoogleClient {
  constructor(config, fetchImpl = fetch) {
    this.config = config;
    this.fetch = fetchImpl;
    this.accessCache = new Map();
    this.folderCache = new Map();
    this.inflightRefresh = new Map();
    this.inflightFolder = new Map();
    this.probeCache = null;
    this.inflightProbe = null;
  }

  get configured() {
    return Boolean(this.config.googleClientId && this.config.googleClientSecret);
  }

  _require() {
    if (!this.configured) throw new GoogleError('Google OAuth is not configured on this server.', 503, 'not_configured');
  }

  buildAuthUrl(state, loginHint = '', codeChallenge = '') {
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
    if (codeChallenge) {
      params.set('code_challenge', codeChallenge);
      params.set('code_challenge_method', 'S256');
    }
    return `${AUTH_URL}?${params.toString()}`;
  }

  // Advisory diagnostic only — MUST NEVER block /api/auth/google/start or hide the login button.
  async probeOAuth() {
    if (!this.configured) {
      return { configured: false, oauthReady: false, redirectUri: this.config.googleRedirectUri, reason: 'not_configured' };
    }
    if (this.probeCache && Date.now() < this.probeCache.until) return this.probeCache.value;
    if (this.inflightProbe) return this.inflightProbe;

    this.inflightProbe = (async () => {
      const base = { configured: true, redirectUri: this.config.googleRedirectUri };
      let value = { ...base, oauthReady: true, reason: '' };
      try {
        const params = new URLSearchParams({
          client_id: this.config.googleClientId,
          redirect_uri: this.config.googleRedirectUri,
          response_type: 'code',
          scope: 'openid email',
          state: 'server-probe',
        });
        const response = await this.fetch(`${AUTH_URL}?${params.toString()}`, {
          method: 'GET',
          redirect: 'manual',
          headers: { 'User-Agent': 'ArtCraft-Host/1.0' },
          signal: timeout(PROBE_TIMEOUT),
        });
        const location = response.headers.get('location') || '';
        const parsedLocation = location ? new URL(location, 'https://accounts.google.com') : null;
        if (response.status >= 300 && response.status < 400 && parsedLocation?.pathname.includes('/signin/oauth/error')) {
          const raw = parsedLocation.searchParams.get('authError') || '';
          let decoded = raw;
          try { decoded += ' ' + Buffer.from(raw, 'base64url').toString('utf8'); } catch {}
          if (/redirect_uri_mismatch/i.test(decoded)) value = { ...base, oauthReady: false, reason: 'redirect_uri_mismatch' };
          else if (/invalid_client|OAuth client was not found/i.test(decoded)) value = { ...base, oauthReady: false, reason: 'invalid_client' };
        }
      } catch {
        // Advisory only: transient probe error must NOT block real sign-in attempts
        value = { ...base, oauthReady: true, reason: 'probe_skipped' };
      }
      this.probeCache = { until: Date.now() + 60_000, value };
      return value;
    })();

    try { return await this.inflightProbe; }
    finally { this.inflightProbe = null; }
  }

  async exchangeCode(code, codeVerifier = '') {
    this._require();
    const params = {
      code: String(code || ''),
      client_id: this.config.googleClientId,
      client_secret: this.config.googleClientSecret,
      redirect_uri: this.config.googleRedirectUri,
      grant_type: 'authorization_code',
    };
    if (codeVerifier) params.code_verifier = codeVerifier;
    const response = await this.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
      signal: timeout(JSON_TIMEOUT),
    });
    const data = await readJson(response);
    if (!response.ok || !data.access_token) {
      throw new GoogleError(data.error_description || data.error || 'Google sign-in could not complete.', 502, 'oauth_exchange');
    }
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
    const response = await this.fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: timeout(JSON_TIMEOUT),
    });
    const data = await readJson(response);
    if (!response.ok || !data.access_token) {
      if (data.error === 'invalid_grant') throw new AuthExpiredError();
      throw new GoogleError(data.error_description || data.error || 'Could not refresh Google access.', mapDriveStatus(response.status), 'token_refresh');
    }
    return { token: data.access_token, expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000 };
  }

  async revokeToken(refreshToken) {
    if (!refreshToken) return;
    try {
      await this.fetch(`${REVOKE_URL}?token=${encodeURIComponent(refreshToken)}`, {
        method: 'POST',
        signal: timeout(5_000),
      });
    } catch {}
  }

  async fetchUserInfo(accessToken) {
    const response = await this.fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: timeout(JSON_TIMEOUT),
    });
    const data = await readJson(response);
    if (!response.ok || !data.email) throw new GoogleError('Could not read your Google profile.', 502, 'userinfo');
    return data;
  }

  cacheKey(session) { return session.sub || tokenFingerprint(session.refreshToken); }

  clearUserCache(session) {
    const key = this.cacheKey(session);
    this.accessCache.delete(key);
    this.folderCache.delete(key);
    this.inflightRefresh.delete(key);
    this.inflightFolder.delete(key);
  }

  async accessTokenFor(session, force = false) {
    const key = this.cacheKey(session);
    if (!force) {
      const cached = this.accessCache.get(key);
      if (cached && Date.now() < cached.expiresAt - 30_000) return cached.token;
    }
    if (this.inflightRefresh.has(key)) return this.inflightRefresh.get(key);
    const p = this.refreshAccess(session.refreshToken)
      .then((fresh) => {
        setBounded(this.accessCache, key, fresh);
        return fresh.token;
      })
      .finally(() => { this.inflightRefresh.delete(key); });
    this.inflightRefresh.set(key, p);
    return p;
  }

  async withAccess(session, fn) {
    let token = await this.accessTokenFor(session);
    try {
      return await fn(token);
    } catch (error) {
      if (error instanceof GoogleError && error.status === 401 && !(error instanceof AuthExpiredError)) {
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
      throw new GoogleError(message, mapDriveStatus(response.status), 'drive_error');
    }
    return data;
  }

  async ensureFolder(session, { forceRefresh = false } = {}) {
    const key = this.cacheKey(session);
    if (!forceRefresh) {
      const cached = this.folderCache.get(key);
      if (cached && Date.now() < cached.until) return cached.id;
    }
    if (this.inflightFolder.has(key)) return this.inflightFolder.get(key);

    const p = this.withAccess(session, async (token) => {
      const q = "name = 'ArtCraft' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false";
      const found = await this.driveRequest(token, `${DRIVE_API}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name,webViewLink)')}&pageSize=10`);
      let folder = found.files?.[0];
      if (!folder) {
        folder = await this.driveRequest(token, DRIVE_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'ArtCraft', mimeType: 'application/vnd.google-apps.folder' }),
        });
      }
      setBounded(this.folderCache, key, { id: folder.id, until: Date.now() + FOLDER_CACHE_TTL_MS });
      return folder.id;
    }).finally(() => { this.inflightFolder.delete(key); });

    this.inflightFolder.set(key, p);
    return p;
  }

  fileFields() {
    return 'id,name,mimeType,size,modifiedTime,createdTime,webViewLink,trashed';
  }

  async listFiles(session, { pageToken = '' } = {}) {
    const folderId = await this.ensureFolder(session);
    const run = async (fid) => this.withAccess(session, async (token) => {
      const q = `'${fid}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`;
      const fields = `nextPageToken,files(${this.fileFields()})`;
      const files = [];
      let cursor = pageToken || '';
      let truncated = false;
      for (let page = 0; page < 5; page += 1) {
        const url = `${DRIVE_API}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}&orderBy=${encodeURIComponent('modifiedTime desc')}&pageSize=200${cursor ? `&pageToken=${encodeURIComponent(cursor)}` : ''}`;
        const data = await this.driveRequest(token, url);
        files.push(...(data.files || []));
        cursor = data.nextPageToken || '';
        if (!cursor) break;
        if (page === 4 && cursor) truncated = true;
      }
      return { folderId: fid, files, nextPageToken: cursor || null, truncated };
    });

    try {
      return await run(folderId);
    } catch (error) {
      if (error instanceof GoogleError && error.status === 404) {
        const freshFolder = await this.ensureFolder(session, { forceRefresh: true });
        return run(freshFolder);
      }
      throw error;
    }
  }

  async fileMeta(session, fileId) {
    return this.withAccess(session, (token) =>
      this.driveRequest(token, `${DRIVE_API}/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(this.fileFields())}`)
    );
  }

  async download(session, fileId, { signal = null } = {}) {
    return this.withAccess(session, async (token) => {
      const response = await this.fetch(`${DRIVE_API}/${encodeURIComponent(fileId)}?alt=media`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: signal || timeout(UPLOAD_TIMEOUT),
      });
      if (!response.ok) {
        const data = await readJson(response);
        throw new GoogleError(data.error?.message || 'Could not download that Drive file.', mapDriveStatus(response.status), 'drive_download');
      }
      return response;
    });
  }

  async saveStream(session, { name, mime = 'application/octet-stream', total, driveId = null, body, signal = null }) {
    const folderId = await this.ensureFolder(session);
    const fields = encodeURIComponent(this.fileFields());

    const startUpload = async (token) => {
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
        signal: signal || timeout(JSON_TIMEOUT),
      });
      if (!init.ok) {
        const data = await readJson(init);
        throw new GoogleError(data.error?.message || 'Could not start the Google Drive upload.', mapDriveStatus(init.status), 'drive_upload');
      }
      const sessionUrl = init.headers.get('location');
      if (!sessionUrl || !isValidGoogleUploadUrl(sessionUrl)) {
        throw new GoogleError('Google Drive returned an invalid upload session.', 502, 'drive_upload');
      }
      await init.arrayBuffer().catch(() => {});
      return { sessionUrl, token };
    };

    const { sessionUrl, token } = await this.withAccess(session, startUpload);

    const rawChunk = Math.max(262_144, Number(this.config.uploadChunkBytes) || 8 * 1024 * 1024);
    const chunkSize = Math.floor(rawChunk / 262_144) * 262_144;
    let sent = 0;
    let buffered = [];
    let bufferedBytes = 0;
    let completed = null;

    const sendChunk = async (chunk) => {
      if (!chunk.length) return;
      let offset = 0;
      while (offset < chunk.length) {
        const slice = chunk.subarray(offset);
        const start = sent;
        const end = sent + slice.length - 1;
        const response = await this.fetch(sessionUrl, {
          method: 'PUT',
          headers: { 'Content-Length': String(slice.length), 'Content-Range': `bytes ${start}-${end}/${total}` },
          body: slice,
          redirect: 'manual',
          signal: signal || timeout(UPLOAD_TIMEOUT),
        });
        if (response.status === 308) {
          const range = response.headers.get('range') || '';
          const match = /bytes=0-(\d+)/.exec(range);
          const committedEnd = match ? Number(match[1]) : end;
          const newSent = committedEnd + 1;
          const advanced = Math.max(0, newSent - sent);
          await response.arrayBuffer().catch(() => {});
          if (advanced === 0) throw new GoogleError('Google Drive stalled during upload.', 502, 'drive_upload');
          sent = newSent;
          offset += advanced;
          continue;
        }
        if (response.status === 200 || response.status === 201) {
          sent = end + 1;
          completed = response;
          return;
        }
        const data = await readJson(response);
        throw new GoogleError(data.error?.message || `Google Drive upload failed (${response.status}).`, mapDriveStatus(response.status), 'drive_upload');
      }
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

  // Moves file to Google Drive Trash (matches UI confirmation dialog — never permanently destroys user files!).
  async deleteFile(session, fileId) {
    return this.withAccess(session, async (token) => {
      const response = await this.fetch(`${DRIVE_API}/${encodeURIComponent(fileId)}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
        signal: timeout(JSON_TIMEOUT),
      });
      if (!response.ok && response.status !== 404) {
        const data = await readJson(response);
        throw new GoogleError(data.error?.message || 'Could not move that Drive file to Trash.', mapDriveStatus(response.status), 'drive_delete');
      }
      return true;
    });
  }

  async renameFile(session, fileId, name) {
    return this.withAccess(session, (token) =>
      this.driveRequest(token, `${DRIVE_API}/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(this.fileFields())}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: this.safeName(name) }),
      })
    );
  }
}
