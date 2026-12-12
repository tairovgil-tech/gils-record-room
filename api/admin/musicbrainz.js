// POST /api/admin/musicbrainz {artist, title, pressingYear, links?:bool, mbid?:string} — owner only.
// Looks an album up on MusicBrainz from the server (proper User-Agent, 1 request/second).
import { send, fail, allow, readJson, checkMutationOrigin } from '../_lib/http.js';
import { requireOwner } from '../_lib/auth.js';
import { createMbClient, matchAlbum, fetchLinks } from '../_lib/mb-match.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function userAgent() {
  const contact = process.env.MB_CONTACT || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : 'personal collection site');
  return `GilsRecordRoom/1.0 ( ${contact} )`;
}

export default async function handler(req, res) {
  if (!allow(req, res, ['POST'])) return;
  const bad = checkMutationOrigin(req);
  if (bad) return fail(res, 403, bad);
  if (!requireOwner(req, res)) return;
  let b;
  try { b = await readJson(req, 20_000); } catch (e) { return fail(res, e.status || 400, e.message); }
  const mb = createMbClient({ userAgent: userAgent(), base: process.env.MB_BASE || 'https://musicbrainz.org/ws/2/' });
  try {
    let result;
    if (typeof b.mbid === 'string' && UUID.test(b.mbid)) {
      // Owner supplied a release-group MBID manually: verify it exists and read its facts.
      const r = await mb(`release-group/${b.mbid}?fmt=json`);
      if (r.status !== 200 || !r.json) return fail(res, 404, 'That MusicBrainz release group was not found');
      const g = r.json;
      const rel = await mb(`release?release-group=${g.id}&fmt=json&limit=100`);
      result = { status: 'manual', mbid: g.id, mbTitle: g.title, mbType: g['primary-type'] || null, mbSecondary: (g['secondary-types'] || []).join('/') || null,
        originalDate: g['first-release-date'] || null, originalYear: parseInt(g['first-release-date'], 10) || null,
        coverFront: rel.status === 200 && rel.json ? (rel.json.releases || []).some((x) => x['cover-art-archive'] && x['cover-art-archive'].front) : null };
    } else {
      result = await matchAlbum(mb, { artist: typeof b.artist === 'string' ? b.artist.slice(0, 400) : '', title: typeof b.title === 'string' ? b.title.slice(0, 400) : '', pressingYear: Number.isInteger(b.pressingYear) ? b.pressingYear : null });
    }
    if (b.links && result.mbid && (result.status === 'matched' || result.status === 'manual')) {
      const l = await fetchLinks(mb, result.mbid);
      result.links = l.links;
    }
    return send(res, 200, result);
  } catch (e) {
    return fail(res, 502, 'MusicBrainz lookup failed: ' + e.message);
  }
}
