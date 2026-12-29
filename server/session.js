import crypto from 'node:crypto';
import { decryptJSON, encryptJSON, parseCookies, setCookie, clearCookie, getEncryptionKey } from './config.js';

const OAUTH_TTL_MS = 10 * 60_000;
const MAX_PENDING_OAUTH = 6;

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
  const maxAgeMs = Number(config.sessionDays || 60) * 86_400_000;
  if (!session.createdAt || Date.now() - Number(session.createdAt) > maxAgeMs) return null;
  return session;
}

export function writeSession(res, req, config, session) {
  const maxAge = Number(config.sessionDays || 60) * 86_400_000;
  setCookie(res, req, config.sessionCookie, encryptJSON(config, session), maxAge);
}

export function clearSession(res, req, config) {
  clearCookie(res, req, config.sessionCookie);
}

function readOAuthStatesMap(req, config) {
  const raw = parseCookies(req)[config.oauthCookie];
  if (!raw) return {};
  const decoded = decryptJSON(config, raw);
  if (!decoded || typeof decoded !== 'object') return {};
  const now = Date.now();
  const out = {};
  // Support legacy single-state format AND multi-tab map format
  if (typeof decoded.state === 'string' && decoded.iat && now - decoded.iat <= OAUTH_TTL_MS) {
    out[decoded.state] = { iat: decoded.iat, verifier: decoded.verifier || '', returnTo: decoded.returnTo || '/' };
    return out;
  }
  const map = decoded.states && typeof decoded.states === 'object' ? decoded.states : {};
  for (const [k, v] of Object.entries(map)) {
    if (v && typeof v === 'object' && v.iat && now - v.iat <= OAUTH_TTL_MS) {
      out[k] = { iat: v.iat, verifier: String(v.verifier || ''), returnTo: String(v.returnTo || '/') };
    }
  }
  return out;
}

export function setOAuthState(res, req, config, state, { verifier = '', returnTo = '/' } = {}) {
  const states = readOAuthStatesMap(req, config);
  states[state] = { iat: Date.now(), verifier, returnTo };
  const sorted = Object.entries(states).sort((a, b) => b[1].iat - a[1].iat).slice(0, MAX_PENDING_OAUTH);
  setCookie(res, req, config.oauthCookie, encryptJSON(config, { states: Object.fromEntries(sorted) }), OAUTH_TTL_MS);
}

export function consumeOAuthState(res, req, config, state) {
  const states = readOAuthStatesMap(req, config);
  if (!state || !Object.prototype.hasOwnProperty.call(states, state)) {
    return null;
  }
  const entry = states[state];
  delete states[state];
  if (Object.keys(states).length > 0) {
    setCookie(res, req, config.oauthCookie, encryptJSON(config, { states }), OAUTH_TTL_MS);
  } else {
    clearCookie(res, req, config.oauthCookie);
  }
  return entry;
}

export function readOAuthState(req, config) {
  const states = readOAuthStatesMap(req, config);
  const first = Object.entries(states)[0];
  return first ? { state: first[0], ...first[1] } : null;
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
