#!/usr/bin/env node
// Vercel build step (no dependencies): checks the data files and writes absolute URLs into the
// social-sharing tags so link previews work on WhatsApp, iMessage, X, Facebook, LinkedIn…
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const site = (process.env.SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : '')).replace(/\/+$/, '');

const col = JSON.parse(fs.readFileSync(path.join(root, 'public/data/collection.json'), 'utf8'));
if (!Array.isArray(col.albums) || !col.albums.length) throw new Error('public/data/collection.json has no albums — run: npm run seed');
const seedSrc = fs.readFileSync(path.join(root, 'api/_lib/seed-data.js'), 'utf8');
if (!seedSrc.includes('export default')) throw new Error('api/_lib/seed-data.js missing — run: npm run seed');

const indexPath = path.join(root, 'public/index.html');
let html = fs.readFileSync(indexPath, 'utf8');
if (site) {
  html = html.replace(/(<(?:meta|link)[^>]*?(?:content|href)=")(\/[^"]*)("[^>]*data-site-url[^>]*>)/g, (m, a, p, b) => a + site + p + b);
  fs.writeFileSync(indexPath, html);
  console.log('Social preview URLs set to', site);
} else {
  console.log('SITE_URL not set: social preview tags keep relative URLs (set SITE_URL for best results).');
}
console.log(`Build OK — ${col.albums.length} albums in the static fallback.`);
