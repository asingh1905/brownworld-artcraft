import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!(key in process.env)) process.env[key] = value;
  }
}

const keyCache = new WeakMap();

export function getEncryptionKey(config) {
  if (keyCache.has(config)) return keyCache.get(config);
  let key;
  const envKey = process.env.TOKEN_ENCRYPTION_KEY || '';
  if (envKey) {
    key = /^[0-9a-fA-F]{64}$/.test(envKey) ? Buffer.from(envKey, 'hex') : crypto.createHash('sha256').update(envKey).digest();
  } else {
    const file = config.sessionKeyFile;
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf8').trim();
      key = Buffer.from(raw, 'base64');
      if (key.length !== 32) key = crypto.createHash('sha256').update(raw).digest();
    } else {
      key = crypto.randomBytes(32);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, key.toString('base64'), { mode: 0o600 });
      try { fs.chmodSync(file, 0o600); } catch {}
    }
  }
  keyCache.set(config, key);
  return key;
}

export function encryptJSON(config, value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(config), iv);
  const data = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(value), 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${data.toString('base64url')}`;
}

export function decryptJSON(config, text) {
  const [v, iv, tag, data] = String(text || '').split('.');
  if (v !== 'v1' || !iv || !tag || !data) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(config), Buffer.from(iv, 'base64url'));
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
  return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https') || process.env.NODE_ENV === 'production';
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
  loadDotEnv(path.join(ROOT_DIR, '.env'));
  const env = process.env;
  const publicUrl = (overrides.publicUrl || env.PUBLIC_URL || 'https://brownworld-artcraft.duckdns.org').replace(/\/$/, '');
  const config = {
    rootDir: ROOT_DIR,
    publicDir: path.resolve(overrides.publicDir || path.join(ROOT_DIR, 'public')),
    staticDir: path.resolve(overrides.staticDir || env.ARTCRAFT_STATIC_DIR || '/home/ubuntu/artcraft-suite/static'),
    sessionKeyFile: path.resolve(overrides.sessionKeyFile || env.ARTCRAFT_SESSION_KEY_FILE || path.join(ROOT_DIR, 'data', 'session.key')),
    host: overrides.host || env.HOST || '127.0.0.1',
    port: Number(overrides.port ?? env.PORT ?? 4610),
    publicUrl,
    googleClientId: overrides.googleClientId ?? env.GOOGLE_CLIENT_ID ?? '',
    googleClientSecret: overrides.googleClientSecret ?? env.GOOGLE_CLIENT_SECRET ?? '',
    googleRedirectUri: overrides.googleRedirectUri || env.GOOGLE_REDIRECT_URI || `${publicUrl}/auth/google/callback`,
    sessionCookie: overlaps(overrides.sessionCookie, 'artcraft_session'),
    oauthCookie: overlaps(overrides.oauthCookie, 'artcraft_oauth'),
    sessionDays: Number(overrides.sessionDays ?? env.SESSION_DAYS ?? 60),
    maxUploadBytes: Number(overrides.maxUploadBytes ?? env.MAX_UPLOAD_BYTES ?? 268_435_456),
    uploadChunkBytes: Number(overrides.uploadChunkBytes ?? env.UPLOAD_CHUNK_BYTES ?? 8 * 1024 * 1024),
    maxConcurrentUploads: Number(overrides.maxConcurrentUploads ?? env.MAX_CONCURRENT_UPLOADS ?? 4),
    maxQueuedUploads: Number(overrides.maxQueuedUploads ?? env.MAX_QUEUED_UPLOADS ?? 20),
    driveScope: 'https://www.googleapis.com/auth/drive.file',
    ...overrides,
  };
  config.publicUrl = publicUrl;
  if (!config.googleRedirectUri) config.googleRedirectUri = `${publicUrl}/auth/google/callback`;
  return config;
}

function overlaps(value, fallback) { return value || fallback; }
