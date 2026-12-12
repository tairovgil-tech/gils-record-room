# Gil's Record Room

*A life measured in records.*

A public, read-only website for Gil's vinyl collection, with a private owner room for keeping it up to date. No frameworks and no npm dependencies: static HTML/CSS/JS for the site, four small serverless functions for login and saving, and Redis (Upstash) for storage.

| Public visitors get | The owner also gets (at `/admin`) |
|---|---|
| Homepage: totals, album of the day, now spinning, recently added, rotating covers | Password login (HttpOnly signed cookie, lockout after 5 wrong tries) |
| Collection: search, filters (decade/genre/artist/label), sort, grid/list/crate views | Add / remove / hide albums, mark favourites |
| Album pages with verified MusicBrainz data and links | Public notes and **private** notes (never sent to visitors) |
| Spin the record, record crate, time machine, music DNA, discover | Upload an updated CSV → preview of new / changed / missing / duplicate rows → apply |
| Light and dark mode, mobile layout, share links with preview cards | Now spinning, homepage text, featured album, section toggles, backup/restore |

---

## 1. Run it on your computer (optional, 2 minutes)

Requires [Node.js](https://nodejs.org) 20 or newer.

```bash
cd gils-record-room
cp .env.example .env.local        # then edit ADMIN_PASSWORD and SESSION_SECRET
npm run dev                        # http://localhost:3000  and  http://localhost:3000/admin
npm test                           # 17 API and security tests
```

Locally, saves go to `.data/store.json`.

## 2. Put it online (free): GitHub + Vercel

1. **GitHub** — create an empty repository (private is fine), then from this folder:
   ```bash
   git init && git add . && git commit -m "Gil's Record Room"
   git branch -M main
   git remote add origin https://github.com/<you>/gils-record-room.git
   git push -u origin main
   ```
2. **Vercel** — sign in at [vercel.com](https://vercel.com) with GitHub → **Add New… → Project** → import the repository. Leave every setting as detected (`vercel.json` sets the build). Click **Deploy**. The public site works immediately from the bundled collection.
3. **Connect storage** (needed for saving changes) — in the project: **Storage → Connect / Browse Marketplace → Upstash → Redis** (the free plan is enough) → create it and connect it to this project for all environments. This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically.
4. **Owner login** — **Settings → Environment Variables**, add:
   - `ADMIN_PASSWORD` — a long passphrase (minimum 10 characters).
   - `SESSION_SECRET` — 32+ random characters. Generate one: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`
   - optional `SITE_URL` — your final address, e.g. `https://records.example.com` (used for share-preview images).
5. **Redeploy** (Deployments → ⋯ → Redeploy) so the new variables apply.
6. Open `https://<your-project>.vercel.app/admin`, sign in, and you're the owner. The status bar should say *Storage: Upstash Redis*.

The first save copies the bundled collection into storage; from then on, storage is the source of truth.

## 3. Custom domain

Vercel → Project → **Settings → Domains** → add `records.example.com` (or `example.com`). Then at your domain registrar:

- **Subdomain** (`records.example.com`): a `CNAME` record pointing to the target Vercel shows on the domain card (typically `cname.vercel-dns.com`).
- **Root domain** (`example.com`): an `A` record to the IP Vercel shows on the domain card (typically `76.76.21.21`), plus `www` as a CNAME.

HTTPS is issued automatically. Afterwards set `SITE_URL` to the new address and redeploy so share previews use it.

## 4. Updating the collection — no rebuild needed

- **New export from your collection app:** `/admin` → **Import CSV** → drop the file → review the preview (new, changed, not-in-file, duplicates, warnings) → **Apply selected changes** → optionally **Look up covers** for the new albums → **Save changes**. Favourites, notes, hidden flags and cover matches are kept.
- **One album:** **Albums → + Add album**. It's looked up on MusicBrainz for its cover and original release date.
- **Wrong or missing cover:** open the album's **Edit** panel → **Find on MusicBrainz**, or paste the correct release-group ID (from `musicbrainz.org/release-group/…`) → **Use this ID** → **Apply** → Save.
- Visitors see saved changes within about 10 seconds (short edge cache).
- **Backup** tab: download a full JSON backup (including private notes) or a CSV; restore from a backup.

Matching CSV rows to existing albums uses artist + title + pressing year, so two pressings of the same album stay separate.

## 5. How the data is handled

- **Nothing is invented.** Album facts come from the CSV export, kept verbatim (the original row is stored with each album). Missing values show as *unknown* and statistics count them as unknown.
- **Pressing vs original release.** The CSV's *Release Date* is the date of the specific pressing you own. The *first release* date comes only from MusicBrainz, and only when the album matched exactly.
- **Exact matches only.** An album is linked to MusicBrainz only when the title and artist credit match after ignoring case, accents, punctuation and spacing. Several equally good candidates, or a first-release date later than your pressing, → not linked (visible in the owner room as *ambiguous* / *check*).
- **Covers** are shown only for linked albums whose release group has a front image in the Cover Art Archive. They're loaded straight from `coverartarchive.org`; anything else gets a designed placeholder sleeve, never a guessed image. Your pressing's sleeve may differ from the one shown.
- **Links:** *Listen* / *More about this album* links come from MusicBrainz relationships (community-verified for that album). *Search elsewhere* links are plain searches and are labelled as such.

## 6. Security model

- Visitors' pages (`/`, `/collection`, …) contain **no** owner code; the public API returns no private notes, hidden albums or raw rows.
- `/admin` is not linked anywhere, is `noindex`, and is useless without the password: every owner API call is checked on the server.
- Password compared in constant time; 5 failures per IP (30 site-wide) lock login for 15 minutes. If you lock yourself out, wait 15 minutes.
- Session: HMAC-signed, `HttpOnly`, `Secure`, `SameSite=Strict`, `__Host-` cookie, 14 days. Changing `ADMIN_PASSWORD` or `SESSION_SECRET` logs out every session.
- State-changing requests require JSON, a custom header and a same-origin `Origin`; saves use version checks so two tabs can't overwrite each other.
- Strict Content-Security-Policy (scripts only from the site; images only from the site and the Cover Art Archive); no secrets or API keys ever reach the browser.

## 7. Limits and external services

| Service | Used for | Cost / limit |
|---|---|---|
| Vercel Hobby | Hosting + functions | Free; for personal, non-commercial use |
| Upstash Redis (via Vercel Marketplace) | Storing the collection | Free tier is far above what one collection needs |
| MusicBrainz API | Matching albums, release dates, links | Free, CC0 data, about 1 request/second — a lookup takes ~3–6 s per album |
| Cover Art Archive | Cover images | Free; images remain © their owners; an occasional cover may be slow or missing |

Without storage connected, the site still works read-only from the bundled data (`public/data/collection.json`), so it can also be hosted on any static host (GitHub Pages, Netlify) — but the owner room needs the Vercel functions.

## 8. Project map

```
public/            the website (served as-is)
  index.html, app.js, styles.css     public site
  admin/                             owner room (index.html, admin.js, admin.css)
  shared/collection-core.js          CSV parsing, dates, stats, import diff (browser + Node)
  data/collection.json               static copy of the starting collection
  fonts/                             self-hosted OFL fonts (Abril Fatface, Shrikhand, Rubik, Space Mono)
api/               serverless functions
  collection.js                      GET  public collection
  session.js                         GET/POST/DELETE  owner login
  admin/data.js                      GET/PUT  owner data (validated, versioned)
  admin/musicbrainz.js               POST owner MusicBrainz lookup
  _lib/                              auth, storage drivers, validation, matcher, seed data
data/source/       the original CSV export, ID map and MusicBrainz results
scripts/           dev-server, build, build-seed (CSV → seed), enrich-musicbrainz (re-run lookups)
tests/             npm test
```

Rebuild the bundled starting data from a CSV: `npm run seed -- --csv path/to/export.csv` (optionally `npm run enrich` first to refresh MusicBrainz results — takes ~10 min).
