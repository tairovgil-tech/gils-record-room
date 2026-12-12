// GET /api/collection — public, read-only. Cached briefly at the edge.
import { send, fail, allow } from './_lib/http.js';
import { loadPublicState, publicView } from './_lib/state.js';

export default async function handler(req, res) {
  if (!allow(req, res, ['GET', 'HEAD'])) return;
  try {
    const st = await loadPublicState();
    send(res, 200, publicView(st), { 'Cache-Control': 'public, max-age=0, s-maxage=10, stale-while-revalidate=60' });
  } catch (e) {
    fail(res, 500, 'Could not load the collection');
  }
}
