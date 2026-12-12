// /api/admin/data — owner only.
// GET: full collection (incl. hidden albums, raw export rows) + private notes.
// PUT {baseVersion, albums?, settings?, notes?}: validated save with optimistic concurrency.
import { send, fail, allow, readJson, checkMutationOrigin } from '../_lib/http.js';
import { requireOwner } from '../_lib/auth.js';
import { getStore, KEYS } from '../_lib/store.js';
import { loadPublicState, loadPrivate, sanitizeAlbums, sanitizeSettings, sanitizeNotes } from '../_lib/state.js';

export default async function handler(req, res) {
  if (!allow(req, res, ['GET', 'PUT'])) return;
  const bad = checkMutationOrigin(req);
  if (bad) return fail(res, 403, bad);
  if (!requireOwner(req, res)) return;
  const store = getStore();
  if (req.method === 'GET') {
    const [st, priv] = await Promise.all([loadPublicState(), loadPrivate()]);
    return send(res, 200, { version: st.version, updatedAt: st.updatedAt, origin: st.origin, storage: store.kind, writable: store.writable, storageError: st.storageError || null, albums: st.albums, settings: st.settings, notes: priv.notes });
  }
  if (!store.writable) return fail(res, 503, 'Persistent storage is not configured. Connect an Upstash Redis store in Vercel (see README).');
  let body;
  try { body = await readJson(req); } catch (e) { return fail(res, e.status || 400, e.message); }
  const cur = await loadPublicState();
  if (cur.storageError) return fail(res, 502, 'Storage unavailable: ' + cur.storageError);
  if (body.baseVersion !== cur.version) return fail(res, 409, 'The collection changed in another tab or device. Reload and try again.', { version: cur.version });
  let albums, settings, notes;
  try {
    albums = body.albums !== undefined ? sanitizeAlbums(body.albums) : cur.albums;
    const ids = new Set(albums.map((a) => a.id));
    settings = sanitizeSettings(body.settings !== undefined ? body.settings : cur.settings, ids);
    if (body.notes !== undefined) notes = sanitizeNotes(body.notes, ids);
  } catch (e) { return fail(res, 400, e.message); }
  const next = { version: cur.version + 1, updatedAt: new Date().toISOString(), albums, settings };
  try {
    if (notes !== undefined) await store.set(KEYS.private, { notes });
    await store.set(KEYS.public, next);
  } catch (e) { return fail(res, 502, 'Could not save: ' + e.message); }
  return send(res, 200, { ok: true, version: next.version, updatedAt: next.updatedAt, albums: albums.length });
}
