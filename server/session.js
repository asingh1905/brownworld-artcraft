import crypto from 'node:crypto';
import { decryptJSON, encryptJSON, parseCookies, setCookie, clearCookie, getEncryptionKey } from './config.js';

export function createSession({ user, tokens, existing = null }) {
  return {
    sid: existing?.sid || crypto.randomBytes(16).toString('hex'),
    sub: user.sub || user.email,
    email: user.email,
    name: user.name || user.email.split('@')[0],
    refreshToken: tokens.refresh_token || existing?.refreshToken || '',
    csrf: existing?.csrf || crypto.randomBytes(24).toString('base64url'),
    createdAt: existing?.createdAt || Date.now(),
  };
}

export function readSession(req, config) {
  const raw = parseCookies(req)[config.sessionCookie];
  if (!raw) return null;
  const session = decryptJSON(config, raw);
  if (!session || !session.sub || !session.refreshToken) return null;
  return session;
}

export function writeSession(res, req, config, session) {
  const maxAge = config.sessionDays * 86_400_000;
  setCookie(res, req, config.sessionCookie, encryptJSON(config, session), maxAge);
}

export function clearSession(res, req, config) {
  clearCookie(res, req, config.sessionCookie);
}

export function setOAuthState(res, req, config, state) {
  setCookie(res, req, config.oauthCookie, encryptJSON(config, { state, iat: Date.now() }), 10 * 60_000);
}

export function readOAuthState(req, config) {
  const raw = parseCookies(req)[config.oauthCookie];
  if (!raw) return null;
  const value = decryptJSON(config, raw);
  if (!value || !value.state || Date.now() - value.iat > 10 * 60_000) return null;
  return value;
}

export function clearOAuthState(res, req, config) {
  clearCookie(res, req, config.oauthCookie);
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

export function tokenFingerprint(refreshToken) {
  return crypto.createHash('sha256').update(String(refreshToken || '')).digest('hex');
}

export { getEncryptionKey };
