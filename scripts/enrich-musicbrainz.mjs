#!/usr/bin/env node
// Look albums up on MusicBrainz (exact matches only) and record cover availability, original
// release dates and verified links. Writes data/source/musicbrainz.json, then run `npm run seed`.
//
//   node scripts/enrich-musicbrainz.mjs [--only-missing] [--ids v001,v002] [--contact you@example.com]
//
// Respects MusicBrainz's limit of about one request per second; ~110 albums take ~6–10 minutes.
import fs from 'node:fs';
import path from 'node:path';
import { createMbClient, matchAlbum, fetchLinks } from '../api/_lib/mb-match.js';
import seed from '../api/_lib/seed-data.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const outPath = path.join(root, 'data/source/musicbrainz.json');
const argv = process.argv.slice(2);
const flag = (f) => argv.includes('--' + f);
const val = (f) => { const i = argv.indexOf('--' + f); return i >= 0 ? argv[i + 1] : null; };
const contact = val('contact') || process.env.MB_CONTACT || 'personal collection site';
const mb = createMbClient({ userAgent: `GilsRecordRoom/1.0 ( ${contact} )`, minIntervalMs: 1100 });

const prev = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : { results: {} };
const ids = val('ids') ? new Set(val('ids').split(',')) : null;
const todo = seed.albums.filter((a) => (!ids || ids.has(a.id)) && (!flag('only-missing') || !['matched', 'manual'].includes(prev.results[a.id]?.status)));
console.log(`Looking up ${todo.length} album(s)…`);
const results = { ...prev.results };
let i = 0;
for (const a of todo) {
  i++;
  const r = await matchAlbum(mb, { artist: a.artist, title: a.title, pressingYear: a.pressingYear });
  if (r.status === 'matched') { const l = await fetchLinks(mb, r.mbid); r.links = l.links; }
  results[a.id] = r;
  console.log(`${String(i).padStart(3)}/${todo.length} ${a.id} ${r.status.padEnd(9)} ${a.title}${r.mbTitle ? ' → ' + r.mbTitle + ' (' + (r.originalDate || '?') + ')' : ''}${r.coverFront ? ' [cover]' : ''}`);
}
fs.writeFileSync(outPath, JSON.stringify({ source: 'MusicBrainz web service (CC0 data)', checkedAt: new Date().toISOString(), results }, null, 1));
console.log(`Wrote ${path.relative(root, outPath)}. Now run: npm run seed`);
