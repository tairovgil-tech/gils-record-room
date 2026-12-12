// Collection state: load (store -> seed fallback), validate, and shape the public view.
import seed from './seed-data.js';
import { getStore, KEYS } from './store.js';

export const DEFAULT_SETTINGS = {
  ownerName: 'Gil',
  tagline: 'A life measured in records.',
  intro: {
    heading: 'Welcome to the record room',
    body: 'Every record here is one I own, play and keep. Pull one off the shelf, spin something at random, or travel through the decades.',
  },
  featured: { mode: 'daily', albumId: null },
  nowSpinning: { albumId: null, note: '', since: null },
  sections: { nowSpinning: true, recent: true, rotating: true, stats: true },
};

const isStr = (v) => typeof v === 'string';
const s = (v, max) => (isStr(v) ? v.replace(/\u0000/g, '').slice(0, max) : null);
const sOrNull = (v, max) => { const t = s(v, max); return t && t.trim() ? t : null; };
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const bool = (v) => v === true;
const DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[A-Za-z0-9_-]{2,32}$/;
const COVER = new Set(['verified', 'none', 'unchecked']);
const MBSTATUS = new Set(['matched', 'ambiguous', 'none', 'skipped', 'check', 'unchecked', 'manual', 'error']);
const strList = (v, maxItems, maxLen) => (Array.isArray(v) ? v.filter(isStr).map((x) => x.slice(0, maxLen)).filter((x) => x.trim()).slice(0, maxItems) : []);

function cleanLinks(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const l of v.slice(0, 24)) {
    if (!l || !isStr(l.url) || !/^https:\/\/[^\s"'<>]+$/i.test(l.url) || l.url.length > 600) continue;
    out.push({
      url: l.url,
      name: s(l.name, 40) || 'Link',
      kind: l.kind === 'listen' ? 'listen' : 'info',
      via: s(l.via, 24) || 'musicbrainz',
      scope: s(l.scope, 24),
    });
  }
  return out;
}

export function sanitizeAlbum(a) {
  if (!a || typeof a !== 'object') throw new Error('Album must be an object');
  if (!isStr(a.id) || !ID.test(a.id)) throw new Error(`Invalid album id: ${String(a.id).slice(0, 40)}`);
  const title = sOrNull(a.title, 400);
  if (!title) throw new Error(`Album ${a.id} has no title`);
  const src = a.source && typeof a.source === 'object' ? a.source : {};
  const raw = {};
  if (src.raw && typeof src.raw === 'object') for (const [k, v] of Object.entries(src.raw).slice(0, 30)) if (isStr(v)) raw[s(k, 40)] = v.slice(0, 2000);
  return {
    id: a.id,
    artist: sOrNull(a.artist, 400),
    artistSort: sOrNull(a.artistSort, 400),
    title,
    pressingYear: int(a.pressingYear, 1877, 2100),
    pressingDate: isStr(a.pressingDate) && DATE.test(a.pressingDate) ? a.pressingDate : null,
    originalYear: int(a.originalYear, 1877, 2100),
    originalDate: isStr(a.originalDate) && DATE.test(a.originalDate) ? a.originalDate : null,
    discs: int(a.discs, 0, 999),
    tracks: int(a.tracks, 0, 9999),
    lengthSec: int(a.lengthSec, 1, 360000),
    genres: strList(a.genres, 20, 60),
    styles: strList(a.styles, 40, 80),
    label: sOrNull(a.label, 300),
    addedDate: isStr(a.addedDate) && DAY.test(a.addedDate) ? a.addedDate : null,
    mbid: isStr(a.mbid) && UUID.test(a.mbid) ? a.mbid.toLowerCase() : null,
    mbTitle: sOrNull(a.mbTitle, 400),
    mbType: sOrNull(a.mbType, 40),
    mbSecondary: sOrNull(a.mbSecondary, 120),
    mbStatus: MBSTATUS.has(a.mbStatus) ? a.mbStatus : 'unchecked',
    mbNote: sOrNull(a.mbNote, 400),
    mbCheckedAt: isStr(a.mbCheckedAt) && !Number.isNaN(Date.parse(a.mbCheckedAt)) ? a.mbCheckedAt : null,
    coverStatus: COVER.has(a.coverStatus) && !(a.coverStatus === 'verified' && !(isStr(a.mbid) && UUID.test(a.mbid))) ? a.coverStatus : 'unchecked',
    links: cleanLinks(a.links),
    favorite: bool(a.favorite),
    hidden: bool(a.hidden),
    publicNote: sOrNull(a.publicNote, 2000),
    source: { file: sOrNull(src.file, 200), row: int(src.row, 0, 1e6), raw },
  };
}

export function sanitizeSettings(v, albumIds) {
  const d = DEFAULT_SETTINGS;
  const o = v && typeof v === 'object' ? v : {};
  const pick = (id) => (isStr(id) && albumIds.has(id) ? id : null);
  const sec = o.sections && typeof o.sections === 'object' ? o.sections : {};
  return {
    ownerName: sOrNull(o.ownerName, 60) || d.ownerName,
    tagline: sOrNull(o.tagline, 140) || d.tagline,
    intro: {
      heading: s(o.intro?.heading, 140) ?? d.intro.heading,
      body: s(o.intro?.body, 2400) ?? d.intro.body,
    },
    featured: { mode: o.featured?.mode === 'pinned' && pick(o.featured?.albumId) ? 'pinned' : 'daily', albumId: pick(o.featured?.albumId) },
    nowSpinning: {
      albumId: pick(o.nowSpinning?.albumId),
      note: s(o.nowSpinning?.note, 300) || '',
      since: isStr(o.nowSpinning?.since) && !Number.isNaN(Date.parse(o.nowSpinning.since)) ? o.nowSpinning.since : null,
    },
    sections: Object.fromEntries(Object.keys(d.sections).map((k) => [k, sec[k] === undefined ? d.sections[k] : sec[k] === true])),
  };
}

export function sanitizeAlbums(list) {
  if (!Array.isArray(list)) throw new Error('albums must be an array');
  if (list.length > 10000) throw new Error('Too many albums (max 10,000)');
  const out = [], ids = new Set();
  for (const a of list) {
    const c = sanitizeAlbum(a);
    if (ids.has(c.id)) throw new Error(`Duplicate album id ${c.id}`);
    ids.add(c.id); out.push(c);
  }
  return out;
}

export function sanitizeNotes(v, albumIds) {
  const out = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, val] of Object.entries(v)) if (albumIds.has(k) && isStr(val) && val.trim()) out[k] = val.slice(0, 5000);
  return out;
}

function seedState() {
  const albums = sanitizeAlbums(seed.albums);
  return { version: 0, updatedAt: seed.generatedAt, albums, settings: sanitizeSettings(seed.settings || {}, new Set(albums.map((a) => a.id))), origin: 'seed' };
}

export async function loadPublicState() {
  const store = getStore();
  let st = null, storageError = null;
  try { st = await store.get(KEYS.public); } catch (e) { storageError = e.message; }
  if (!st || !Array.isArray(st.albums)) return { ...seedState(), storage: store.kind, storageError };
  return { ...st, origin: 'store', storage: store.kind };
}

export async function loadPrivate() {
  const st = await getStore().get(KEYS.private).catch(() => null);
  return st && typeof st === 'object' ? { notes: st.notes || {} } : { notes: {} };
}

/** What visitors receive: no hidden albums, no raw export rows, no private notes (stored elsewhere). */
export function publicView(st) {
  const albums = st.albums.filter((a) => !a.hidden).map(({ hidden, source, mbNote, mbCheckedAt, ...rest }) => ({ ...rest, source: { file: source?.file || null, row: source?.row ?? null } }));
  const ids = new Set(albums.map((a) => a.id));
  const settings = { ...st.settings };
  if (settings.nowSpinning?.albumId && !ids.has(settings.nowSpinning.albumId)) settings.nowSpinning = { ...settings.nowSpinning, albumId: null };
  if (settings.featured?.albumId && !ids.has(settings.featured.albumId)) settings.featured = { mode: 'daily', albumId: null };
  return { schema: 1, version: st.version, updatedAt: st.updatedAt, albums, settings };
}
