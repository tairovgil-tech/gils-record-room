// Conservative MusicBrainz matcher: an album is matched only when the release-group title and
// the artist credit both match exactly after normalisation. Anything uncertain stays unmatched.
// Used by the admin "Find cover" action and by scripts/enrich-musicbrainz.mjs.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function mbNorm(s) {
  return String(s ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/^the /, '');
}

export function titleVariants(artist, title) {
  const v = [];
  const add = (x) => { x = String(x || '').trim(); if (x && !v.includes(x)) v.push(x); };
  add(title);
  for (const a of String(artist || '').split(/\s*;\s*/)) {
    if (a && String(title).toLowerCase().startsWith(a.toLowerCase())) {
      const rest = String(title).slice(a.length).replace(/^\s*[-–:]?\s*/, '');
      if (rest.length > 1) add(rest);
    }
  }
  for (const sep of [' = ', ' - ']) if (String(title).includes(sep)) String(title).split(sep).forEach(add);
  const noParen = String(title).replace(/\s*\([^)]*\)\s*$/, '');
  if (noParen !== title) add(noParen);
  return v;
}

const RANK = { Album: 0, EP: 1, Single: 2, Broadcast: 3, Other: 4 };
const esc = (s) => String(s).replace(/[\\"]/g, (m) => '\\' + m);

/**
 * Create a throttled MusicBrainz client. MusicBrainz allows ~1 request/second per client and asks
 * for a meaningful User-Agent (set server-side; browsers cannot set it).
 */
export function createMbClient({ fetchImpl = globalThis.fetch, base = 'https://musicbrainz.org/ws/2/', userAgent, minIntervalMs = 1100, maxRetries = 3, timeoutMs = 15000 } = {}) {
  let last = 0;
  return async function mb(path) {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const wait = minIntervalMs - (Date.now() - last);
      if (wait > 0) await sleep(wait);
      last = Date.now();
      let r;
      try {
        r = await fetchImpl(base + path, { headers: { Accept: 'application/json', ...(userAgent ? { 'User-Agent': userAgent } : {}) }, signal: AbortSignal.timeout(timeoutMs) });
      } catch (e) {
        if (attempt === maxRetries) return { status: 0, error: e.message };
        await sleep(2000 * (attempt + 1));
        continue;
      }
      if (r.status === 503 || r.status === 429) { await sleep(3000 * (attempt + 1)); continue; }
      let json = null;
      try { json = r.ok ? await r.json() : null; } catch { json = null; }
      return { status: r.status, json };
    }
    return { status: 503, error: 'rate limited' };
  };
}

function artistMatches(g, nA) {
  const ac = g['artist-credit'] || [];
  const acStr = mbNorm(ac.map((c) => (c.name || '') + (c.joinphrase || '')).join(''));
  const names = ac.flatMap((c) => [mbNorm(c.name), mbNorm(c.artist && c.artist.name)]);
  return nA.some((a) => names.includes(a) || acStr === a || acStr.startsWith(a + ' and '));
}

const secOf = (g) => (g['secondary-types'] || []).join('/');

async function decide(mb, found, pressingYear, how, tried) {
  const seen = new Set();
  found = found.filter((g) => !seen.has(g.id) && seen.add(g.id));
  if (!found.length) return null;
  found.sort((a, b) => ((b.score ?? 100) - (a.score ?? 100))
    || ((secOf(a) ? 1 : 0) - (secOf(b) ? 1 : 0))
    || ((RANK[a['primary-type']] ?? 5) - (RANK[b['primary-type']] ?? 5))
    || String(a['first-release-date'] || '9999').localeCompare(String(b['first-release-date'] || '9999')));
  const g = found[0], g2 = found[1];
  // Two equally good candidates (same score, type and dated-ness) -> don't guess.
  const tie = g2 && (g2.score ?? 100) === (g.score ?? 100) && g2['primary-type'] === g['primary-type'] && secOf(g2) === secOf(g) && !!g2['first-release-date'] === !!g['first-release-date'];
  const first = g['first-release-date'] || '';
  const fy = parseInt(first, 10) || null;
  const res = {
    status: tie ? 'ambiguous' : 'matched', how,
    mbid: g.id, mbTitle: g.title, mbType: g['primary-type'] || null, mbSecondary: secOf(g) || null,
    originalDate: first || null, originalYear: fy, score: g.score ?? null, tried,
    alts: found.slice(1, 4).map((x) => ({ mbid: x.id, title: x.title, type: x['primary-type'] || null, secondary: secOf(x) || null, first: x['first-release-date'] || null })),
    coverFront: null, notes: [],
  };
  if (fy && pressingYear && fy > pressingYear + 1) { res.status = 'check'; res.notes.push('MusicBrainz first-release date is later than this pressing'); }
  if (res.status === 'matched') {
    const { status, json } = await mb('release?release-group=' + g.id + '&fmt=json&limit=100');
    if (status === 200 && json) res.coverFront = (json.releases || []).some((x) => x['cover-art-archive'] && x['cover-art-archive'].front);
  }
  return res;
}

/**
 * Match one album. Strategy (stops at the first exact match):
 *  A. release-group search by title + artist;  B. title only, artist checked locally (handles
 *  spelling such as "alt-J" vs "alt‐J");  C. find the artist exactly, then browse their release groups.
 * Returns { status: 'matched'|'ambiguous'|'none'|'skipped'|'check'|'error', ... }.
 */
export async function matchAlbum(mb, { artist, title, pressingYear }) {
  if (!artist || !title) return { status: 'skipped', reason: !artist ? 'artist missing' : 'title missing' };
  const artists = [...new Set(String(artist).split(/\s*;\s*/).filter(Boolean))];
  const nA = artists.map(mbNorm);
  const vs = titleVariants(artist, title);
  const nvs = new Set(vs.map(mbNorm));
  const nvsC = new Set([...nvs].map((x) => x.replace(/ /g, '')));
  // Same title ignoring case, accents, punctuation and spacing ("Outdoor" = "Out Door").
  const titleOk = (t) => nvs.has(mbNorm(t)) || nvsC.has(mbNorm(t).replace(/ /g, ''));
  const tried = [];
  let errors = 0;
  for (const v of vs) {
    tried.push('A:' + v);
    const r = await mb('release-group/?query=' + encodeURIComponent(`releasegroup:"${esc(v)}" AND artist:"${esc(artists[0])}"`) + '&fmt=json&limit=15');
    if (r.status !== 200 || !r.json) { errors++; continue; }
    const d = await decide(mb, (r.json['release-groups'] || []).filter((g) => artistMatches(g, nA) && titleOk(g.title) && (g.score || 0) >= 90), pressingYear, 'title+artist', tried);
    if (d) return d;
  }
  for (const v of vs) {
    tried.push('B:' + v);
    const r = await mb('release-group/?query=' + encodeURIComponent(`releasegroup:"${esc(v)}"`) + '&fmt=json&limit=40');
    if (r.status !== 200 || !r.json) { errors++; continue; }
    const d = await decide(mb, (r.json['release-groups'] || []).filter((g) => artistMatches(g, nA) && titleOk(g.title)), pressingYear, 'title-only', tried);
    if (d) return d;
  }
  tried.push('C');
  const ar = await mb('artist/?query=' + encodeURIComponent(`artist:"${esc(artists[0])}"`) + '&fmt=json&limit=10');
  if (ar.status !== 200 || !ar.json) errors++;
  else {
    const cands = (ar.json.artists || []).filter((x) => mbNorm(x.name) === nA[0] || (x.aliases || []).some((al) => mbNorm(al.name) === nA[0])).slice(0, 2);
    for (const c of cands) {
      const all = [];
      for (let off = 0; off < 400; off += 100) {
        const r = await mb(`release-group?artist=${c.id}&fmt=json&limit=100&offset=${off}`);
        if (r.status !== 200 || !r.json) { errors++; break; }
        const page = r.json['release-groups'] || [];
        all.push(...page);
        if (page.length < 100) break;
      }
      const f = all.filter((g) => titleOk(g.title)).map((g) => ({ ...g, score: 100, 'artist-credit': [{ name: c.name, artist: c }] }));
      const d = await decide(mb, f, pressingYear, 'artist-browse', tried);
      if (d) return d;
    }
  }
  return errors ? { status: 'error', error: `${errors} MusicBrainz request(s) failed`, tried } : { status: 'none', tried };
}

const LINK_HOSTS = [
  ['open.spotify.com', 'Spotify', 'listen'],
  ['music.apple.com', 'Apple Music', 'listen'],
  ['itunes.apple.com', 'Apple Music', 'listen'],
  ['deezer.com', 'Deezer', 'listen'],
  ['tidal.com', 'TIDAL', 'listen'],
  ['music.youtube.com', 'YouTube Music', 'listen'],
  ['youtube.com', 'YouTube', 'listen'],
  ['bandcamp.com', 'Bandcamp', 'listen'],
  ['soundcloud.com', 'SoundCloud', 'listen'],
  ['discogs.com', 'Discogs', 'info'],
  ['wikidata.org', 'Wikidata', 'info'],
  ['wikipedia.org', 'Wikipedia', 'info'],
  ['allmusic.com', 'AllMusic', 'info'],
  ['rateyourmusic.com', 'RYM', 'info'],
];

/** Classify MusicBrainz url relationships into clean listening/info links (https only). */
export function linksFromRelations(relations, scope) {
  const out = [];
  for (const r of relations || []) {
    const url = r.url && r.url.resource;
    if (!url || !/^https:\/\//i.test(url)) continue;
    let host;
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { continue; }
    const hit = LINK_HOSTS.find(([h]) => host === h || host.endsWith('.' + h));
    if (!hit) continue;
    out.push({ url, name: hit[1], kind: hit[2], via: 'musicbrainz', scope, rel: r.type || null });
  }
  return out;
}

/** Fetch verified links for a release group (release-group rels + rels on its releases). */
export async function fetchLinks(mb, mbid) {
  const links = [];
  const a = await mb(`release-group/${mbid}?inc=url-rels&fmt=json`);
  if (a.status === 200 && a.json) links.push(...linksFromRelations(a.json.relations, 'release-group'));
  const b = await mb(`release?release-group=${mbid}&inc=url-rels&fmt=json&limit=100`);
  if (b.status === 200 && b.json) for (const rel of b.json.releases || []) links.push(...linksFromRelations(rel.relations, 'release'));
  // One link per service, preferring release-group-level links (they describe the album, not one edition).
  const best = new Map();
  for (const l of links) {
    const k = l.name;
    if (!best.has(k) || (best.get(k).scope !== 'release-group' && l.scope === 'release-group')) best.set(k, l);
  }
  return { ok: a.status === 200, links: [...best.values()] };
}
