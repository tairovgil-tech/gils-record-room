// Storage drivers. Production: Upstash Redis REST (what Vercel's "Redis / KV" Marketplace integration
// provisions). Local development: a JSON file. Without either, the site serves the seed read-only.
import fs from 'node:fs';
import path from 'node:path';

const env = (k) => (process.env[k] || '').trim();

function upstashConfig() {
  const url = env('KV_REST_API_URL') || env('UPSTASH_REDIS_REST_URL');
  const token = env('KV_REST_API_TOKEN') || env('UPSTASH_REDIS_REST_TOKEN');
  return url && token ? { url: url.replace(/\/+$/, ''), token } : null;
}

function upstashDriver({ url, token }) {
  async function cmd(args) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(`Storage error: ${j.error || r.status}`);
    return j.result;
  }
  return {
    kind: 'upstash',
    writable: true,
    async get(key) { const v = await cmd(['GET', key]); return v == null ? null : JSON.parse(v); },
    async set(key, value) { await cmd(['SET', key, JSON.stringify(value)]); },
    async incrWithTtl(key, ttlSec) {
      const n = await cmd(['INCR', key]);
      if (n === 1) await cmd(['EXPIRE', key, String(ttlSec)]);
      return n;
    },
    async del(key) { await cmd(['DEL', key]); },
  };
}

function fileDriver(file) {
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  const write = (o) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(o)); fs.renameSync(tmp, file); };
  return {
    kind: 'file',
    writable: true,
    async get(key) {
      const o = read(); const v = o[key];
      if (v === undefined) return null;
      if (v && typeof v === 'object' && typeof v.exp === 'number' && v.exp < Date.now()) return null;
      return JSON.parse(JSON.stringify(v));
    },
    async set(key, value) { const o = read(); o[key] = value; write(o); },
    async incrWithTtl(key, ttlSec) {
      const o = read(); const now = Date.now(); const e = o[key];
      const cur = e && e.exp > now ? e : { n: 0, exp: now + ttlSec * 1000 };
      cur.n++; o[key] = cur; write(o); return cur.n;
    },
    async del(key) { const o = read(); delete o[key]; write(o); },
  };
}

function readOnlyDriver() {
  const counters = new Map();
  return {
    kind: 'none',
    writable: false,
    async get(key) { const e = counters.get(key); return e && e.exp > Date.now() ? { n: e.n } : null; },
    async set() { const e = new Error('Persistent storage is not configured'); e.code = 'NO_STORAGE'; throw e; },
    async incrWithTtl(key, ttlSec) {
      const now = Date.now(); const e = counters.get(key);
      const cur = e && e.exp > now ? e : { n: 0, exp: now + ttlSec * 1000 };
      cur.n++; counters.set(key, cur); return cur.n;
    },
    async del(key) { counters.delete(key); },
  };
}

let cached;
export function getStore() {
  if (cached) return cached;
  const up = upstashConfig();
  if (up) cached = upstashDriver(up);
  else if (env('RR_FILE_STORE')) cached = fileDriver(path.resolve(env('RR_FILE_STORE')));
  else cached = readOnlyDriver();
  return cached;
}
export function resetStoreForTests() { cached = undefined; }

export const KEYS = {
  public: 'rr:v1:public',   // { version, updatedAt, albums, settings }
  private: 'rr:v1:private', // { notes: { [albumId]: string } }
  loginFail: (ip) => `rr:v1:loginfail:${ip}`,
};
