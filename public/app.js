// Gil's Record Room — public site (read-only). Owner tools live in a separate page and are never loaded here.
import {
  computeStats, dailyPick, coverUrl, splitArtists, displayArtist, norm, decadeOf, bestYear,
  formatLength, isCountableArtist,
} from './shared/collection-core.js';

/* ------------------------------------------------------------------ utilities */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (d) => {
  if (!d) return null;
  const [y, m, day] = String(d).split('-');
  if (day) return `${+day} ${MONTHS[+m - 1]} ${y}`;
  if (m) return `${MONTHS[+m - 1]} ${y}`;
  return y;
};
const fmtNum = (n) => Number(n || 0).toLocaleString('en-US');
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const hashStr = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const shuffle = (arr, seed = Math.random() * 1e9) => {
  const a = [...arr]; let s = seed >>> 0 || 1;
  const rnd = () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9 >>> 0) / 4294967296);
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const pickRandom = (arr, avoidId) => {
  if (!arr.length) return null;
  if (arr.length === 1) return arr[0];
  let a; do { a = arr[Math.floor(Math.random() * arr.length)]; } while (a.id === avoidId);
  return a;
};
const ICON = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  ext: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  grid: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/></svg>',
  list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>',
  crate: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11h18v9H3zM6 11V5M10 11V4M14 11V5M18 11V6"/></svg>',
  shuffle: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 4h4v4M4 20 20 4M20 16v4h-4M15 15l5 5M4 4l5 5"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
};

/* ------------------------------------------------------------------ state */
const S = {
  albums: [], byId: new Map(), settings: {}, stats: null, meta: {},
  mode: 'path', // 'path' on the hosted site, 'hash' inside sandboxed previews
  filters: { q: '', decade: '', genre: '', artist: '', label: '', sort: 'artist', view: 'grid', fav: false },
  listContext: [], baseRoute: null, modalFromApp: false,
  spinLast: null, crateIndex: 0, tm: { basis: 'best', decade: null, year: null },
};

/* ------------------------------------------------------------------ data */
async function loadCollection() {
  if (window.__RR_EMBED__) return window.__RR_EMBED__;
  try {
    const r = await fetch('/api/collection', { headers: { Accept: 'application/json' } });
    if (r.ok) return await r.json();
  } catch { /* fall through to the static copy */ }
  const r2 = await fetch('/data/collection.json', { headers: { Accept: 'application/json' } });
  if (!r2.ok) throw new Error('Collection unavailable');
  return r2.json();
}

function ingest(data) {
  S.meta = { version: data.version, updatedAt: data.updatedAt };
  S.settings = data.settings || {};
  S.albums = (data.albums || []).filter((a) => !a.hidden);
  S.byId = new Map(S.albums.map((a) => [a.id, a]));
  for (const a of S.albums) {
    a._artists = splitArtists(a.artist);
    a._artist = displayArtist(a.artist);
    a._sortArtist = norm(a.artistSort || a.artist || '￿');
    a._sortTitle = norm(a.title);
    const b = bestYear(a); a._year = b.year; a._yearKind = b.kind;
    a._search = norm([a.title, a.mbTitle, a.artist, a.label, ...(a.genres || []), ...(a.styles || [])].join(' '));
  }
  S.stats = computeStats(S.albums);
}

/* ------------------------------------------------------------------ sleeves & records */
const PALETTES = [
  ['#7A1F2B', '#F6E9D6', '#D97B3E'], ['#C9672C', '#1D1A16', '#F2E2C6'], ['#26221F', '#F2E8D5', '#C9672C'],
  ['#C99A3C', '#1D1A16', '#7A1F2B'], ['#2F4A43', '#F2E8D5', '#D8AE57'], ['#E9DCC4', '#2A211B', '#7A1F2B'],
  ['#3E5266', '#F2E8D5', '#E39A5C'], ['#4E2E3F', '#F4E6D3', '#E0A15E'],
];
const VARIANTS = ['v-label', 'v-type', 'v-stripe'];

function placeholder(a) {
  const h = hashStr(a.id + '|' + a.title);
  const [bg, fg, ac] = PALETTES[h % PALETTES.length];
  const v = VARIANTS[(h >>> 4) % VARIANTS.length];
  const len = [...(a.title || '')].length;
  const k = len <= 8 ? 16 : len <= 16 ? 12.5 : len <= 28 ? 10 : len <= 48 ? 8 : 6.6;
  return `<div class="ph ${v}" style="--ph-bg:${bg};--ph-fg:${fg};--ph-accent:${ac};--k:${k}" aria-hidden="true">
    <span class="ph-title dir-auto" dir="auto">${esc(a.title)}</span>
    <span class="ph-artist dir-auto" dir="auto">${esc(a._artist || 'Unknown artist')}</span>
  </div>`;
}

function coverAlt(a) {
  return a.coverStatus === 'verified' && a.mbid
    ? `Cover of ${a.title}${a._artist ? ' by ' + a._artist : ''}`
    : `${a.title}${a._artist ? ' by ' + a._artist : ''} — no verified cover art, designed sleeve shown`;
}

function sleeve(a, { size = 250, eager = false, sizes = '(max-width: 600px) 45vw, 220px' } = {}) {
  const src = coverUrl(a, size);
  let img = '';
  if (src) {
    const srcset = size <= 250 ? ` srcset="${coverUrl(a, 250)} 250w, ${coverUrl(a, 500)} 500w" sizes="${sizes}"` : '';
    img = `<img class="cover" data-cover alt="" src="${src}"${srcset} ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" referrerpolicy="no-referrer">`;
  }
  return `<div class="sleeve" role="img" aria-label="${esc(coverAlt(a))}">${placeholder(a)}${img}</div>`;
}

function vinyl(a, { spin = '', label = true } = {}) {
  let inner = '';
  if (label && a) {
    const src = coverUrl(a, 250);
    inner = src ? `<img data-cover alt="" src="${src}" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : `<span class="lbl-text dir-auto" dir="auto">${esc(a.title)}</span>`;
  }
  return `<div class="vinyl ${spin}" aria-hidden="true"><span class="vinyl-label">${inner}</span></div>`;
}

function peek(a, opts = {}) {
  return `<span class="peek tilt${opts.out ? ' out' : ''}"><span class="disc">${vinyl(a, { spin: opts.rolling ? 'rolling' : '' })}</span>${sleeve(a, opts)}</span>`;
}

const yearLabel = (a) => (a._year ? `${a._year}${a._yearKind === 'pressing' && !a.originalYear ? '' : ''}` : '—');

function card(a) {
  const meta = [a._year ? String(a._year) : null, a.genres?.[0] || null].filter(Boolean);
  return `<a class="card" href="${href('album', a.id)}" data-album="${esc(a.id)}">
    ${peek(a)}
    <span class="card-text">
      <p class="card-title dir-auto" dir="auto">${a.favorite ? '<span class="fav" title="Favourite">★ </span>' : ''}${esc(a.title)}</p>
      <p class="card-artist dir-auto" dir="auto">${esc(a._artist || 'Unknown artist')}</p>
      <span class="card-meta">${meta.map(esc).join('<span aria-hidden="true">·</span>')}</span>
    </span>
  </a>`;
}

function coverButton(a, size = 250) {
  return `<a class="cover-btn" href="${href('album', a.id)}" data-album="${esc(a.id)}" title="${esc(a.title + (a._artist ? ' — ' + a._artist : ''))}">${sleeve(a, { size })}</a>`;
}

function mini(a, sub) {
  return `<a class="mini" href="${href('album', a.id)}" data-album="${esc(a.id)}">${sleeve(a)}<span><b class="dir-auto" dir="auto">${esc(a.title)}</b><span class="dir-auto" dir="auto">${esc(sub ?? a._artist ?? 'Unknown artist')}</span></span></a>`;
}

/* ------------------------------------------------------------------ routing */
const ROUTES = ['home', 'collection', 'album', 'spin', 'crate', 'time-machine', 'dna', 'discover'];

function href(route, arg, query) {
  if (S.mode === 'hash') {
    if (route === 'home') return '#home';
    if (route === 'album') return `#album-${arg}`;
    return `#${route}`;
  }
  let p = route === 'home' ? '/' : route === 'album' ? `/album/${encodeURIComponent(arg)}` : `/${route}`;
  if (query) { const qs = new URLSearchParams(query).toString(); if (qs) p += '?' + qs; }
  return p;
}

function parseLocation() {
  if (S.mode === 'hash') {
    const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    if (h.startsWith('album-')) return { name: 'album', id: h.slice(6) };
    return { name: ROUTES.includes(h) ? h : 'home' };
  }
  const parts = location.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  if (!parts.length) return { name: 'home' };
  if (parts[0] === 'album' && parts[1]) return { name: 'album', id: decodeURIComponent(parts[1]) };
  return { name: ROUTES.includes(parts[0]) ? parts[0] : 'notfound' };
}

function navigate(url, { replace = false } = {}) {
  if (S.mode === 'hash') {
    if (replace) history.replaceState(null, '', url); else location.hash = url.slice(1);
    if (replace) render();
    return;
  }
  if (replace) history.replaceState(null, '', url); else history.pushState(null, '', url);
  render();
}

function readFiltersFromUrl() {
  if (S.mode !== 'path') return;
  const q = new URLSearchParams(location.search);
  const f = S.filters;
  f.q = q.get('q') || ''; f.decade = q.get('decade') || ''; f.genre = q.get('genre') || '';
  f.artist = q.get('artist') || ''; f.label = q.get('label') || '';
  f.sort = q.get('sort') || 'artist'; f.view = ['grid', 'list', 'crate'].includes(q.get('view')) ? q.get('view') : 'grid';
  f.fav = q.get('fav') === '1';
}
function filtersQuery() {
  const f = S.filters, o = {};
  if (f.q) o.q = f.q; if (f.decade) o.decade = f.decade; if (f.genre) o.genre = f.genre; if (f.artist) o.artist = f.artist;
  if (f.label) o.label = f.label; if (f.sort !== 'artist') o.sort = f.sort; if (f.view !== 'grid') o.view = f.view; if (f.fav) o.fav = '1';
  return o;
}
function writeFiltersToUrl() {
  if (S.mode !== 'path' || parseLocation().name !== 'collection') return;
  history.replaceState(null, '', href('collection', null, filtersQuery()));
}
function goCollectionWith(patch) {
  Object.assign(S.filters, { q: '', decade: '', genre: '', artist: '', label: '', fav: false }, patch);
  navigate(href('collection', null, filtersQuery()));
}

let lastRendered = null;
function render() {
  const r = parseLocation();
  closeTip();
  if (r.name === 'album') {
    const a = S.byId.get(r.id);
    if (!a) { renderPage({ name: 'notfound' }); return; }
    if (!lastRendered) { renderPage({ name: S.baseRoute || 'collection' }); }
    openAlbum(a);
    return;
  }
  if ($('#modal').hidden === false) closeModalUi();
  renderPage(r);
}

function renderPage(r) {
  const main = $('#main');
  if (r.name === 'collection') readFiltersFromUrl();
  S.baseRoute = r.name === 'notfound' ? 'home' : r.name;
  const pages = { home: pageHome, collection: pageCollection, spin: pageSpin, crate: pageCrate, 'time-machine': pageTimeMachine, dna: pageDna, discover: pageDiscover, notfound: pageNotFound };
  const page = (pages[r.name] || pageNotFound)();
  main.innerHTML = page.html;
  lastRendered = r.name;
  for (const a of $$('.nav a')) a.toggleAttribute('aria-current', a.dataset.nav === r.name) || a.removeAttribute('aria-current');
  $$('.nav a').forEach((a) => (a.dataset.nav === r.name ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  document.title = page.title ? `${page.title} — ${siteName()}` : `${siteName()} — ${S.settings.tagline || 'A life measured in records.'}`;
  page.mount?.(main);
  if (!S._keepScroll) window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  S._keepScroll = false;
}

const siteName = () => `${S.settings.ownerName || 'Gil'}'s Record Room`;

/* ------------------------------------------------------------------ home */
function pageHome() {
  const st = S.stats, set = S.settings, sec = set.sections || {};
  const today = new Date().toISOString().slice(0, 10);
  const pinned = set.featured?.mode === 'pinned' && S.byId.get(set.featured.albumId);
  const feat = pinned || dailyPick(S.albums, today);
  const ns = set.nowSpinning?.albumId && S.byId.get(set.nowSpinning.albumId);
  const recent = [...S.albums].filter((a) => a.addedDate).sort((x, y) => y.addedDate.localeCompare(x.addedDate) || (y.source?.row ?? 0) - (x.source?.row ?? 0)).slice(0, 14);
  const withArt = S.albums.filter((a) => a.coverStatus === 'verified');
  const pool = shuffle(withArt.length >= 16 ? withArt : S.albums).slice(0, 36);
  const rowA = pool.slice(0, 18), rowB = pool.slice(18, 36);
  const [d, m] = [today.slice(8), MONTHS[+today.slice(5, 7) - 1]];
  const html = `
  <section class="hero">
    <div class="wrap hero-grid">
      <div>
        <p class="kicker">A personal vinyl collection</p>
        <h1 class="display hero-title"><span class="script">${esc(siteName())}</span>${heroTagline(set.tagline)}</h1>
        <div class="hero-intro">
          ${set.intro?.heading ? `<h2>${esc(set.intro.heading)}</h2>` : ''}
          ${set.intro?.body ? `<p>${esc(set.intro.body)}</p>` : ''}
        </div>
        <div class="btn-row">
          <a class="btn btn-primary" href="${href('collection')}" data-link>Explore the full collection ${ICON.arrow}</a>
          <a class="btn" href="${href('spin')}" data-link>Spin a record</a>
          <button class="btn" type="button" data-action="share">${ICON.share} Share</button>
        </div>
      </div>
      ${feat ? `<div class="hero-feature">
        <div class="hero-stamp" aria-hidden="true">${pinned ? '<span>Featured</span><b>★</b><span>pick</span>' : `<span>Album of<br>the day</span><b>${+d}</b><span>${m}</span>`}</div>
        <div class="feature-card">
          <a href="${href('album', feat.id)}" data-album="${esc(feat.id)}" aria-label="Open ${esc(feat.title)}">${peek(feat, { size: 500, eager: true, rolling: true, out: true, sizes: '(max-width: 900px) 80vw, 460px' })}</a>
        </div>
        <div class="feature-meta">
          <span class="tag">${pinned ? 'Featured album' : 'Album of the day'}</span>
          <h3 class="dir-auto" dir="auto">${esc(feat.title)}</h3>
          <span class="by dir-auto" dir="auto">${esc(feat._artist || 'Unknown artist')}</span>
          <span class="facts">${[feat._year, feat.label, feat.genres?.[0]].filter(Boolean).map(esc).join(' · ')}</span>
        </div>
      </div>` : ''}
    </div>
  </section>
  ${sec.stats !== false ? `<section class="stats-band" aria-label="Collection at a glance">
    <div class="wrap">
      <div class="stats">
        <div class="stat"><b>${fmtNum(st.albums)}</b><span>Albums</span></div>
        <div class="stat"><b>${fmtNum(st.records)}</b><span>Records</span></div>
        <div class="stat"><b>${fmtNum(st.uniqueArtists)}</b><span>Artists</span></div>
        <div class="stat"><b>${fmtNum(st.genres)}</b><span>Genres</span></div>
      </div>
    </div>
  </section>
  <p class="stats-note wrap">Counted live from the collection. Records = vinyl discs. ${st.unknown.artist ? `${st.unknown.artist} album${st.unknown.artist > 1 ? 's have' : ' has'} no artist credit and ${st.unknown.artist > 1 ? 'are' : 'is'} not counted as an artist; ` : ''}“Various” compilations aren't counted as artists. Genres are the ${st.genres} top-level genres (plus ${st.styles} styles).</p>` : ''}
  ${sec.nowSpinning !== false && ns ? `<section class="section"><div class="wrap">
    <div class="now-spinning">
      <div class="ns-deck">${vinyl(ns, { spin: 'spinning-slow' })}<span class="ns-arm" aria-hidden="true"></span></div>
      <div class="ns-body">
        <p class="kicker">Now spinning</p>
        <h3 class="dir-auto" dir="auto">${esc(ns.title)}</h3>
        <div class="by dir-auto" dir="auto">${esc(ns._artist || 'Unknown artist')}</div>
        ${set.nowSpinning.note ? `<p class="note dir-auto" dir="auto">“${esc(set.nowSpinning.note)}”</p>` : ''}
        ${set.nowSpinning.since ? `<div class="since">on the turntable since ${esc(fmtDate(set.nowSpinning.since.slice(0, 10)))}</div>` : ''}
      </div>
      <div style="display:grid;gap:14px;justify-items:end"><div class="ns-eq" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div><a class="btn btn-small" href="${href('album', ns.id)}" data-album="${esc(ns.id)}">Open</a></div>
    </div></div></section>` : ''}
  ${sec.recent !== false && recent.length ? `<section class="section"><div class="wrap">
    <div class="sec-head"><div><p class="kicker">Fresh off the shelf</p><h2 class="display h-sec">Recently added</h2></div>
      <a class="btn btn-small" href="${href('collection', null, { sort: 'added-desc' })}" data-link data-preset='{"sort":"added-desc"}'>See all by date added</a></div>
    <div class="shelf-wrap"><div class="shelf">${recent.map((a) => `<div>${card(a)}<span class="card-meta">added ${esc(fmtDate(a.addedDate))}</span></div>`).join('')}</div></div>
  </div></section>` : ''}
  ${sec.rotating !== false ? `<section class="section" aria-label="A rotating selection of covers">
    <div class="wrap"><div class="sec-head"><div><p class="kicker">On rotation</p><h2 class="display h-sec">A few from the stacks</h2></div><button class="btn btn-small" type="button" data-action="reshuffle">${ICON.shuffle} Reshuffle</button></div></div>
    <div class="marquee" data-marquee>
      <div class="marquee-row" style="--dur:${Math.max(40, rowA.length * 5)}s">${[...rowA, ...rowA].map((a) => coverButton(a)).join('')}</div>
      <div class="marquee-row rev" style="--dur:${Math.max(46, rowB.length * 6)}s">${[...rowB, ...rowB].map((a) => coverButton(a)).join('')}</div>
    </div>
  </section>` : ''}
  <section class="section"><div class="wrap">
    <div class="sec-head"><div><p class="kicker">Ways in</p><h2 class="display h-sec">Pull up a chair</h2></div></div>
    <div class="tiles">
      <a class="tile t-spin" href="${href('spin')}" data-link><span class="tile-art">${vinyl(feat, { spin: 'spinning-slow', label: false })}</span><div><h3>Spin the record</h3><p>Drop the needle and let chance pick tonight's album.</p></div><span class="go">Spin →</span></a>
      <a class="tile t-crate" href="${href('crate')}" data-link><span class="tile-art" aria-hidden="true">${shuffle(S.albums).slice(0, 4).map((a) => { const [bg] = PALETTES[hashStr(a.id + '|' + a.title) % PALETTES.length]; return `<span style="background:${bg}"></span>`; }).join('')}</span><div><h3>Dig the crate</h3><p>Flip through the sleeves one by one, like a Saturday at the record shop.</p></div><span class="go">Flip →</span></a>
      <a class="tile t-time" href="${href('time-machine')}" data-link><span class="tile-art" aria-hidden="true">’${String(S.stats.decadesOriginal[0]?.[0] ?? 1960).slice(2)}</span><div><h3>Music time machine</h3><p>Travel the collection year by year.</p></div><span class="go">Travel →</span></a>
      <a class="tile t-dna" href="${href('dna')}" data-link><span class="tile-art" aria-hidden="true">${[40, 70, 52, 90, 64].map((h) => `<i style="height:${h}%"></i>`).join('')}</span><div><h3>My music DNA</h3><p>Decades, artists, genres and labels, counted.</p></div><span class="go">Read →</span></a>
      <a class="tile t-disc" href="${href('discover')}" data-link><span class="tile-art">${vinyl(null, { label: false })}</span><div><h3>Discover</h3><p>A random pull by decade, artist or genre.</p></div><span class="go">Dig →</span></a>
    </div>
  </div></section>`;
  return {
    html,
    mount(main) {
      main.addEventListener('click', (e) => {
        const b = e.target.closest('[data-action="reshuffle"]');
        if (b) { S._keepScroll = true; const y = scrollY; renderPage({ name: 'home' }); window.scrollTo(0, y); }
      });
    },
  };
}

function heroTagline(t) {
  const tag = t || 'A life measured in records.';
  if (tag === 'A life measured in records.') return 'A life <span class="and">measured</span> in records.';
  return esc(tag);
}

/* ------------------------------------------------------------------ collection */
function optionCounts(fn) {
  const m = new Map();
  for (const a of S.albums) for (const v of fn(a)) if (v != null && v !== '') m.set(v, (m.get(v) || 0) + 1);
  return m;
}

function filteredAlbums(f = S.filters) {
  const q = norm(f.q);
  const terms = q ? q.split(' ') : [];
  let list = S.albums.filter((a) => {
    if (f.fav && !a.favorite) return false;
    if (f.decade) { if (f.decade === 'unknown' ? a._year : String(decadeOf(a._year)) !== f.decade) return false; }
    if (f.genre && !(a.genres || []).includes(f.genre) && !(a.styles || []).includes(f.genre)) return false;
    if (f.artist && !a._artists.some((x) => norm(x) === norm(f.artist))) return false;
    if (f.label && (a.label || '') !== f.label) return false;
    if (terms.length && !terms.every((t) => a._search.includes(t))) return false;
    return true;
  });
  const by = {
    artist: (x, y) => x._sortArtist.localeCompare(y._sortArtist) || (x._year || 9999) - (y._year || 9999) || x._sortTitle.localeCompare(y._sortTitle),
    title: (x, y) => x._sortTitle.localeCompare(y._sortTitle) || x._sortArtist.localeCompare(y._sortArtist),
    'year-asc': (x, y) => (x._year || 9999) - (y._year || 9999) || x._sortArtist.localeCompare(y._sortArtist),
    'year-desc': (x, y) => (y._year || 0) - (x._year || 0) || x._sortArtist.localeCompare(y._sortArtist),
    'added-desc': (x, y) => (y.addedDate || '').localeCompare(x.addedDate || '') || (y.source?.row ?? 0) - (x.source?.row ?? 0),
    'added-asc': (x, y) => (x.addedDate || '9999').localeCompare(y.addedDate || '9999') || (x.source?.row ?? 0) - (y.source?.row ?? 0),
  };
  list.sort(by[f.sort] || by.artist);
  return list;
}

function selectHtml(name, label, entries, value, allLabel) {
  return `<label class="field"><span>${esc(label)}</span><select class="select" name="${name}">
    <option value="">${esc(allLabel)}</option>
    ${entries.map(([v, n, lab]) => `<option value="${esc(v)}"${String(v) === String(value) ? ' selected' : ''}>${esc(lab ?? v)}${n != null ? ` (${n})` : ''}</option>`).join('')}
  </select></label>`;
}

function pageCollection() {
  const f = S.filters;
  const decades = optionCounts((a) => [a._year ? String(decadeOf(a._year)) : 'unknown']);
  const decadeEntries = [...decades.entries()].filter(([k]) => k !== 'unknown').sort((x, y) => x[0] - y[0]).map(([k, n]) => [k, n, `${k}s`]);
  if (decades.get('unknown')) decadeEntries.push(['unknown', decades.get('unknown'), 'Year unknown']);
  const genres = optionCounts((a) => a.genres || []);
  const styles = optionCounts((a) => a.styles || []);
  const artists = new Map(); for (const a of S.albums) for (const x of a._artists) if (isCountableArtist(x) || norm(x) === 'various') { const k = norm(x); const e = artists.get(k) || { name: x, n: 0 }; e.n++; artists.set(k, e); }
  const labels = optionCounts((a) => [a.label]);
  const genreOpts = `<label class="field"><span>Genre or style</span><select class="select" name="genre"><option value="">All genres</option>
    <optgroup label="Genres">${[...genres.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([g, n]) => `<option value="${esc(g)}"${g === f.genre ? ' selected' : ''}>${esc(g)} (${n})</option>`).join('')}</optgroup>
    <optgroup label="Styles">${[...styles.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([g, n]) => `<option value="${esc(g)}"${g === f.genre ? ' selected' : ''}>${esc(g)} (${n})</option>`).join('')}</optgroup></select></label>`;
  const html = `
  <div class="wrap">
    <header class="page-head">
      <p class="kicker">The full collection</p>
      <h1 class="display h-page">Every record <em>on the shelf.</em></h1>
      <p class="lede">${fmtNum(S.stats.albums)} albums on ${fmtNum(S.stats.records)} discs. Search, filter, sort, or flip through them crate-style.</p>
    </header>
    <div class="toolbar" role="search">
      <div class="toolbar-top">
        <label class="search"><span class="sr">Search albums or artists</span>${ICON.search}<input class="input" type="search" name="q" placeholder="Search album, artist or label…" value="${esc(f.q)}" autocomplete="off" spellcheck="false"></label>
        <div class="seg" role="group" aria-label="View">
          ${[['grid', 'Grid', ICON.grid], ['list', 'List', ICON.list], ['crate', 'Crate', ICON.crate]].map(([v, l, i]) => `<button type="button" data-view="${v}" aria-pressed="${f.view === v}">${i}<span>${l}</span></button>`).join('')}
        </div>
      </div>
      <div class="filters">
        ${selectHtml('decade', 'Decade', decadeEntries, f.decade, 'All decades')}
        ${genreOpts}
        ${selectHtml('artist', 'Artist', [...artists.values()].sort((x, y) => norm(x.name).localeCompare(norm(y.name))).map((e) => [e.name, e.n]), f.artist, 'All artists')}
        ${selectHtml('label', 'Label', [...labels.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([l, n]) => [l, n]), f.label, 'All labels')}
        <label class="field"><span>Sort by</span><select class="select" name="sort">
          ${[['artist', 'Artist A–Z'], ['title', 'Title A–Z'], ['year-asc', 'Year · oldest first'], ['year-desc', 'Year · newest first'], ['added-desc', 'Date added · newest'], ['added-asc', 'Date added · oldest']].map(([v, l]) => `<option value="${v}"${f.sort === v ? ' selected' : ''}>${l}</option>`).join('')}
        </select></label>
      </div>
      <div class="toolbar-foot">
        <span class="count" data-count></span>
        <span style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">
          <label class="check"><input type="checkbox" name="fav"${f.fav ? ' checked' : ''}> Favourites only</label>
          <button class="linkish" type="button" data-action="clear-filters">Clear all</button>
        </span>
      </div>
    </div>
    <p class="basis-note" style="margin:12px 2px 0">Years and decades use the album's first release date from MusicBrainz where it's verified, otherwise the year of the pressing you own.</p>
    <div class="results" data-results></div>
  </div>`;
  return {
    title: 'Collection',
    html,
    mount(main) {
      const tb = $('.toolbar', main);
      let t;
      tb.addEventListener('input', (e) => {
        const el = e.target;
        if (el.name === 'q') { clearTimeout(t); t = setTimeout(() => { f.q = el.value; writeFiltersToUrl(); drawResults(); }, 110); }
      });
      tb.addEventListener('change', (e) => {
        const el = e.target;
        if (['decade', 'genre', 'artist', 'label', 'sort'].includes(el.name)) f[el.name] = el.value;
        if (el.name === 'fav') f.fav = el.checked;
        writeFiltersToUrl(); drawResults();
      });
      tb.addEventListener('click', (e) => {
        const v = e.target.closest('[data-view]');
        if (v) { f.view = v.dataset.view; $$('[data-view]', tb).forEach((b) => b.setAttribute('aria-pressed', b === v)); writeFiltersToUrl(); drawResults(); }
        if (e.target.closest('[data-action="clear-filters"]')) {
          Object.assign(f, { q: '', decade: '', genre: '', artist: '', label: '', fav: false });
          $$('select', tb).forEach((s) => { if (s.name !== 'sort') s.value = ''; });
          $('input[name=q]', tb).value = ''; $('input[name=fav]', tb).checked = false;
          writeFiltersToUrl(); drawResults();
        }
      });
      drawResults();
    },
  };
}

function drawResults() {
  const box = $('[data-results]');
  if (!box) return;
  const list = filteredAlbums();
  S.listContext = list.map((a) => a.id);
  const n = list.length, total = S.albums.length;
  $('[data-count]').innerHTML = n === total ? `Showing all <b>${fmtNum(n)}</b> albums` : `<b>${fmtNum(n)}</b> of ${fmtNum(total)} albums`;
  if (!n) {
    box.innerHTML = `<div class="empty">${vinyl(null, { label: false })}<p>No records match. Try clearing a filter.</p></div>`;
    return;
  }
  if (S.filters.view === 'list') {
    box.innerHTML = `<div class="list" role="list">
      <div class="row list-head" aria-hidden="true"><span></span><span>Title</span><span>Artist</span><span>Year</span><span>Genre</span><span>Label</span><span>Added</span></div>
      ${list.map((a) => `<a class="row" role="listitem" href="${href('album', a.id)}" data-album="${esc(a.id)}">
        ${sleeve(a, { sizes: '56px' })}
        <span class="t dir-auto" dir="auto">${a.favorite ? '<span class="fav">★ </span>' : ''}${esc(a.title)}</span>
        <span class="a dir-auto" dir="auto">${esc(a._artist || 'Unknown artist')}</span>
        <span class="y">${a._year || '—'}</span>
        <span class="g">${esc((a.genres || []).join(', ') || '—')}</span>
        <span class="l">${esc(a.label || '—')}</span>
        <span class="ad">${a.addedDate ? esc(fmtDate(a.addedDate)) : '—'}</span>
      </a>`).join('')}</div>`;
  } else if (S.filters.view === 'crate') {
    box.innerHTML = crateHtml();
    mountCrate(box, list, 0);
  } else {
    box.innerHTML = `<div class="grid">${list.map(card).join('')}</div>`;
  }
}

/* ------------------------------------------------------------------ crate */
function crateHtml(withFilters = false) {
  return `<div class="crate" tabindex="0" aria-roledescription="record crate" aria-label="Record crate. Use left and right arrow keys to flip, Enter to open.">
    <div class="crate-stage" data-stage><div class="crate-box"></div><span class="crate-stamp">${esc(siteName())}</span></div>
    <div class="crate-caption" aria-live="polite" data-caption></div>
    <div class="crate-controls">
      <button class="round-btn" type="button" data-crate="prev" aria-label="Previous record">${ICON.left}</button>
      <input type="range" min="0" value="0" data-crate="scrub" aria-label="Position in crate">
      <button class="round-btn" type="button" data-crate="next" aria-label="Next record">${ICON.right}</button>
      <span class="crate-pos" data-pos></span>
    </div>
  </div>`;
}

function mountCrate(root, list, start = 0) {
  const stage = $('[data-stage]', root), cap = $('[data-caption]', root), pos = $('[data-pos]', root), scrub = $('[data-crate="scrub"]', root), crate = $('.crate', root);
  let i = Math.min(Math.max(0, start), list.length - 1);
  scrub.max = String(Math.max(0, list.length - 1));
  const items = new Map();
  const WINDOW_BACK = 2, WINDOW_FWD = 9;
  function place() {
    const keep = new Set();
    for (let k = i - WINDOW_BACK; k <= i + WINDOW_FWD; k++) {
      if (k < 0 || k >= list.length) continue;
      keep.add(k);
      let el = items.get(k);
      if (!el) {
        el = document.createElement('div');
        el.className = 'crate-item';
        el.dataset.k = k;
        el.innerHTML = sleeve(list[k], { size: 500, sizes: '300px' });
        el.style.opacity = '0';
        stage.appendChild(el);
        items.set(k, el);
        el.getBoundingClientRect();
      }
      const d = k - i;
      let tf, op = 1, z, filt = '';
      if (d < 0) { tf = `translateY(12%) translateZ(140px) rotateX(64deg)`; op = 0; z = 50; }
      else if (d === 0) { tf = `translateY(-6%) translateZ(30px) rotateX(-3deg)`; z = 40; }
      else { tf = `translateY(${-6 - d * 6.5}%) translateZ(${-d * 34}px) rotateX(-9deg)`; z = 25 - d; filt = `brightness(${1 - Math.min(d, 8) * .07})`; }
      el.style.transform = tf; el.style.opacity = String(op); el.style.zIndex = String(z); el.style.filter = filt;
      el.classList.toggle('front', d === 0);
      el.setAttribute('aria-hidden', d === 0 ? 'false' : 'true');
    }
    for (const [k, el] of items) if (!keep.has(k)) { el.remove(); items.delete(k); }
    const a = list[i];
    cap.innerHTML = `<h3 class="dir-auto" dir="auto">${esc(a.title)}</h3><p class="dir-auto" dir="auto">${esc(a._artist || 'Unknown artist')}${a._year ? ' · ' + a._year : ''}${a.genres?.[0] ? ' · ' + esc(a.genres[0]) : ''}</p><p><a class="linkish" href="${href('album', a.id)}" data-album="${esc(a.id)}">Pull it out →</a></p>`;
    pos.textContent = `${i + 1} / ${list.length}`;
    scrub.value = String(i);
    S.crateIndex = i;
  }
  const go = (n) => { const ni = Math.min(Math.max(0, n), list.length - 1); if (ni !== i) { i = ni; place(); } };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-crate]');
    if (b?.dataset.crate === 'prev') go(i - 1);
    if (b?.dataset.crate === 'next') go(i + 1);
    const it = e.target.closest('.crate-item');
    if (it) { const k = +it.dataset.k; if (k === i) openAlbumFromApp(list[i]); else go(k); }
  });
  scrub.addEventListener('input', () => go(+scrub.value));
  crate.addEventListener('keydown', (e) => {
    if (e.target.matches('input')) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); go(i + 1); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); go(i - 1); }
    if (e.key === 'Home') { e.preventDefault(); go(0); }
    if (e.key === 'End') { e.preventDefault(); go(list.length - 1); }
    if (e.key === 'Enter') { e.preventDefault(); openAlbumFromApp(list[i]); }
  });
  let wheelLock = 0;
  stage.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) < Math.abs(e.deltaX) && Math.abs(e.deltaX) < 8) return;
    const now = Date.now();
    if (now - wheelLock < 140) { e.preventDefault(); return; }
    const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(delta) < 4) return;
    e.preventDefault(); wheelLock = now; go(i + (delta > 0 ? 1 : -1));
  }, { passive: false });
  let sx = null;
  stage.addEventListener('pointerdown', (e) => { sx = e.clientX; });
  stage.addEventListener('pointerup', (e) => { if (sx == null) return; const dx = e.clientX - sx; sx = null; if (Math.abs(dx) > 40) go(i + (dx < 0 ? 1 : -1)); });
  place();
}

function pageCrate() {
  const decs = [...new Set(S.albums.map((a) => decadeOf(a._year)).filter(Boolean))].sort();
  const genres = [...new Set(S.albums.flatMap((a) => a.genres || []))].sort();
  const html = `<div class="wrap">
    <header class="page-head"><p class="kicker">Record crate</p><h1 class="display h-page">Flip through <em>the crate.</em></h1>
      <p class="lede">One sleeve at a time. Use the arrows, swipe, scroll or your keyboard; click the front record to pull it out.</p></header>
    <div class="spin-options" style="margin:0 0 10px">
      <label class="field"><span>Crate</span><select class="select" data-crate-filter>
        <option value="all">Whole collection (shuffled)</option>
        <option value="az">Whole collection (A–Z)</option>
        <option value="fav">Favourites</option>
        <optgroup label="Decade">${decs.map((d) => `<option value="d:${d}">${d}s</option>`).join('')}</optgroup>
        <optgroup label="Genre">${genres.map((g) => `<option value="g:${esc(g)}">${esc(g)}</option>`).join('')}</optgroup>
      </select></label>
    </div>
    <div data-crate-root>${crateHtml()}</div>
  </div>`;
  return {
    title: 'Record Crate', html,
    mount(main) {
      const sel = $('[data-crate-filter]', main), root = $('[data-crate-root]', main);
      const build = () => {
        const v = sel.value;
        let list = S.albums;
        if (v === 'fav') list = list.filter((a) => a.favorite);
        if (v.startsWith('d:')) list = list.filter((a) => String(decadeOf(a._year)) === v.slice(2));
        if (v.startsWith('g:')) list = list.filter((a) => (a.genres || []).includes(v.slice(2)));
        list = v === 'az' ? filteredAlbums({ ...S.filters, q: '', decade: '', genre: '', artist: '', label: '', fav: false, sort: 'artist' }) : shuffle(list);
        if (!list.length) { root.innerHTML = `<div class="empty">${vinyl(null, { label: false })}<p>This crate is empty.</p></div>`; return; }
        root.innerHTML = crateHtml();
        S.listContext = list.map((a) => a.id);
        mountCrate(root, list, 0);
      };
      sel.addEventListener('change', build);
      build();
    },
  };
}

/* ------------------------------------------------------------------ spin */
function pageSpin() {
  const decs = [...new Set(S.albums.map((a) => decadeOf(a._year)).filter(Boolean))].sort();
  const genres = [...new Set(S.albums.flatMap((a) => a.genres || []))].sort();
  const html = `<div class="wrap">
    <header class="page-head"><p class="kicker">Spin the record</p><h1 class="display h-page">Let the needle <em>decide.</em></h1>
      <p class="lede">Hit spin (or click the record). It slows down, the arm drops, and tonight's album is chosen at random from the shelf.</p></header>
    <div class="spin-layout">
      <div class="deck" data-deck>
        <div class="platter"><button class="vinyl" type="button" data-action="spin" aria-label="Spin the record"><span class="vinyl-label"><span class="lbl-text">${esc(siteName())}</span></span></button></div>
        <div class="tonearm" aria-hidden="true"><span class="pivot"></span><span class="bar"></span><span class="head"></span></div>
        <span class="knob" aria-hidden="true"></span><span class="led" aria-hidden="true"></span>
      </div>
      <div>
        <div class="spin-result" data-result aria-live="polite">
          <p class="kicker">Ready when you are</p>
          <h2>Which record tonight?</h2>
          <p class="by">${fmtNum(S.albums.length)} albums in the pool.</p>
        </div>
        <div class="spin-options">
          <label class="field"><span>Pick from</span><select class="select" data-pool>
            <option value="all">Whole collection</option>
            ${S.stats.favorites ? '<option value="fav">Favourites</option>' : ''}
            <optgroup label="Decade">${decs.map((d) => `<option value="d:${d}">${d}s</option>`).join('')}</optgroup>
            <optgroup label="Genre">${genres.map((g) => `<option value="g:${esc(g)}">${esc(g)}</option>`).join('')}</optgroup>
          </select></label>
          <button class="btn btn-primary" type="button" data-action="spin">Spin</button>
        </div>
      </div>
    </div>
  </div>`;
  return {
    title: 'Spin the Record', html,
    mount(main) {
      const deck = $('[data-deck]', main), rec = $('.platter .vinyl', main), out = $('[data-result]', main), pool = $('[data-pool]', main);
      let busy = false;
      const poolList = () => {
        const v = pool.value; let l = S.albums;
        if (v === 'fav') l = l.filter((a) => a.favorite);
        if (v.startsWith('d:')) l = l.filter((a) => String(decadeOf(a._year)) === v.slice(2));
        if (v.startsWith('g:')) l = l.filter((a) => (a.genres || []).includes(v.slice(2)));
        return l;
      };
      pool.addEventListener('change', () => { if (!busy) out.querySelector('.by') && (out.querySelector('.by').textContent = `${fmtNum(poolList().length)} albums in the pool.`); });
      main.addEventListener('click', (e) => {
        if (!e.target.closest('[data-action="spin"]') || busy) return;
        const list = poolList();
        if (!list.length) return;
        busy = true;
        const a = pickRandom(list, S.spinLast); S.spinLast = a.id;
        deck.classList.remove('playing');
        rec.classList.remove('whirl'); void rec.offsetWidth;
        rec.style.setProperty('--turns', `${(5 + Math.floor(Math.random() * 3)) * 360 + Math.floor(Math.random() * 360)}deg`);
        rec.classList.add('whirl');
        out.innerHTML = `<p class="kicker">Spinning…</p><h2 style="opacity:.35">· · ·</h2>`;
        const done = () => {
          const lbl = $('.vinyl-label', rec);
          const src = coverUrl(a, 250);
          lbl.innerHTML = src ? `<img data-cover alt="" src="${src}" decoding="async" referrerpolicy="no-referrer">` : `<span class="lbl-text dir-auto" dir="auto">${esc(a.title)}</span>`;
          deck.classList.add('playing');
          out.innerHTML = `<div class="reveal" style="display:grid;gap:16px">
            <p class="kicker">Tonight's record</p>
            <a href="${href('album', a.id)}" data-album="${esc(a.id)}">${sleeve(a, { size: 500, sizes: '300px' })}</a>
            <div><h2 class="dir-auto${[...a.title].length > 34 ? ' long' : ''}" dir="auto">${esc(a.title)}</h2><div class="by dir-auto" dir="auto">${esc(a._artist || 'Unknown artist')}</div>
            <div class="card-meta">${[a._year, a.label, ...(a.genres || []).slice(0, 2)].filter(Boolean).map(esc).join(' · ')}</div></div>
            <div class="btn-row"><a class="btn btn-primary" href="${href('album', a.id)}" data-album="${esc(a.id)}">Open album</a><button class="btn" type="button" data-action="spin">Spin again</button></div>
          </div>`;
          busy = false;
        };
        if (reduceMotion()) done(); else setTimeout(done, 2600);
      });
    },
  };
}

/* ------------------------------------------------------------------ time machine */
function tmYear(a, basis) {
  if (basis === 'original') return a.originalYear || null;
  if (basis === 'pressing') return a.pressingYear || null;
  return a._year || null;
}

function pageTimeMachine() {
  const tm = S.tm;
  const html = `<div class="wrap">
    <header class="page-head"><p class="kicker">Music time machine</p><h1 class="display h-page">Travel through <em>the decades.</em></h1>
      <p class="lede">Every album placed on the timeline by year. Pick a decade, then a year.</p></header>
    <div class="toolbar" style="gap:16px">
      <div style="display:flex;gap:14px;align-items:end;justify-content:space-between;flex-wrap:wrap">
        <div class="tm-dial" data-dial role="group" aria-label="Decade"></div>
        <div class="seg" role="group" aria-label="Date basis" data-basis>
          <button type="button" data-b="best" aria-pressed="${tm.basis === 'best'}">Best known</button>
          <button type="button" data-b="original" aria-pressed="${tm.basis === 'original'}">Original release</button>
          <button type="button" data-b="pressing" aria-pressed="${tm.basis === 'pressing'}">My pressing</button>
        </div>
      </div>
      <p class="basis-note" data-basis-note></p>
    </div>
    <div class="timeline" data-timeline tabindex="0" aria-label="Timeline of years"></div>
    <section data-tm-panel style="margin-top:20px"></section>
  </div>`;
  return {
    title: 'Music Time Machine', html,
    mount(main) {
      const dial = $('[data-dial]', main), tl = $('[data-timeline]', main), panel = $('[data-tm-panel]', main), note = $('[data-basis-note]', main);
      const draw = () => {
        const dated = S.albums.filter((a) => tmYear(a, tm.basis));
        const undated = S.albums.length - dated.length;
        const notes = {
          best: `Original release year from MusicBrainz when verified (${S.albums.filter((a) => a.originalYear).length} albums), otherwise the year of the pressing you own. ${undated} album${undated === 1 ? '' : 's'} with no known year ${undated === 1 ? 'is' : 'are'} left off the timeline.`,
          original: `Only albums whose first release date is verified on MusicBrainz: ${dated.length} of ${S.albums.length}. ${undated} not shown.`,
          pressing: `The year of the specific pressing in the collection, from the export: ${dated.length} of ${S.albums.length}. ${undated} not shown.`,
        };
        note.textContent = notes[tm.basis];
        if (!dated.length) { tl.innerHTML = ''; dial.innerHTML = ''; panel.innerHTML = ''; return; }
        const byYear = new Map();
        for (const a of dated) { const y = tmYear(a, tm.basis); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(a); }
        const years = [...byYear.keys()].sort((x, y) => x - y);
        const y0 = decadeOf(years[0]), y1 = years[years.length - 1];
        const decCounts = new Map();
        for (const y of years) decCounts.set(decadeOf(y), (decCounts.get(decadeOf(y)) || 0) + byYear.get(y).length);
        if (!tm.decade || !decCounts.has(tm.decade)) tm.decade = [...decCounts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
        dial.innerHTML = [...decCounts.entries()].sort((a, b) => a[0] - b[0]).map(([d, n]) => `<button type="button" data-dec="${d}" aria-pressed="${d === tm.decade}">${String(d).slice(0, 2) === '19' ? '’' + String(d).slice(2) : d}s<small>${n}</small></button>`).join('');
        let cols = '';
        for (let y = y0; y <= y1; y++) {
          const list = byYear.get(y) || [];
          const isDec = y % 10 === 0;
          if (!list.length) { cols += `<span class="tl-year empty-y${isDec ? ' decade' : ''}" aria-hidden="true"><span class="yl">${y}</span></span>`; continue; }
          const shown = list.slice(0, 6);
          cols += `<button type="button" class="tl-year${isDec ? ' decade' : ''}" data-year="${y}" aria-pressed="${tm.year === y}" aria-label="${y}: ${list.length} album${list.length > 1 ? 's' : ''}">
            ${shown.map((a) => `<span class="stack-item">${sleeve(a, { sizes: '30px' })}</span>`).join('')}
            ${list.length > 6 ? `<span class="more">+${list.length - 6}</span>` : ''}
            <span class="yl">${y}</span></button>`;
        }
        tl.innerHTML = `<div class="tl-track">${cols}</div>`;
        const showPanel = () => {
          let list, head;
          if (tm.year && byYear.get(tm.year)) {
            list = byYear.get(tm.year); head = `<div class="tm-year-head"><span class="big">${tm.year}</span><span><b>${list.length}</b> album${list.length > 1 ? 's' : ''} · <button class="linkish" type="button" data-dec="${decadeOf(tm.year)}">back to the ${decadeOf(tm.year)}s</button></span></div>`;
          } else {
            list = dated.filter((a) => decadeOf(tmYear(a, tm.basis)) === tm.decade).sort((x, y) => tmYear(x, tm.basis) - tmYear(y, tm.basis) || x._sortArtist.localeCompare(y._sortArtist));
            head = `<div class="tm-year-head"><span class="big">${tm.decade}s</span><span><b>${list.length}</b> album${list.length > 1 ? 's' : ''}</span></div>`;
          }
          S.listContext = list.map((a) => a.id);
          panel.innerHTML = head + `<div class="grid">${list.map((a) => card(a).replace('<span class="card-meta">', `<span class="card-meta">${a.originalYear && tm.basis !== 'pressing' ? '' : ''}`)).join('')}</div>`;
        };
        showPanel();
        const focusDecade = () => {
          const first = $(`.tl-year[data-year^="${String(tm.decade).slice(0, 3)}"]`, tl) || $(`.tl-year`, tl);
          if (first) tl.scrollTo({ left: Math.max(0, first.offsetLeft - 40), behavior: reduceMotion() ? 'auto' : 'smooth' });
        };
        focusDecade();
        main.onclick = (e) => {
          const b = e.target.closest('[data-b]');
          if (b) { tm.basis = b.dataset.b; tm.year = null; $$('[data-b]', main).forEach((x) => x.setAttribute('aria-pressed', x === b)); draw(); return; }
          const d = e.target.closest('[data-dec]');
          if (d) { tm.decade = +d.dataset.dec; tm.year = null; $$('[data-dec]', dial).forEach((x) => x.setAttribute('aria-pressed', +x.dataset.dec === tm.decade)); $$('.tl-year', tl).forEach((x) => x.setAttribute('aria-pressed', 'false')); showPanel(); focusDecade(); return; }
          const y = e.target.closest('.tl-year[data-year]');
          if (y) { tm.year = +y.dataset.year; tm.decade = decadeOf(tm.year); $$('.tl-year', tl).forEach((x) => x.setAttribute('aria-pressed', x === y)); $$('[data-dec]', dial).forEach((x) => x.setAttribute('aria-pressed', +x.dataset.dec === tm.decade)); showPanel(); panel.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); }
        };
      };
      draw();
    },
  };
}

/* ------------------------------------------------------------------ music DNA */
function hbars(entries, { max, onclick, limit = 10, nameFmt = (x) => x } = {}) {
  const top = entries.slice(0, limit);
  const m = max || Math.max(...top.map((e) => e[1]), 1);
  return `<div class="hbars">${top.map(([name, n], i) => `<${onclick ? 'button type="button"' : 'div'} class="hbar" ${onclick ? `data-filter="${onclick}" data-value="${esc(name)}"` : ''} title="${esc(name)}: ${n} album${n > 1 ? 's' : ''}">
    <span class="hbar-name dir-auto" dir="auto">${esc(nameFmt(name))}</span>
    <span class="hbar-track"><span class="hbar-fill" style="width:${(n / m) * 100}%;animation-delay:${i * 40}ms"></span></span>
    <span class="hbar-val">${n}</span></${onclick ? 'button' : 'div'}>`).join('')}</div>`;
}

function decadeChart(entries, unknown, basisLabel) {
  if (!entries.length) return '<p class="muted">No dated albums.</p>';
  const W = 560, H = 230, pl = 30, pb = 26, pt = 18;
  const max = Math.max(...entries.map((e) => e[1]));
  const step = Math.ceil(max / 4 / 5) * 5 || 1;
  const top = Math.ceil(max / step) * step;
  const bw = Math.min(54, (W - pl) / entries.length - 10);
  const gx = (W - pl) / entries.length;
  let g = '';
  for (let v = 0; v <= top; v += step) { const y = pt + (H - pt - pb) * (1 - v / top); g += `<line class="grid-l" x1="${pl}" x2="${W}" y1="${y}" y2="${y}"/><text x="${pl - 6}" y="${y + 4}" text-anchor="end">${v}</text>`; }
  const bars = entries.map(([d, n], i) => {
    const x = pl + gx * i + (gx - bw) / 2, h = (H - pt - pb) * (n / top), y = H - pb - h;
    const r = Math.min(4, h / 2);
    const path = `M${x},${H - pb} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${H - pb} Z`;
    return `<g><path class="bar" d="${path}"/><text class="val" x="${x + bw / 2}" y="${y - 6}" text-anchor="middle">${n}</text><text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${d}s</text><rect class="hit" x="${pl + gx * i}" y="${pt}" width="${gx}" height="${H - pt - pb}" data-tip="<b>${d}s</b><br><span class=m>${n} album${n > 1 ? 's' : ''} · ${esc(basisLabel)}</span>" data-filter="decade" data-value="${d}"/></g>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Albums by decade (${esc(basisLabel)}): ${entries.map(([d, n]) => `${d}s ${n}`).join(', ')}">${g}<line class="axis" x1="${pl}" x2="${W}" y1="${H - pb}" y2="${H - pb}"/>${bars}</svg>
    <p class="sub" style="margin:8px 0 0">${unknown ? `${unknown} album${unknown > 1 ? 's' : ''} without a known ${basisLabel === 'original release' ? 'original release year' : 'pressing year'} not shown.` : 'Every album has a known year on this basis.'}</p>`;
}

function growthChart(series) {
  if (series.length < 2) return '<p class="muted">Not enough dated additions to draw growth.</p>';
  const W = 900, H = 240, pl = 36, pr = 12, pt = 16, pb = 28;
  const max = series[series.length - 1].total;
  const step = Math.ceil(max / 4 / 10) * 10 || 1, top = Math.ceil(max / step) * step;
  const toDate = (m) => { const [y, mo] = m.split('-').map(Number); return y * 12 + (mo - 1); };
  const m0 = toDate(series[0].month), m1 = toDate(series[series.length - 1].month);
  const span = Math.max(1, m1 - m0);
  const X = (m) => pl + (W - pl - pr) * ((toDate(m) - m0) / span);
  const Y = (v) => pt + (H - pt - pb) * (1 - v / top);
  let g = '';
  for (let v = 0; v <= top; v += step) g += `<line class="grid-l" x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${pl - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
  // step line: total stays flat between months with additions
  let d = `M${X(series[0].month)},${Y(0)} L${X(series[0].month)},${Y(series[0].total)}`;
  for (let k = 1; k < series.length; k++) d += ` L${X(series[k].month)},${Y(series[k - 1].total)} L${X(series[k].month)},${Y(series[k].total)}`;
  const area = d + ` L${X(series[series.length - 1].month)},${Y(0)} Z`;
  const labels = []; for (let m = m0; m <= m1; m++) { const y = Math.floor(m / 12), mo = m % 12; if (span <= 14 || mo % 3 === 0) labels.push(`<text x="${pl + (W - pl - pr) * ((m - m0) / span)}" y="${H - 8}" text-anchor="middle">${MONTHS[mo]}${mo === 0 || m === m0 ? ' ’' + String(y).slice(2) : ''}</text>`); }
  const dots = series.map((s) => `<circle class="dot" cx="${X(s.month)}" cy="${Y(s.total)}" r="4.5"/>`).join('');
  const hits = series.map((s, k) => {
    const x0 = k === 0 ? pl : (X(series[k - 1].month) + X(s.month)) / 2;
    const x1 = k === series.length - 1 ? W - pr : (X(s.month) + X(series[k + 1].month)) / 2;
    const [y, mo] = s.month.split('-');
    return `<rect class="hit" x="${x0}" y="${pt}" width="${Math.max(1, x1 - x0)}" height="${H - pt - pb}" data-x="${X(s.month)}" data-tip="<b>${MONTHS[+mo - 1]} ${y}</b><br><span class=m>+${s.added} added · ${s.total} total</span>"/>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Collection size over time by month added, reaching ${max} albums" data-growth>${g}<line class="axis" x1="${pl}" x2="${W - pr}" y1="${Y(0)}" y2="${Y(0)}"/>${labels.join('')}<path class="area" d="${area}"/><path class="line" d="${d}"/>${dots}<line class="xhair" y1="${pt}" y2="${H - pb}" x1="-10" x2="-10"/>${hits}</svg>`;
}

function pageDna() {
  const st = S.stats, n = st.albums;
  const hours = st.lengthSec / 3600;
  const cov = [
    ['Cover art verified', st.covers.verified],
    ['Matched on MusicBrainz', st.matched],
    ['Original release year', n - st.unknown.originalYear],
    ['Pressing year', n - st.unknown.pressingYear],
    ['Genre', n - st.unknown.genre],
    ['Label', n - st.unknown.label],
    ['Running time', n - st.unknown.length],
    ['Date added', n - st.unknown.addedDate],
  ];
  const longest = S.albums.filter((a) => a.lengthSec).sort((x, y) => y.lengthSec - x.lengthSec)[0];
  const mostDiscs = S.albums.filter((a) => a.discs).sort((x, y) => y.discs - x.discs)[0];
  const html = `<div class="wrap">
    <header class="page-head"><p class="kicker">My music DNA</p><h1 class="display h-page">The collection, <em>counted.</em></h1>
      <p class="lede">Real statistics computed from all ${fmtNum(n)} albums. Anything the data doesn't say is shown as unknown — never estimated.</p></header>
    <div class="big-facts">
      <div class="big-fact"><b>${fmtNum(st.albums)}</b><span>albums</span><small>${fmtNum(st.favorites)} marked favourite</small></div>
      <div class="big-fact"><b>${fmtNum(st.records)}</b><span>vinyl discs</span><small>${st.discsUnknown ? `${st.discsUnknown} unknown` : 'disc count known for all'}</small></div>
      <div class="big-fact"><b>${fmtNum(st.uniqueArtists)}</b><span>unique artists</span><small>excl. “Various”${st.unknown.artist ? ` & ${st.unknown.artist} uncredited` : ''}</small></div>
      <div class="big-fact"><b>${hours >= 1 ? '≥ ' + Math.floor(hours) + ' h' : '—'}</b><span>of music, at least</span><small>running time known for ${st.lengthKnown} of ${n}</small></div>
    </div>
    <div class="dna-grid">
      <div class="panel"><h3>Albums by decade</h3>
        <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><p class="sub">Click a bar to browse that decade.</p>
        <div class="seg" role="group" aria-label="Decade basis" data-dbasis><button type="button" data-db="original" aria-pressed="true">Original release</button><button type="button" data-db="pressing" aria-pressed="false">My pressing</button></div></div>
        <div data-decades>${decadeChart(st.decadesOriginal, st.unknown.originalYear, 'original release')}</div>
      </div>
      <div class="panel"><h3>Top artists</h3><p class="sub">Albums per artist. Joint credits count for each artist.</p>${hbars(st.artistsTop.map((a) => [a.name, a.count]), { onclick: 'artist' })}</div>
      <div class="panel"><h3>Genre distribution</h3><p class="sub">Top-level genres. An album can carry several, so bars add up to more than ${n}.${st.unknown.genre ? ` ${st.unknown.genre} album${st.unknown.genre > 1 ? 's have' : ' has'} no genre.` : ''}</p>${hbars(st.genreTop, { onclick: 'genre', limit: 20 })}</div>
      <div class="panel"><h3>Top styles</h3><p class="sub">The finer-grained styles under those genres (${st.styles} in total).</p>${hbars(st.styleTop, { onclick: 'genre' })}</div>
      <div class="panel"><h3>Top labels</h3><p class="sub">Label names exactly as listed in the collection (${st.labels} labels).</p>${hbars(st.labelTop, { onclick: 'label' })}</div>
      <div class="panel"><h3>Extremes</h3><p class="sub">From the data in the export.</p>
        <div class="mini-list">
          ${longest ? mini(longest, `Longest running time: ${formatLength(longest.lengthSec)}`) : ''}
          ${mostDiscs ? mini(mostDiscs, `Most discs: ${mostDiscs.discs}`) : ''}
          ${st.oldestPressing[0] ? mini(st.oldestPressing[0], `Oldest pressing: ${st.oldestPressing[0].pressingYear}`) : ''}
          ${st.newestPressing[0] ? mini(st.newestPressing[0], `Newest pressing: ${st.newestPressing[0].pressingYear}`) : ''}
        </div></div>
      <div class="panel third"><h3>Oldest music</h3><p class="sub">Earliest first-release dates (MusicBrainz).</p><div class="mini-list">${st.oldestOriginal.map((a) => mini(a, `${fmtDate(a.originalDate) || a.originalYear} · ${a._artist || 'Unknown artist'}`)).join('') || '<p class="muted">Unknown</p>'}</div></div>
      <div class="panel third"><h3>Newest music</h3><p class="sub">Latest first-release dates (MusicBrainz).</p><div class="mini-list">${st.newestOriginal.map((a) => mini(a, `${fmtDate(a.originalDate) || a.originalYear} · ${a._artist || 'Unknown artist'}`)).join('') || '<p class="muted">Unknown</p>'}</div></div>
      <div class="panel third"><h3>Oldest pressings</h3><p class="sub">The physical records with the earliest pressing year.</p><div class="mini-list">${st.oldestPressing.map((a) => mini(a, `${a.pressingYear} pressing · ${a._artist || 'Unknown artist'}`)).join('')}</div></div>
      <div class="panel wide"><h3>Collection growth</h3><p class="sub">Total albums by the month they were added to the collection (from the export's “Added Date”; ${st.unknown.addedDate ? `${st.unknown.addedDate} without a date not shown` : 'all albums dated'}).</p>${growthChart(st.growth)}</div>
      <div class="panel wide"><h3>What we know — and what we don't</h3><p class="sub">How much of the collection each statistic is based on. Bars show albums with that information.</p>
        <div class="coverage">${cov.map(([l, k]) => `<div class="cov"><span>${l}</span><span class="cov-track"><span class="cov-fill" style="width:${(k / n) * 100}%"></span></span><span>${k} / ${n}</span></div>`).join('')}</div>
        <div class="legend-note"><span><i style="background:var(--ink-2)"></i>known</span><span><i style="background:repeating-linear-gradient(135deg,var(--paper-3) 0 3px,transparent 3px 6px);border:1px solid var(--line)"></i>unknown — not estimated</span></div>
      </div>
    </div>
  </div>`;
  return {
    title: 'My Music DNA', html,
    mount(main) {
      main.addEventListener('click', (e) => {
        const b = e.target.closest('[data-db]');
        if (b) {
          $$('[data-db]', main).forEach((x) => x.setAttribute('aria-pressed', x === b));
          const orig = b.dataset.db === 'original';
          $('[data-decades]', main).innerHTML = orig ? decadeChart(st.decadesOriginal, st.unknown.originalYear, 'original release') : decadeChart(st.decadesPressing, st.unknown.pressingYear, 'pressing year');
          return;
        }
        const f = e.target.closest('[data-filter]');
        if (f) { closeTip(); goCollectionWith({ [f.dataset.filter]: f.dataset.value }); }
      });
      bindTips(main);
    },
  };
}

/* chart tooltips */
let tipEl;
function bindTips(root) {
  root.addEventListener('pointermove', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) { closeTip(); return; }
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'tip'; document.body.appendChild(tipEl); }
    tipEl.innerHTML = t.dataset.tip;
    const r = t.getBoundingClientRect();
    const svg = t.closest('svg');
    let x = e.clientX;
    if (t.dataset.x && svg) {
      const vb = svg.viewBox.baseVal, sr = svg.getBoundingClientRect();
      x = sr.left + (+t.dataset.x) * (sr.width / vb.width);
      const xh = $('.xhair', svg); if (xh) { xh.setAttribute('x1', t.dataset.x); xh.setAttribute('x2', t.dataset.x); }
    }
    tipEl.style.left = `${Math.min(Math.max(x, 140), innerWidth - 140)}px`;
    tipEl.style.top = `${Math.max(r.top, 60)}px`;
  });
  root.addEventListener('pointerleave', closeTip);
}
function closeTip() { if (tipEl) { tipEl.remove(); tipEl = null; } $$('.xhair').forEach((x) => { x.setAttribute('x1', -10); x.setAttribute('x2', -10); }); }

/* ------------------------------------------------------------------ discover */
function pageDiscover() {
  const decs = new Map(); for (const a of S.albums) if (a._year) { const d = decadeOf(a._year); decs.set(d, (decs.get(d) || 0) + 1); }
  const gen = new Map(); for (const a of S.albums) for (const g of a.genres || []) gen.set(g, (gen.get(g) || 0) + 1);
  const art = new Map(); for (const a of S.albums) for (const x of a._artists) if (isCountableArtist(x)) { const k = norm(x); const e = art.get(k) || { name: x, n: 0 }; e.n++; art.set(k, e); }
  const html = `<div class="wrap">
    <header class="page-head"><p class="kicker">Discover my collection</p><h1 class="display h-page">Pull something <em>you forgot.</em></h1>
      <p class="lede">Choose a decade, an artist or a genre and get a random record from that corner of the shelf.</p>
      <div class="btn-row" style="margin-top:20px"><button class="btn btn-primary" type="button" data-surprise>${ICON.shuffle} Surprise me</button></div>
      <div data-out="surprise" style="max-width:560px;margin-top:6px"></div></header>
    <div class="disc-grid">
      <div class="disc-card"><p class="kicker">By decade</p><h3>Pick an era</h3>
        <div class="chips">${[...decs.entries()].sort((a, b) => a[0] - b[0]).map(([d, n]) => `<button class="chip" type="button" data-pick="decade" data-v="${d}" aria-pressed="false">${d}s · ${n}</button>`).join('')}</div>
        <div data-out="decade"><p class="disc-hint">Choose a decade.</p></div></div>
      <div class="disc-card"><p class="kicker">By artist</p><h3>Pick an artist</h3>
        <select class="select" data-pick-select="artist"><option value="">Choose an artist…</option>${[...art.values()].sort((x, y) => norm(x.name).localeCompare(norm(y.name))).map((e) => `<option value="${esc(e.name)}">${esc(e.name)} (${e.n})</option>`).join('')}</select>
        <div data-out="artist"><p class="disc-hint">Choose an artist.</p></div></div>
      <div class="disc-card"><p class="kicker">By genre</p><h3>Pick a genre</h3>
        <div class="chips">${[...gen.entries()].sort((a, b) => b[1] - a[1]).map(([g, n]) => `<button class="chip" type="button" data-pick="genre" data-v="${esc(g)}" aria-pressed="false">${esc(g)} · ${n}</button>`).join('')}</div>
        <div data-out="genre"><p class="disc-hint">Choose a genre.</p></div></div>
    </div>
  </div>`;
  const last = {};
  const show = (main, kind, pool, label) => {
    const out = $(`[data-out="${kind}"]`, main);
    const a = pickRandom(pool, last[kind]);
    if (!a) { out.innerHTML = '<p class="disc-hint">Nothing here.</p>'; return; }
    last[kind] = a.id;
    out.innerHTML = `<div class="disc-out reveal">
      <a href="${href('album', a.id)}" data-album="${esc(a.id)}">${sleeve(a, { sizes: '112px' })}</a>
      <div><h4 class="dir-auto" dir="auto">${esc(a.title)}</h4><p class="dir-auto" dir="auto">${esc(a._artist || 'Unknown artist')}</p>
        <div class="facts">${[a._year, a.genres?.[0], a.label].filter(Boolean).map(esc).join(' · ')}</div>
        <div class="btn-row" style="margin-top:10px"><button class="btn btn-small" type="button" data-again="${kind}"${pool.length > 1 ? '' : ' disabled title="Only one album here"'}>Another</button><a class="btn btn-small" href="${href('album', a.id)}" data-album="${esc(a.id)}">Open</a></div>
        <p class="facts" style="margin-top:6px">${pool.length} album${pool.length > 1 ? 's' : ''} ${esc(label)}</p></div></div>`;
  };
  return {
    title: 'Discover', html,
    mount(main) {
      const cur = {};
      const poolFor = (kind, v) => kind === 'decade' ? S.albums.filter((a) => String(decadeOf(a._year)) === String(v))
        : kind === 'genre' ? S.albums.filter((a) => (a.genres || []).includes(v))
          : kind === 'artist' ? S.albums.filter((a) => a._artists.some((x) => norm(x) === norm(v))) : S.albums;
      const lab = (kind, v) => kind === 'decade' ? `from the ${v}s` : kind === 'surprise' ? 'in the whole collection' : `in ${v}`;
      main.addEventListener('click', (e) => {
        const p = e.target.closest('[data-pick]');
        if (p) { const k = p.dataset.pick; cur[k] = p.dataset.v; $$(`[data-pick="${k}"]`, main).forEach((c) => c.setAttribute('aria-pressed', c === p)); show(main, k, poolFor(k, cur[k]), lab(k, cur[k])); S.listContext = poolFor(k, cur[k]).map((a) => a.id); }
        const ag = e.target.closest('[data-again]');
        if (ag) { const k = ag.dataset.again; show(main, k, poolFor(k, cur[k]), lab(k, cur[k])); }
        if (e.target.closest('[data-surprise]')) { cur.surprise = 'all'; show(main, 'surprise', S.albums, lab('surprise')); S.listContext = S.albums.map((a) => a.id); }
      });
      $('[data-pick-select="artist"]', main).addEventListener('change', (e) => { if (!e.target.value) return; cur.artist = e.target.value; show(main, 'artist', poolFor('artist', cur.artist), lab('artist', cur.artist)); S.listContext = poolFor('artist', cur.artist).map((a) => a.id); });
    },
  };
}

function pageNotFound() {
  return { title: 'Not found', html: `<div class="wrap"><header class="page-head"><p class="kicker">Side C</p><h1 class="display h-page">This groove <em>is empty.</em></h1><p class="lede">There's no page or record here. It may have been removed from the collection.</p><div class="btn-row" style="margin-top:22px"><a class="btn btn-primary" href="${href('home')}" data-link>Back to the record room</a><a class="btn" href="${href('collection')}" data-link>Browse the collection</a></div></header></div>` };
}

/* ------------------------------------------------------------------ album detail (modal) */
function factRow(label, value, src) {
  return `<dt>${esc(label)}</dt><dd>${value}${src ? `<span class="src">${esc(src)}</span>` : ''}</dd>`;
}
const unknown = (t = 'Unknown') => `<span class="unknown">${esc(t)}</span>`;

function searchLinks(a) {
  const q = [a._artists[0] && norm(a._artists[0]) !== 'various' ? a._artists[0] : '', a.mbTitle || a.title].filter(Boolean).join(' ');
  const e = encodeURIComponent(q);
  return [
    ['Spotify', `https://open.spotify.com/search/${e}`],
    ['YouTube Music', `https://music.youtube.com/search?q=${e}`],
    ['Apple Music', `https://music.apple.com/search?term=${e}`],
    ['Discogs', `https://www.discogs.com/search/?q=${e}&type=all`],
  ];
}

function albumHtml(a) {
  const idx = S.listContext.indexOf(a.id);
  const listen = (a.links || []).filter((l) => l.kind === 'listen');
  const info = (a.links || []).filter((l) => l.kind === 'info');
  const verified = a.coverStatus === 'verified' && a.mbid;
  const pressing = a.pressingDate ? fmtDate(a.pressingDate) : a.pressingYear;
  const orig = a.originalDate ? fmtDate(a.originalDate) : a.originalYear;
  const type = [a.mbType, a.mbSecondary].filter(Boolean).join(' · ');
  return `
  <button class="modal-close" type="button" data-action="close-modal" aria-label="Close">${ICON.close}</button>
  <article class="detail">
    <div class="detail-art">
      ${peek(a, { size: 500, eager: true, rolling: true, sizes: '(max-width: 760px) 70vw, 420px' })}
      <p class="art-note">${ICON.info}<span>${verified ? 'Front cover from the Cover Art Archive, linked to this album’s MusicBrainz entry. Your pressing’s sleeve may differ.' : 'No verified cover art for this album, so a designed sleeve is shown instead of guessing.'}</span></p>
    </div>
    <div class="detail-info">
      <p class="kicker">${a.favorite ? '★ A favourite · ' : ''}${esc((a.genres || []).join(' / ') || 'Album')}</p>
      <h2 id="modal-title" class="dir-auto" dir="auto">${esc(a.title)}</h2>
      <p class="by dir-auto" dir="auto">${a._artist ? esc(a._artist) : unknown('Artist not listed in the collection data')}</p>
      <dl class="facts-table">
        ${factRow('First released', orig ? esc(orig) : unknown('Not verified'), orig ? 'MusicBrainz release group' : null)}
        ${factRow('This pressing', pressing ? esc(pressing) : unknown(), pressing ? 'Collection export' : 'Not in the collection export')}
        ${factRow('Label', a.label ? esc(a.label) : unknown())}
        ${factRow('Discs', a.discs != null ? String(a.discs) : unknown())}
        ${factRow('Tracks', a.tracks != null ? String(a.tracks) : unknown())}
        ${factRow('Running time', a.lengthSec ? esc(formatLength(a.lengthSec)) : unknown('Not in the collection export'))}
        ${a.styles?.length ? factRow('Styles', `<span class="chips">${a.styles.map((s) => `<button class="chip chip-genre" type="button" data-goto-genre="${esc(s)}">${esc(s)}</button>`).join('')}</span>`) : ''}
        ${type ? factRow('Release type', esc(type), 'MusicBrainz') : ''}
        ${factRow('Added', a.addedDate ? esc(fmtDate(a.addedDate)) : unknown())}
      </dl>
      ${a.publicNote ? `<div class="note-card"><p class="kicker">From ${esc(S.settings.ownerName || 'Gil')}’s notes</p><p class="dir-auto" dir="auto">${esc(a.publicNote)}</p></div>` : ''}
      ${listen.length ? `<div class="links-block"><h4>Listen · links verified on MusicBrainz</h4><div class="chips">${listen.map((l) => `<a class="link-pill verified" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.name)} ${ICON.ext}</a>`).join('')}</div></div>` : ''}
      <div class="links-block"><h4>More about this album</h4><div class="chips">
        ${a.mbid ? `<a class="link-pill verified" href="https://musicbrainz.org/release-group/${esc(a.mbid)}" target="_blank" rel="noopener noreferrer">MusicBrainz ${ICON.ext}</a>` : ''}
        ${info.map((l) => `<a class="link-pill verified" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.name)} ${ICON.ext}</a>`).join('')}
        ${a.mbid || info.length ? '' : '<span class="muted" style="font-size:14px">No verified album page found.</span>'}
      </div></div>
      <div class="links-block"><h4>Search elsewhere · search results, not verified matches</h4><div class="chips">
        ${searchLinks(a).map(([n, u]) => `<a class="link-pill" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${ICON.search.replace('<svg', '<svg style="width:14px;height:14px"')} ${esc(n)}</a>`).join('')}
      </div></div>
      <div class="modal-navs">
        ${idx >= 0 && S.listContext.length > 1 ? `<button class="modal-nav" type="button" data-album-nav="-1" aria-label="Previous album">${ICON.left}</button><button class="modal-nav" type="button" data-album-nav="1" aria-label="Next album">${ICON.right}</button><span class="pos">${idx + 1} / ${S.listContext.length}</span>` : ''}
        <button class="btn btn-small" type="button" data-action="share" style="margin-left:auto">${ICON.share} Share</button>
      </div>
      <p class="prov">Source: ${esc(a.source?.file || 'collection')}${a.source?.row ? `, row ${a.source.row}` : ''} · record ID ${esc(a.id)}</p>
    </div>
  </article>`;
}

let lastFocus = null;
function openAlbum(a) {
  const modal = $('#modal'), panel = $('.modal-panel', modal);
  if (!S.listContext.length || !S.listContext.includes(a.id)) S.listContext = filteredAlbums({ ...S.filters, q: '', decade: '', genre: '', artist: '', label: '', fav: false }).map((x) => x.id);
  if (modal.hidden) lastFocus = document.activeElement;
  panel.innerHTML = albumHtml(a);
  modal.hidden = false;
  document.documentElement.style.overflow = 'hidden';
  panel.scrollTop = 0;
  panel.focus({ preventScroll: true });
  document.title = `${a.title}${a._artist ? ' — ' + a._artist : ''} · ${siteName()}`;
  const pk = $('.peek', panel);
  if (pk && !reduceMotion()) setTimeout(() => pk.classList.add('out'), 260); else pk?.classList.add('out');
}

function openAlbumFromApp(a) {
  S.modalFromApp = true;
  navigate(href('album', a.id));
}

function closeModalUi() {
  const modal = $('#modal');
  modal.hidden = true;
  $('.modal-panel', modal).innerHTML = '';
  document.documentElement.style.overflow = '';
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
}

function closeModal() {
  if (S.modalFromApp) { S.modalFromApp = false; history.back(); return; }
  const base = S.baseRoute || 'collection';
  closeModalUi();
  const url = base === 'collection' ? href('collection', null, filtersQuery()) : href(base);
  history.replaceState(null, '', url);
  document.title = siteName();
}

/* ------------------------------------------------------------------ global events */
function share() {
  const url = location.href;
  const title = document.title;
  const copy = () => (navigator.clipboard?.writeText(url) || Promise.reject()).then(() => toast('Link copied — share it anywhere.'), () => toast(url));
  if (navigator.share && matchMedia('(pointer: coarse)').matches) { navigator.share({ title, url }).catch((e) => { if (e?.name !== 'AbortError') copy(); }); return; }
  copy();
}

let toastT;
function toast(msg) {
  const t = $('.toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2600);
}

function setTheme(mode) {
  document.documentElement.dataset.theme = mode;
  try { localStorage.setItem('rr-theme', mode); } catch { /* storage unavailable */ }
}
function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem('rr-theme'); } catch { /* ignore */ }
  const host = document.documentElement.dataset.theme; // an embedding viewer may already have chosen
  const mode = saved || (host === 'dark' || host === 'light' ? host : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = mode;
}

function bindGlobal() {
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const albumLink = e.target.closest('[data-album]');
    if (albumLink && albumLink.tagName === 'A') {
      e.preventDefault();
      const a = S.byId.get(albumLink.dataset.album);
      if (!a) return;
      if (!$('#modal').hidden) { history.replaceState(null, '', href('album', a.id)); openAlbum(a); return; }
      if (!albumLink.closest('[data-results],[data-tm-panel],.crate,.disc-card,[data-out]')) S.listContext = [];
      openAlbumFromApp(a);
      return;
    }
    const link = e.target.closest('a[data-link]');
    if (link) {
      e.preventDefault();
      if (link.dataset.preset) { Object.assign(S.filters, { q: '', decade: '', genre: '', artist: '', label: '', fav: false, view: 'grid' }, JSON.parse(link.dataset.preset)); navigate(href('collection', null, filtersQuery())); return; }
      if (link.getAttribute('href').replace(/^#/, '') === 'collection' || link.pathname === '/collection') { Object.assign(S.filters, { q: '', decade: '', genre: '', artist: '', label: '', fav: false }); }
      navigate(link.getAttribute('href'));
      return;
    }
    const act = e.target.closest('[data-action]');
    if (act?.dataset.action === 'theme') setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    if (act?.dataset.action === 'share') share();
    if (act?.dataset.action === 'close-modal') closeModal();
    const nav = e.target.closest('[data-album-nav]');
    if (nav) stepAlbum(+nav.dataset.albumNav);
    const g = e.target.closest('[data-goto-genre]');
    if (g) { S.modalFromApp = false; closeModalUi(); goCollectionWith({ genre: g.dataset.gotoGenre }); }
  });
  document.addEventListener('keydown', (e) => {
    if ($('#modal').hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); closeModal(); }
    if (e.key === 'ArrowRight' && !e.target.matches('input,select,textarea')) stepAlbum(1);
    if (e.key === 'ArrowLeft' && !e.target.matches('input,select,textarea')) stepAlbum(-1);
    if (e.key === 'Tab') { // keep focus inside the dialog
      const f = $$('.modal-panel a[href], .modal-panel button', document).filter((x) => x.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  // cover images: fade in when loaded, fall back to the designed sleeve on error
  document.addEventListener('load', (e) => { if (e.target.matches?.('img[data-cover]')) e.target.classList.add('loaded'); }, true);
  document.addEventListener('error', (e) => {
    if (!e.target.matches?.('img[data-cover]')) return;
    const note = e.target.closest('.detail-art')?.querySelector('.art-note span');
    if (note) note.textContent = 'This album has verified cover art in the Cover Art Archive, but it couldn’t be loaded right now, so the designed sleeve is shown.';
    e.target.remove();
  }, true);
  // subtle 3D tilt on sleeves
  if (!reduceMotion() && matchMedia('(pointer: fine)').matches) {
    let raf = 0;
    document.addEventListener('pointermove', (e) => {
      const t = e.target.closest('.card .tilt, .feature-card .tilt');
      if (!t) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = t.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
        t.style.transform = `perspective(700px) rotateY(${x * 9}deg) rotateX(${-y * 9}deg)`;
      });
    });
    document.addEventListener('pointerout', (e) => {
      const t = e.target.closest('.card .tilt, .feature-card .tilt');
      if (t && !t.contains(e.relatedTarget)) t.style.transform = '';
    });
  }
  window.addEventListener('popstate', () => { S.modalFromApp = false; render(); });
  window.addEventListener('hashchange', () => { if (S.mode === 'hash') render(); });
}

function stepAlbum(d) {
  const cur = parseLocation().id || ($('#modal-title') && null);
  const ids = S.listContext;
  const i = ids.indexOf(cur);
  if (i < 0 || ids.length < 2) return;
  const next = S.byId.get(ids[(i + d + ids.length) % ids.length]);
  if (!next) return;
  history.replaceState(null, '', href('album', next.id));
  openAlbum(next);
}

/* ------------------------------------------------------------------ boot */
async function boot() {
  initTheme();
  S.mode = window.__RR_EMBED__ || !/^https?:$/.test(location.protocol) ? 'hash' : 'path';
  bindGlobal();
  try {
    ingest(await loadCollection());
  } catch (e) {
    $('#main').innerHTML = `<div class="wrap"><header class="page-head"><p class="kicker">Needle skipped</p><h1 class="display h-page">The collection <em>didn't load.</em></h1><p class="lede">Please refresh in a moment.</p></header></div>`;
    return;
  }
  $$('[data-owner]').forEach((el) => { el.textContent = `${S.settings.ownerName || 'Gil'}'s`; });
  const upd = S.meta.updatedAt ? fmtDate(String(S.meta.updatedAt).slice(0, 10)) : null;
  $('[data-footer-meta]').textContent = `${fmtNum(S.stats.albums)} albums · ${fmtNum(S.stats.records)} discs${upd ? ' · updated ' + upd : ''}`;
  if (S.mode === 'path') readFiltersFromUrl();
  else { $$('a[data-nav]').forEach((a) => { a.href = href(a.dataset.nav); }); $('.brand').href = href('home'); }
  render();
}

boot();
