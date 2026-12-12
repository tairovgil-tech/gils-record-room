// Owner authentication: one password (ADMIN_PASSWORD) -> signed, HttpOnly session cookie.
// Nothing secret is ever sent to the browser. Changing ADMIN_PASSWORD or SESSION_SECRET logs out every session.
import crypto from 'node:crypto';
import { getStore, KEYS } from './store.js';
import { clientIp, isHttps, fail } from './http.js';

const SESSION_DAYS = 14;
const MAX_FAILS_PER_IP = 5;
const MAX_FAILS_GLOBAL = 30;
const FAIL_WINDOW_SEC = 15 * 60;

const env = (k) => (process.env[k] || '');

export function authConfig() {
  const password = env('ADMIN_PASSWORD');
  const secret = env('SESSION_SECRET');
  return {
    passwordSet: password.length >= 10,
    secretSet: secret.length >= 32,
    ready: password.length >= 10 && secret.length >= 32,
  };
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const hmac = (data) => crypto.createHmac('sha256', env('SESSION_SECRET')).update(data).digest();
// Binds sessions to the current password without revealing anything about it.
const passwordTag = () => b64u(hmac('pw:' + env('ADMIN_PASSWORD'))).slice(0, 22);

function cookieName(req) { return isHttps(req) ? '__Host-rr_session' : 'rr_session'; }

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sign(payload) {
  const body = b64u(JSON.stringify(payload));
  return body + '.' + b64u(hmac(body));
}

function verify(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = hmac(body);
  let given;
  try { given = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (!p || typeof p.exp !== 'number' || p.exp < Date.now()) return null;
  if (p.pw !== passwordTag()) return null;
  return p;
}

export function getSession(req) {
  if (!authConfig().ready) return null;
  const c = parseCookies(req);
  return verify(c['__Host-rr_session'] || c['rr_session']);
}

function setCookie(req, res, value, maxAgeSec) {
  const secure = isHttps(req);
  const parts = [`${cookieName(req)}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSec}`];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSession(req, res) { setCookie(req, res, '', 0); }

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** Returns { ok } or { ok:false, status, error }. */
export async function attemptLogin(req, res, password) {
  const cfg = authConfig();
  if (!cfg.ready) return { ok: false, status: 503, error: 'Owner login is not configured on the server (set ADMIN_PASSWORD and SESSION_SECRET).' };
  const store = getStore();
  const ip = clientIp(req);
  const ipKey = KEYS.loginFail(ip), globalKey = KEYS.loginFail('all');
  const [ipFails, allFails] = await Promise.all([store.get(ipKey), store.get(globalKey)]).catch(() => [null, null]);
  const n = (v) => (typeof v === 'number' ? v : (v && v.n) || 0);
  if (n(ipFails) >= MAX_FAILS_PER_IP || n(allFails) >= MAX_FAILS_GLOBAL) {
    return { ok: false, status: 429, error: 'Too many failed attempts. Try again in 15 minutes.' };
  }
  if (typeof password !== 'string' || !password || !safeEqual(password, env('ADMIN_PASSWORD'))) {
    await Promise.all([store.incrWithTtl(ipKey, FAIL_WINDOW_SEC), store.incrWithTtl(globalKey, FAIL_WINDOW_SEC)]).catch(() => {});
    await new Promise((r) => setTimeout(r, 400));
    return { ok: false, status: 401, error: 'Wrong password.' };
  }
  await store.del(ipKey).catch(() => {});
  const now = Date.now();
  setCookie(req, res, sign({ v: 1, iat: now, exp: now + SESSION_DAYS * 86400e3, pw: passwordTag(), n: b64u(crypto.randomBytes(9)) }), SESSION_DAYS * 86400);
  return { ok: true };
}

/** Guard for admin endpoints. Returns the session or sends 401 and returns null. */
export function requireOwner(req, res) {
  const s = getSession(req);
  if (!s) { fail(res, 401, 'Owner login required'); return null; }
  return s;
}
