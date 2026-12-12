// API + security tests. Run: npm test   (no dependencies; uses temporary storage and mock services)
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-test-'));
process.env.ADMIN_PASSWORD = 'correct horse battery staple';
process.env.SESSION_SECRET = 'x'.repeat(48);
process.env.RR_FILE_STORE = path.join(tmp, 'store.json');
delete process.env.KV_REST_API_URL; delete process.env.UPSTASH_REDIS_REST_URL;

const storeMod = await import(pathToFileURL(path.join(root, 'api/_lib/store.js')).href);
const load = async (p) => (await import(pathToFileURL(path.join(root, 'api', p)).href)).default;
const handlers = { '/api/collection': await load('collection.js'), '/api/session': await load('session.js'), '/api/admin/data': await load('admin/data.js'), '/api/admin/musicbrainz': await load('admin/musicbrainz.js') };

function listen(fn) { return new Promise((r) => { const s = http.createServer(fn); s.listen(0, '127.0.0.1', () => r(s)); }); }
const app = await listen((req, res) => { const h = handlers[new URL(req.url, 'http://x').pathname]; if (!h) { res.statusCode = 404; return res.end(); } h(req, res); });
const base = `http://127.0.0.1:${app.address().port}`;

let ipCounter = 1;
async function call(p, { method = 'GET', body, cookie, headers = {}, ip } = {}) {
  const h = { 'X-Forwarded-For': ip || `10.0.0.${ipCounter}`, ...headers };
  if (body !== undefined) { h['Content-Type'] = 'application/json'; }
  if (method !== 'GET' && h['X-RR-Request'] === undefined) h['X-RR-Request'] = '1';
  if (cookie) h.Cookie = cookie;
  const r = await fetch(base + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text, headers: r.headers };
}

const results = [];
async function test(name, fn) {
  try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message]); }
}

let cookie;
await test('public collection: 110 albums, cached at edge, no raw rows / hidden / private fields', async () => {
  const r = await call('/api/collection');
  assert.equal(r.status, 200);
  assert.equal(r.json.albums.length, 110);
  assert.match(r.headers.get('cache-control'), /s-maxage=10/);
  for (const a of r.json.albums) { assert.equal(a.hidden, undefined); assert.equal(a.source.raw, undefined); assert.equal(a.mbNote, undefined); }
  assert.equal(r.json.notes, undefined);
});
await test('session: anonymous is not owner; login configured', async () => {
  const r = await call('/api/session');
  assert.deepEqual([r.json.owner, r.json.loginConfigured], [false, true]);
  assert.ok(!r.text.includes(process.env.ADMIN_PASSWORD) && !r.text.includes(process.env.SESSION_SECRET));
});
await test('admin data requires login (GET and PUT)', async () => {
  assert.equal((await call('/api/admin/data')).status, 401);
  assert.equal((await call('/api/admin/data', { method: 'PUT', body: { baseVersion: 0 } })).status, 401);
  assert.equal((await call('/api/admin/musicbrainz', { method: 'POST', body: { artist: 'a', title: 'b' } })).status, 401);
});
await test('mutations need the custom header and same origin', async () => {
  assert.equal((await call('/api/session', { method: 'POST', body: { password: 'x' }, headers: { 'X-RR-Request': '' } })).status, 403);
  assert.equal((await call('/api/session', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD }, headers: { Origin: 'https://evil.example' } })).status, 403);
});
await test('wrong password -> 401, and 5 failures lock that IP (429) even for the right password', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await call('/api/session', { method: 'POST', body: { password: 'nope' + i }, ip: '10.9.9.9' })).status, 401);
  assert.equal((await call('/api/session', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD }, ip: '10.9.9.9' })).status, 429);
});
await test('correct password -> HttpOnly SameSite=Strict session cookie', async () => {
  const r = await call('/api/session', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD }, ip: '10.1.1.1' });
  assert.equal(r.status, 200);
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/); assert.match(sc, /Path=\//);
  cookie = sc.split(';')[0];
  assert.equal((await call('/api/session', { cookie })).json.owner, true);
});
await test('https deployments get a __Host- Secure cookie', async () => {
  const r = await call('/api/session', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD }, ip: '10.1.1.2', headers: { 'X-Forwarded-Proto': 'https' } });
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /^__Host-rr_session=/); assert.match(sc, /Secure/);
});
let data;
await test('owner can read full data (incl. raw export rows)', async () => {
  const r = await call('/api/admin/data', { cookie });
  assert.equal(r.status, 200); data = r.json;
  assert.equal(data.albums.length, 110); assert.equal(data.version, 0); assert.equal(data.storage, 'file');
  assert.ok(data.albums[1].source.raw.title, 'raw row kept');
});
await test('owner save: favourite, hidden album, public + private note, now spinning', async () => {
  const albums = structuredClone(data.albums);
  albums[2].favorite = true; albums[3].hidden = true; albums[2].publicNote = 'Public words';
  const settings = { ...data.settings, nowSpinning: { albumId: albums[2].id, note: 'Side B', since: new Date().toISOString() } };
  const r = await call('/api/admin/data', { method: 'PUT', cookie, body: { baseVersion: 0, albums, settings, notes: { [albums[2].id]: 'SECRET-PRIVATE-NOTE' } } });
  assert.equal(r.status, 200); assert.equal(r.json.version, 1);
  const pub = await call('/api/collection');
  assert.equal(pub.json.albums.length, 109, 'hidden album not public');
  assert.equal(pub.json.albums.find((a) => a.id === albums[2].id).favorite, true);
  assert.equal(pub.json.settings.nowSpinning.albumId, albums[2].id);
  assert.ok(!pub.text.includes('SECRET-PRIVATE-NOTE'), 'private note never public');
  assert.ok(pub.text.includes('Public words'));
  const own = await call('/api/admin/data', { cookie });
  assert.equal(own.json.notes[albums[2].id], 'SECRET-PRIVATE-NOTE');
});
await test('stale save is refused (409)', async () => {
  const r = await call('/api/admin/data', { method: 'PUT', cookie, body: { baseVersion: 0, settings: data.settings } });
  assert.equal(r.status, 409);
});
await test('validation: bad ids rejected, unsafe links dropped, fields clamped', async () => {
  const cur = (await call('/api/admin/data', { cookie })).json;
  const bad = structuredClone(cur.albums); bad[0].id = '../evil';
  assert.equal((await call('/api/admin/data', { method: 'PUT', cookie, body: { baseVersion: cur.version, albums: bad } })).status, 400);
  const al = structuredClone(cur.albums);
  al[0].links = [{ url: 'javascript:alert(1)', name: 'x' }, { url: 'https://open.spotify.com/album/1', name: 'Spotify', kind: 'listen' }];
  al[0].title = '<img src=x onerror=alert(1)>'; al[0].pressingYear = 99999; al[0].coverStatus = 'verified'; al[0].mbid = null;
  const r = await call('/api/admin/data', { method: 'PUT', cookie, body: { baseVersion: cur.version, albums: al } });
  assert.equal(r.status, 200);
  const a0 = (await call('/api/admin/data', { cookie })).json.albums[0];
  assert.deepEqual(a0.links.map((l) => l.url), ['https://open.spotify.com/album/1']);
  assert.equal(a0.pressingYear, null); assert.equal(a0.coverStatus, 'unchecked', 'cannot claim verified cover without MBID');
  assert.equal(a0.title, '<img src=x onerror=alert(1)>', 'stored as text; the site escapes it');
});
await test('tampered, foreign-secret and post-password-change cookies are rejected', async () => {
  const [name, val] = cookie.split('=');
  const [body, sig] = val.split('.');
  const forged = Buffer.from(JSON.stringify({ v: 1, iat: Date.now(), exp: Date.now() + 1e9, pw: 'x' })).toString('base64url');
  assert.equal((await call('/api/admin/data', { cookie: `${name}=${forged}.${sig}` })).status, 401);
  assert.equal((await call('/api/admin/data', { cookie: `${name}=${body}.AAAA${sig.slice(4)}` })).status, 401);
  const old = process.env.ADMIN_PASSWORD; process.env.ADMIN_PASSWORD = 'a different long password';
  assert.equal((await call('/api/admin/data', { cookie })).status, 401);
  process.env.ADMIN_PASSWORD = old;
  assert.equal((await call('/api/admin/data', { cookie })).status, 200);
});
await test('logout clears the cookie', async () => {
  const r = await call('/api/session', { method: 'DELETE', cookie });
  assert.match(r.headers.get('set-cookie'), /Max-Age=0/);
});

// --- MusicBrainz endpoint against a mock MusicBrainz server ---
const rgId = '6e335887-60ba-38f0-95af-fae7774336bf';
let seenUA = null;
const mbMock = await listen((req, res) => {
  seenUA = req.headers['user-agent'];
  const u = new URL(req.url, 'http://x');
  res.setHeader('Content-Type', 'application/json');
  if (u.pathname.endsWith('/release-group/') || u.pathname.endsWith('/release-group')) {
    if (u.searchParams.get('query')) return res.end(JSON.stringify({ 'release-groups': [{ id: rgId, title: 'In Rainbows', score: 100, 'primary-type': 'Album', 'first-release-date': '2007-10-10', 'artist-credit': [{ name: 'Radiohead', artist: { name: 'Radiohead' } }] }] }));
  }
  if (u.pathname.endsWith(`/release-group/${rgId}`)) return res.end(JSON.stringify({ id: rgId, title: 'In Rainbows', relations: [{ type: 'discogs', url: { resource: 'https://www.discogs.com/master/21508' } }, { type: 'streaming', url: { resource: 'javascript:alert(1)' } }] }));
  if (u.pathname.endsWith('/release')) return res.end(JSON.stringify({ releases: [{ 'cover-art-archive': { front: true }, relations: [{ type: 'free streaming', url: { resource: 'https://open.spotify.com/album/5vkqYmiPBYLaalcmjujWxK' } }] }] }));
  res.statusCode = 404; res.end('{}');
});
process.env.MB_BASE = `http://127.0.0.1:${mbMock.address().port}/ws/2/`;
await test('MusicBrainz lookup (owner): exact match, cover flag, verified https links only, User-Agent set', async () => {
  const login = await call('/api/session', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD }, ip: '10.1.1.3' });
  const c = login.headers.get('set-cookie').split(';')[0];
  const r = await call('/api/admin/musicbrainz', { method: 'POST', cookie: c, body: { artist: 'Radiohead', title: 'In Rainbows', pressingYear: 2007, links: true } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.status, 'matched'); assert.equal(r.json.mbid, rgId); assert.equal(r.json.coverFront, true); assert.equal(r.json.originalYear, 2007);
  assert.deepEqual(r.json.links.map((l) => l.name).sort(), ['Discogs', 'Spotify']);
  assert.match(seenUA, /^GilsRecordRoom\/1\.0 \(/);
});

// --- Upstash REST driver against a mock Redis REST server ---
const kv = new Map(); let authOk = true;
const upMock = await listen(async (req, res) => {
  let b = ''; for await (const ch of req) b += ch;
  if (req.headers.authorization !== 'Bearer test-token') { authOk = false; res.statusCode = 401; return res.end('{"error":"unauthorized"}'); }
  const [cmd, key, val] = JSON.parse(b);
  let result = null;
  if (cmd === 'GET') result = kv.has(key) ? kv.get(key) : null;
  if (cmd === 'SET') { kv.set(key, val); result = 'OK'; }
  if (cmd === 'INCR') { result = (+kv.get(key) || 0) + 1; kv.set(key, String(result)); }
  if (cmd === 'EXPIRE' || cmd === 'DEL') { if (cmd === 'DEL') kv.delete(key); result = 1; }
  res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ result }));
});
await test('Upstash Redis storage: save + public read round-trip with bearer token', async () => {
  process.env.KV_REST_API_URL = `http://127.0.0.1:${upMock.address().port}`; process.env.KV_REST_API_TOKEN = 'test-token';
  storeMod.resetStoreForTests();
  const login = await call('/api/session', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD }, ip: '10.1.1.4' });
  const c = login.headers.get('set-cookie').split(';')[0];
  const d = (await call('/api/admin/data', { cookie: c })).json;
  assert.equal(d.storage, 'upstash'); assert.equal(d.origin, 'seed');
  const albums = d.albums.slice(0, 50);
  assert.equal((await call('/api/admin/data', { method: 'PUT', cookie: c, body: { baseVersion: 0, albums } })).status, 200);
  assert.equal((await call('/api/collection')).json.albums.length, 50);
  assert.ok(kv.has('rr:v1:public') && authOk);
  delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN;
});
await test('no storage configured: site serves the seed read-only; saves return 503', async () => {
  delete process.env.RR_FILE_STORE; storeMod.resetStoreForTests();
  assert.equal((await call('/api/collection')).json.albums.length, 110);
  const login = await call('/api/session', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD }, ip: '10.1.1.5' });
  const c = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('/api/admin/data', { method: 'PUT', cookie: c, body: { baseVersion: 0 } })).status, 503);
});
await test('login disabled when secrets are missing or weak', async () => {
  const s = process.env.SESSION_SECRET; process.env.SESSION_SECRET = 'short';
  assert.equal((await call('/api/session')).json.loginConfigured, false);
  assert.equal((await call('/api/session', { method: 'POST', body: { password: process.env.ADMIN_PASSWORD }, ip: '10.1.1.6' })).status, 503);
  process.env.SESSION_SECRET = s;
});

app.close(); mbMock.close(); upMock.close();
fs.rmSync(tmp, { recursive: true, force: true });
for (const r of results) console.log(r[0], '-', r[1], r[2] ? '\n      ' + r[2] : '');
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
