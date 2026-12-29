import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function stripInlineComment(value) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trim();
    }
  }
  return value.trim();
}

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    const key = trimmed.slice(0, index).trim();
    if (!key) continue;
    let value = stripInlineComment(trimmed.slice(index + 1));
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

function parsePositiveInt(raw, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(String(raw).trim());
  if (!Number.isFinite(n) || n < min) return fallback;
  return Math.min(max, Math.floor(n));
}

const keyCache = new WeakMap();

export function getEncryptionKey(config, { createIfMissing = false } = {}) {
  if (keyCache.has(config)) return keyCache.get(config);
  let key;
  const envKey = String(process.env.TOKEN_ENCRYPTION_KEY || '').trim();
  if (envKey) {
    if (/^[0-9a-fA-F]{64}$/.test(envKey)) {
      key = Buffer.from(envKey, 'hex');
    } else if (envKey.length >= 32) {
      key = crypto.createHash('sha256').update(envKey).digest();
    } else {
      throw new Error('TOKEN_ENCRYPTION_KEY must be 64 hex chars (or at least 32 characters).');
    }
  } else {
    const file = config.sessionKeyFile;
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf8').trim();
      key = Buffer.from(raw, 'base64');
      if (key.length !== 32) key = crypto.createHash('sha256').update(raw).digest();
    } else if (createIfMissing) {
      key = crypto.randomBytes(32);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      try {
        fs.writeFileSync(file, key.toString('base64'), { mode: 0o600, flag: 'wx' });
      } catch (err) {
        if (err?.code === 'EEXIST') {
          const raw = fs.readFileSync(file, 'utf8').trim();
          key = Buffer.from(raw, 'base64');
          if (key.length !== 32) key = crypto.createHash('sha256').update(raw).digest();
        } else {
          throw err;
        }
      }
      try { fs.chmodSync(file, 0o600); } catch {}
    } else {
      return null;
    }
  }
  keyCache.set(config, key);
  return key;
}

export function encryptJSON(config, value) {
  const key = getEncryptionKey(config, { createIfMissing: true });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(value), 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${data.toString('base64url')}`;
}

export function decryptJSON(config, text) {
  const [v, iv, tag, data] = String(text || '').split('.');
  if (v !== 'v1' || !iv || !tag || !data) return null;
  const key = getEncryptionKey(config, { createIfMissing: false });
  if (!key) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    const out = Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]);
    return JSON.parse(out.toString('utf8'));
  } catch { return null; }
}

export function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    try { out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim()); } catch {}
  }
  return out;
}

export function isSecureRequest(req) {
  if (req?.secure) return true;
  const fwd = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (fwd === 'https') return true;
  return false;
}

export function setCookie(res, req, name, value, maxAgeMs = null) {
  res.cookie(name, value, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req),
    path: '/',
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
  });
}

export function clearCookie(res, req, name) {
  res.clearCookie(name, { httpOnly: true, sameSite: 'lax', secure: isSecureRequest(req), path: '/' });
}

export function createConfig(overrides = {}) {
  const rootDir = path.resolve(overrides.rootDir || ROOT_DIR);
  loadDotEnv(path.join(rootDir, '.env'));
  const env = process.env;
  const publicUrl = (overrides.publicUrl || env.PUBLIC_URL || 'https://brownworld-artcraft.duckdns.org').replace(/\/$/, '');
  const rawChunk = parsePositiveInt(overrides.uploadChunkBytes ?? env.UPLOAD_CHUNK_BYTES, 8 * 1024 * 1024, 262_144, 64 * 1024 * 1024);
  const uploadChunkBytes = Math.max(262_144, Math.floor(rawChunk / 262_144) * 262_144);

  const config = {
    rootDir,
    publicDir: path.resolve(overrides.publicDir || path.join(rootDir, 'public')),
    staticDir: path.resolve(overrides.staticDir || env.ARTCRAFT_STATIC_DIR || '/home/ubuntu/artcraft-suite/static'),
    sessionKeyFile: path.resolve(overrides.sessionKeyFile || env.ARTCRAFT_SESSION_KEY_FILE || path.join(ROOT_DIR, 'data', 'session.key')),
    host: overrides.host || env.HOST || '127.0.0.1',
    port: parsePositiveInt(overrides.port ?? env.PORT, 4610, 1, 65535),
    publicUrl,
    googleClientId: String(overrides.googleClientId ?? env.GOOGLE_CLIENT_ID ?? '').trim(),
    googleClientSecret: String(overrides.googleClientSecret ?? env.GOOGLE_CLIENT_SECRET ?? '').trim(),
    googleRedirectUri: String(overrides.googleRedirectUri || env.GOOGLE_REDIRECT_URI || `${publicUrl}/auth/google/callback`).trim(),
    sessionCookie: overrides.sessionCookie || 'artcraft_session',
    oauthCookie: overrides.oauthCookie || 'artcraft_oauth',
    sessionDays: parsePositiveInt(overrides.sessionDays ?? env.SESSION_DAYS, 60, 1, 365),
    maxUploadBytes: parsePositiveInt(overrides.maxUploadBytes ?? env.MAX_UPLOAD_BYTES, 268_435_456, 1024, 2 * 1024 * 1024 * 1024),
    uploadChunkBytes,
    maxConcurrentUploads: parsePositiveInt(overrides.maxConcurrentUploads ?? env.MAX_CONCURRENT_UPLOADS, 4, 1, 32),
    maxQueuedUploads: parsePositiveInt(overrides.maxQueuedUploads ?? env.MAX_QUEUED_UPLOADS, 20, 1, 200),
    driveScope: 'https://www.googleapis.com/auth/drive.file',
    ...overrides,
  };
  config.publicUrl = publicUrl;
  config.uploadChunkBytes = uploadChunkBytes;
  if (!config.googleRedirectUri) config.googleRedirectUri = `${publicUrl}/auth/google/callback`;
  // Ensure encryption key is initialized at startup (never lazily inside decryptJSON)
  getEncryptionKey(config, { createIfMissing: true });
  return config;
}
