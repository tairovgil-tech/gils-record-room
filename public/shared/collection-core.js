// Gil's Record Room — shared collection logic (runs in the browser and in Node).
// No DOM or Node APIs here. Everything is deterministic and side-effect free.

export const SCHEMA_VERSION = 1;

// Discogs top-level genres. Everything else in the export's "Genre" column is a style.
export const TOP_GENRES = [
  'Blues', 'Brass & Military', "Children's", 'Classical', 'Electronic',
  'Folk, World, & Country', 'Funk / Soul', 'Hip Hop', 'Jazz', 'Latin',
  'Non-Music', 'Pop', 'Reggae', 'Rock', 'Stage & Screen',
];
const TOP_SET = new Set(TOP_GENRES.map((g) => g.toLowerCase()));

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

/** RFC 4180 CSV parser. Handles BOM, quoted fields, escaped quotes, CRLF/LF, newlines inside quotes. */
export function parseCSV(text) {
  if (typeof text !== 'string') throw new TypeError('CSV text expected');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [], field = '', q = false, i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        q = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"' && field === '') { q = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += c; i++;
  }
  if (q) throw new Error('CSV ends inside a quoted field');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0].trim() === ''));
}

/** CSV text -> array of objects keyed by header. Returns { header, records }. */
export function csvToRecords(text) {
  const rows = parseCSV(text);
  if (!rows.length) return { header: [], records: [] };
  const header = rows[0].map((h) => h.trim());
  const records = rows.slice(1).map((r, idx) => {
    const o = {};
    header.forEach((h, j) => { o[h] = (r[j] ?? ''); });
    o.__row = idx + 1; // 1-based data row (header excluded)
    o.__extra = r.length > header.length ? r.slice(header.length) : undefined;
    return o;
  });
  return { header, records };
}

/** Column aliases so slightly different exports (e.g. Discogs collection CSV) still map. */
const COLS = {
  artist: ['Artist', 'Artist Name', 'artist'],
  artistSort: ['Artist Sort', 'Sort Artist', 'artistSort'],
  title: ['Title', 'Album', 'Release Title', 'title'],
  releaseDate: ['Release Date', 'Released', 'Year', 'releaseDate'],
  discs: ['Discs', 'Disc Count', 'discs'],
  tracks: ['Tracks', 'Track Count', 'tracks'],
  length: ['Length', 'Duration', 'length'],
  genre: ['Genre', 'Genres', 'Style', 'genre'],
  label: ['Label', 'Labels', 'label'],
  addedDate: ['Added Date', 'Date Added', 'Added', 'addedDate'],
};
export const REQUIRED_COLUMNS = ['title'];

export function detectColumns(header) {
  const map = {};
  for (const [key, names] of Object.entries(COLS)) {
    const hit = names.find((n) => header.includes(n));
    if (hit) map[key] = hit;
  }
  const missing = REQUIRED_COLUMNS.filter((k) => !map[k]);
  return { map, missing };
}

/**
 * Parse a date as written in an export. Never guesses: ambiguous numeric dates keep only the year.
 * Returns { date, year, precision, raw, ambiguous }.
 */
export function parseDate(raw) {
  const s = String(raw ?? '').trim();
  const out = { date: null, year: null, precision: null, raw: s || null, ambiguous: false };
  if (!s) return out;
  let m;
  const ok = (y, mo, d) => {
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
  };
  const yr = (y) => (y >= 1877 && y <= 2100 ? y : null);
  if ((m = s.match(/^(\d{4})$/))) { out.year = yr(+m[1]); out.precision = out.year ? 'year' : null; return out; }
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/)) && ok(+m[1], +m[2], +m[3])) {
    out.year = yr(+m[1]); out.date = `${m[1]}-${pad(m[2])}-${pad(m[3])}`; out.precision = 'day'; return out;
  }
  if ((m = s.match(/^(\d{4})-(\d{1,2})$/)) && +m[2] >= 1 && +m[2] <= 12) { out.year = yr(+m[1]); out.date = `${m[1]}-${pad(m[2])}`; out.precision = 'month'; return out; }
  // "Nov 20, 1974" / "November 20 1974"
  if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/))) {
    const mo = MONTHS[m[1].slice(0, 4).toLowerCase()] || MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mo && ok(+m[3], mo, +m[2])) { out.year = yr(+m[3]); out.date = `${m[3]}-${pad(mo)}-${pad(m[2])}`; out.precision = 'day'; return out; }
  }
  // "20 Nov 1974"
  if ((m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/))) {
    const mo = MONTHS[m[2].slice(0, 4).toLowerCase()] || MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mo && ok(+m[3], mo, +m[1])) { out.year = yr(+m[3]); out.date = `${m[3]}-${pad(mo)}-${pad(m[1])}`; out.precision = 'day'; return out; }
  }
  // "Nov 1974"
  if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{4})$/))) {
    const mo = MONTHS[m[1].slice(0, 4).toLowerCase()] || MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mo) { out.year = yr(+m[2]); out.date = `${m[2]}-${pad(mo)}`; out.precision = 'month'; return out; }
  }
  // Numeric d/m/y or m/d/y: only resolved when unambiguous.
  if ((m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/))) {
    const a = +m[1], b = +m[2], y = +m[3];
    out.year = yr(y);
    if (a > 12 && b <= 12 && ok(y, b, a)) { out.date = `${y}-${pad(b)}-${pad(a)}`; out.precision = 'day'; }
    else if (b > 12 && a <= 12 && ok(y, a, b)) { out.date = `${y}-${pad(a)}-${pad(b)}`; out.precision = 'day'; }
    else if (a === b && ok(y, a, b)) { out.date = `${y}-${pad(a)}-${pad(b)}`; out.precision = 'day'; }
    else { out.precision = out.year ? 'year' : null; out.ambiguous = true; }
    return out;
  }
  if ((m = s.match(/\b(1[89]\d{2}|20\d{2})\b/))) { out.year = yr(+m[1]); out.precision = 'year'; out.ambiguous = true; }
  return out;
}

/** "1:48:02" -> 6482, "39:40" -> 2380. "0:00"/blank -> null (the export uses 0:00 for "unknown"). */
export function parseLength(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) { const v = +s; return v > 0 ? v : null; }
  const parts = s.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  const nums = parts.map(Number);
  const sec = nums.length === 3 ? nums[0] * 3600 + nums[1] * 60 + nums[2] : nums[0] * 60 + nums[1];
  return sec > 0 ? sec : null;
}

export function formatLength(sec) {
  if (!sec) return null;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function splitGenre(raw) {
  const parts = String(raw ?? '').split('|').map((p) => p.trim()).filter(Boolean);
  const genres = [], styles = [];
  for (const p of parts) {
    const canon = TOP_GENRES.find((g) => g.toLowerCase() === p.toLowerCase());
    if (canon) { if (!genres.includes(canon)) genres.push(canon); }
    else if (!styles.includes(p)) styles.push(p);
  }
  return { genres, styles };
}

/** Normalise text for matching: case/diacritics/punctuation-insensitive, keeps every script. */
export function norm(s) {
  return String(s ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/^the /, '');
}

/** Split "A; B" credits, drop exact duplicates ("Kitaro; Kitaro"). */
export function splitArtists(artist) {
  const seen = new Set(), out = [];
  for (const a of String(artist ?? '').split(/\s*;\s*/)) {
    const t = a.trim();
    if (!t) continue;
    const k = norm(t);
    if (!seen.has(k)) { seen.add(k); out.push(t); }
  }
  return out;
}

export function displayArtist(artist) {
  const parts = splitArtists(artist);
  return parts.length ? parts.join(' & ') : null;
}

const NON_ARTISTS = new Set(['various', 'various artists', 'unknown artist']);
export const isCountableArtist = (name) => !!name && !NON_ARTISTS.has(norm(name));

const int = (v) => { const s = String(v ?? '').trim(); return /^\d+$/.test(s) ? +s : null; };
const str = (v) => { const s = String(v ?? '').trim(); return s || null; };

/** One export row -> album (without id / enrichment / owner fields). Keeps the raw row verbatim. */
export function rowToAlbum(rec, map, sourceFile) {
  const get = (k) => (map[k] ? rec[map[k]] : '');
  const rd = parseDate(get('releaseDate'));
  const ad = parseDate(get('addedDate'));
  const { genres, styles } = splitGenre(get('genre'));
  const raw = {};
  for (const [k, col] of Object.entries(map)) raw[k] = rec[col] ?? '';
  return {
    artist: str(get('artist')),
    artistSort: str(get('artistSort')),
    title: str(get('title')),
    pressingYear: rd.year,
    pressingDate: rd.precision === 'day' || rd.precision === 'month' ? rd.date : null,
    discs: int(get('discs')),
    tracks: int(get('tracks')),
    lengthSec: parseLength(get('length')),
    genres, styles,
    label: str(get('label')),
    addedDate: ad.precision === 'day' ? ad.date : null,
    source: { file: sourceFile || null, row: rec.__row ?? null, raw },
    _warnings: [
      ...(rd.ambiguous ? [`Release date "${rd.raw}" is ambiguous; kept the year only`] : []),
      ...(rd.raw && !rd.year ? [`Release date "${rd.raw}" not recognised`] : []),
      ...(ad.raw && ad.precision !== 'day' ? [`Added date "${ad.raw}" not recognised as a full date`] : []),
      ...(!str(get('artist')) ? ['Artist missing in source'] : []),
    ],
  };
}

/** Identity key used to detect the same record across imports (same artist + title + pressing year). */
export function albumKey(a) {
  return [splitArtists(a.artist).map(norm).sort().join('+'), norm(a.title), a.pressingYear ?? ''].join('|');
}
/** Looser key: same artist + title regardless of year (another pressing / duplicate copy). */
export function albumLooseKey(a) {
  return [splitArtists(a.artist).map(norm).sort().join('+'), norm(a.title)].join('|');
}

const IMPORT_FIELDS = ['artist', 'artistSort', 'title', 'pressingYear', 'pressingDate', 'discs', 'tracks', 'lengthSec', 'genres', 'styles', 'label', 'addedDate'];
const same = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);

/**
 * Compare an incoming export with the current collection.
 * Returns { added, changed:[{current, incoming, fields}], unchanged, missing, duplicatesInFile, warnings }.
 */
export function diffImport(current, incoming) {
  const byKey = new Map(), byLoose = new Map();
  for (const a of current) {
    const k = albumKey(a);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(a);
    const lk = albumLooseKey(a);
    if (!byLoose.has(lk)) byLoose.set(lk, []);
    byLoose.get(lk).push(a);
  }
  const used = new Set();
  const added = [], changed = [], unchanged = [], duplicatesInFile = [];
  const seenInFile = new Map();
  for (const inc of incoming) {
    const k = albumKey(inc);
    if (seenInFile.has(k)) duplicatesInFile.push({ first: seenInFile.get(k), again: inc });
    else seenInFile.set(k, inc);
    let match = (byKey.get(k) || []).find((a) => !used.has(a.id));
    let how = 'exact';
    if (!match) {
      const cands = (byLoose.get(albumLooseKey(inc)) || []).filter((a) => !used.has(a.id));
      // A unique same-artist/same-title album whose year differs or was missing: treat as the same record, changed.
      if (cands.length === 1 && (cands[0].pressingYear == null || inc.pressingYear == null)) { match = cands[0]; how = 'loose'; }
    }
    if (!match) {
      const others = (byLoose.get(albumLooseKey(inc)) || []);
      added.push({ incoming: inc, otherPressings: others.map((o) => o.id) });
      continue;
    }
    used.add(match.id);
    const fields = IMPORT_FIELDS.filter((f) => !same(match[f], inc[f]));
    if (fields.length) changed.push({ current: match, incoming: inc, fields, how });
    else unchanged.push({ current: match, incoming: inc });
  }
  const missing = current.filter((a) => !used.has(a.id));
  const warnings = incoming.flatMap((a) => (a._warnings || []).map((w) => ({ row: a.source?.row, title: a.title, warning: w })));
  return { added, changed, unchanged, missing, duplicatesInFile, warnings };
}

/** Fields owned by the site (never overwritten by an export). */
export const OWNER_FIELDS = ['favorite', 'publicNote', 'hidden'];
export const ENRICH_FIELDS = ['mbid', 'mbTitle', 'mbType', 'mbSecondary', 'originalDate', 'originalYear', 'coverStatus', 'links', 'mbCheckedAt', 'mbNote'];

export function applyIncoming(current, incoming) {
  const next = { ...current };
  for (const f of IMPORT_FIELDS) next[f] = incoming[f];
  next.source = incoming.source;
  // If identity changed, earlier MusicBrainz enrichment may no longer apply.
  if (albumLooseKey(current) !== albumLooseKey(incoming)) {
    for (const f of ENRICH_FIELDS) delete next[f];
    next.coverStatus = 'unchecked';
  }
  return next;
}

export function newAlbumId(existingIds) {
  const ids = new Set(existingIds);
  let id;
  do { id = 'r' + Math.random().toString(36).slice(2, 8); } while (ids.has(id));
  return id;
}

export function decadeOf(year) { return year ? Math.floor(year / 10) * 10 : null; }

/** Year the music first came out if known (MusicBrainz), else the pressing year. Tells you which it is. */
export function bestYear(a) {
  if (a.originalYear) return { year: a.originalYear, kind: 'original' };
  if (a.pressingYear) return { year: a.pressingYear, kind: 'pressing' };
  return { year: null, kind: null };
}

/** All statistics are computed from the data; anything unknown is counted, never estimated. */
export function computeStats(albums) {
  const visible = albums.filter((a) => !a.hidden);
  const artists = new Map();
  const genreCount = new Map(), styleCount = new Map(), labelCount = new Map();
  const decadeOrig = new Map(), decadePress = new Map();
  let discs = 0, discsUnknown = 0, tracks = 0, tracksUnknown = 0, lengthSec = 0, lengthKnown = 0;
  let noArtist = 0, noGenre = 0, noLabel = 0, noPressYear = 0, noOrigYear = 0, noAdded = 0;
  const growth = new Map();
  for (const a of visible) {
    if (a.discs != null) discs += a.discs; else discsUnknown++;
    if (a.tracks != null) tracks += a.tracks; else tracksUnknown++;
    if (a.lengthSec) { lengthSec += a.lengthSec; lengthKnown++; }
    const names = splitArtists(a.artist);
    if (!names.length) noArtist++;
    for (const n of names) {
      if (!isCountableArtist(n)) continue;
      const k = norm(n);
      if (!artists.has(k)) artists.set(k, { name: n, count: 0, ids: [] });
      const e = artists.get(k); e.count++; e.ids.push(a.id);
    }
    if (!a.genres?.length) noGenre++;
    for (const g of a.genres || []) genreCount.set(g, (genreCount.get(g) || 0) + 1);
    for (const s of a.styles || []) styleCount.set(s, (styleCount.get(s) || 0) + 1);
    if (a.label) { const lk = a.label.trim(); labelCount.set(lk, (labelCount.get(lk) || 0) + 1); } else noLabel++;
    if (a.pressingYear) { const d = decadeOf(a.pressingYear); decadePress.set(d, (decadePress.get(d) || 0) + 1); } else noPressYear++;
    if (a.originalYear) { const d = decadeOf(a.originalYear); decadeOrig.set(d, (decadeOrig.get(d) || 0) + 1); } else noOrigYear++;
    if (a.addedDate) { const m = a.addedDate.slice(0, 7); growth.set(m, (growth.get(m) || 0) + 1); } else noAdded++;
  }
  const sortDesc = (m) => [...m.entries()].sort((x, y) => y[1] - x[1] || String(x[0]).localeCompare(String(y[0])));
  const withYear = (key) => visible.filter((a) => a[key]).sort((x, y) => x[key] - y[key] || String(x.title).localeCompare(String(y.title)));
  const byOrig = withYear('originalYear'), byPress = withYear('pressingYear');
  const months = [...growth.keys()].sort();
  let run = 0;
  const growthSeries = months.map((m) => ({ month: m, added: growth.get(m), total: (run += growth.get(m)) }));
  return {
    albums: visible.length,
    records: discs, discsUnknown,
    tracks, tracksUnknown,
    lengthSec, lengthKnown,
    uniqueArtists: artists.size,
    genres: genreCount.size, styles: styleCount.size, labels: labelCount.size,
    favorites: visible.filter((a) => a.favorite).length,
    artistsTop: [...artists.values()].sort((x, y) => y.count - x.count || x.name.localeCompare(y.name)),
    genreTop: sortDesc(genreCount), styleTop: sortDesc(styleCount), labelTop: sortDesc(labelCount),
    decadesOriginal: [...decadeOrig.entries()].sort((x, y) => x[0] - y[0]),
    decadesPressing: [...decadePress.entries()].sort((x, y) => x[0] - y[0]),
    oldestOriginal: byOrig.slice(0, 3), newestOriginal: byOrig.slice(-3).reverse(),
    oldestPressing: byPress.slice(0, 3), newestPressing: byPress.slice(-3).reverse(),
    growth: growthSeries,
    unknown: { artist: noArtist, genre: noGenre, label: noLabel, pressingYear: noPressYear, originalYear: noOrigYear, addedDate: noAdded, length: visible.length - lengthKnown, discs: discsUnknown, tracks: tracksUnknown },
    covers: {
      verified: visible.filter((a) => a.coverStatus === 'verified').length,
      none: visible.filter((a) => a.coverStatus !== 'verified').length,
    },
    matched: visible.filter((a) => a.mbid).length,
  };
}

/** Deterministic "album of the day" (same pick for every visitor on a given UTC date). */
export function dailyPick(albums, dateStr) {
  const pool = albums.filter((a) => !a.hidden);
  if (!pool.length) return null;
  let h = 2166136261;
  for (const ch of String(dateStr)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const ordered = [...pool].sort((x, y) => String(x.id).localeCompare(String(y.id)));
  // Prefer albums with verified artwork for the hero, but never exclude the rest entirely.
  const withArt = ordered.filter((a) => a.coverStatus === 'verified');
  const src = withArt.length >= 10 ? withArt : ordered;
  return src[(h >>> 0) % src.length];
}

export const COVER_BASE = 'https://coverartarchive.org/release-group/';
export function coverUrl(a, size = 500) {
  if (!a || a.coverStatus !== 'verified' || !a.mbid) return null;
  const s = [250, 500, 1200].includes(size) ? size : 500;
  return `${COVER_BASE}${a.mbid}/front-${s}`;
}
