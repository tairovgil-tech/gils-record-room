// /api/session — GET: am I the owner?  POST {password}: log in.  DELETE: log out.
import { send, fail, allow, readJson, checkMutationOrigin } from './_lib/http.js';
import { attemptLogin, clearSession, getSession, authConfig } from './_lib/auth.js';
import { getStore } from './_lib/store.js';

export default async function handler(req, res) {
  if (!allow(req, res, ['GET', 'POST', 'DELETE'])) return;
  const bad = checkMutationOrigin(req);
  if (bad) return fail(res, 403, bad);
  if (req.method === 'GET') {
    const cfg = authConfig();
    // Only reveals whether login is possible, never any value.
    return send(res, 200, { owner: !!getSession(req), loginConfigured: cfg.ready, storage: getStore().kind });
  }
  if (req.method === 'DELETE') { clearSession(req, res); return send(res, 200, { owner: false }); }
  let body;
  try { body = await readJson(req, 10_000); } catch (e) { return fail(res, e.status || 400, e.message); }
  const r = await attemptLogin(req, res, body && body.password);
  if (!r.ok) return fail(res, r.status, r.error);
  return send(res, 200, { owner: true });
}
