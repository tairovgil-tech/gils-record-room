#!/usr/bin/env node
// Local preview server: static files from public/, the same /api functions as Vercel, the same
// rewrites and security headers (read from vercel.json), and a JSON file as storage.
//   npm run dev            -> http://localhost:3000   (owner page: /admin)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const pub = path.join(root, 'public');
const port = +(process.env.PORT || 3000);

// .env.local (KEY=value lines) for ADMIN_PASSWORD / SESSION_SECRET in development
const envFile = path.join(root, '.env.local');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
if (!process.env.KV_REST_API_URL && !process.env.UPSTASH_REDIS_REST_URL && !process.env.RR_FILE_STORE) process.env.RR_FILE_STORE = path.join(root, '.data/store.json');

const cfg = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const toRe = (src) => new RegExp('^' + src.replace(/\(\.\*\)/g, '(.*)') + '$');
const rewrites = (cfg.rewrites || []).map((r) => ({ re: toRe(r.source), dest: r.destination }));
const headerRules = (cfg.headers || []).map((h) => ({ re: toRe(h.source), headers: h.headers }));

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };

function staticFile(p) {
  const f = path.join(pub, decodeURIComponent(p));
  if (!f.startsWith(pub)) return null;
  try { const st = fs.statSync(f); if (st.isFile()) return f; } catch { /* not found */ }
  return null;
}

async function apiHandler(p) {
  const rel = p.replace(/^\/api\//, '').replace(/\/+$/, '');
  if (!/^[a-z0-9/_-]+$/i.test(rel) || rel.split('/').some((s) => s.startsWith('_'))) return null;
  const f = path.join(root, 'api', rel + '.js');
  if (!fs.existsSync(f)) return null;
  return (await import(pathToFileURL(f).href)).default;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let p = url.pathname;
  for (const h of headerRules) if (h.re.test(p)) for (const { key, value } of h.headers) res.setHeader(key, value);
  try {
    if (p.startsWith('/api/')) {
      const fn = await apiHandler(p);
      if (!fn) { res.statusCode = 404; res.setHeader('Content-Type', 'application/json'); return res.end('{"error":"Not found"}'); }
      return await fn(req, res);
    }
    let file = staticFile(p === '/' ? '/index.html' : p);
    if (!file) for (const r of rewrites) if (r.re.test(p)) { file = staticFile(r.dest); if (file) break; }
    if (!file) { res.statusCode = 404; return res.end('Not found'); }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) { res.statusCode = 500; res.end('Server error'); }
  }
});
server.listen(port, () => {
  console.log(`Gil's Record Room: http://localhost:${port}   (owner page: http://localhost:${port}/admin)`);
  console.log(`Storage: ${process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL ? 'Upstash Redis' : process.env.RR_FILE_STORE}`);
  if (!process.env.ADMIN_PASSWORD || !process.env.SESSION_SECRET) console.log('Owner login disabled: set ADMIN_PASSWORD and SESSION_SECRET in .env.local');
});
