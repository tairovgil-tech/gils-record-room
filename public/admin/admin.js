// Owner room. Every change here is made on a working copy and published with "Save changes".
// All authority lives on the server: these screens only work with a valid owner session cookie.
import {
  csvToRecords, detectColumns, rowToAlbum, diffImport, applyIncoming, newAlbumId, coverUrl,
  displayArtist, norm, splitGenre, parseLength, formatLength, TOP_GENRES,
} from '../shared/collection-core.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const main = $('#adm');
const A = { session: null, data: null, work: null, dirty: false, tab: 'albums', q: '', filter: 'all', open: null, imp: null, lookup: null };

async function api(path, opts = {}) {
  const r = await fetch(path, {
    method: opts.method || 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json', ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'X-RR-Request': '1' },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let j = {};
  try { j = await r.json(); } catch { /* empty */ }
  if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { status: r.status, body: j });
  return j;
}

let toastT;
function toast(msg) { const t = $('.toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200); }

function initTheme() {
  let saved = null; try { saved = localStorage.getItem('rr-theme'); } catch { /* ignore */ }
  document.documentElement.dataset.theme = saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

/* ------------------------------------------------------------ session */
async function start() {
  initTheme();
  document.addEventListener('click', globalClick);
  document.addEventListener('error', (e) => { if (e.target.matches?.('img[data-cover]')) e.target.remove(); }, true);
  window.addEventListener('beforeunload', (e) => { if (A.dirty) { e.preventDefault(); e.returnValue = ''; } });
  try { A.session = await api('/api/session'); } catch { main.innerHTML = '<p class="err" style="padding:40px 0">The server did not respond. Try again shortly.</p>'; return; }
  if (!A.session.loginConfigured) return renderSetup();
  if (!A.session.owner) return renderLogin();
  await loadData();
}

function renderSetup() {
  main.innerHTML = `<div class="login"><h1>Owner room</h1>
    <p>Owner login isn’t switched on yet. In your hosting dashboard (Vercel → Project → Settings → Environment Variables) add:</p>
    <p class="mono" style="font-size:13px">ADMIN_PASSWORD — at least 10 characters<br>SESSION_SECRET — at least 32 random characters</p>
    <p>Then redeploy. The README in the project explains each step.</p></div>`;
}

function renderLogin(msg) {
  main.innerHTML = `<form class="login" data-login autocomplete="on">
    <h1>Owner room</h1><p>Sign in to manage the collection. Visitors can’t see this page’s contents.</p>
    <label class="field"><span>Password</span><input class="input" type="password" name="password" autocomplete="current-password" required autofocus></label>
    ${msg ? `<p class="err" role="alert">${esc(msg)}</p>` : ''}
    <button class="btn btn-primary" type="submit">Sign in</button></form>`;
  $('[data-login]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', e.target); btn.disabled = true;
    try { await api('/api/session', { method: 'POST', body: { password: e.target.password.value } }); await loadData(); }
    catch (err) { renderLogin(err.message); }
  });
}

async function loadData() {
  try { A.data = await api('/api/admin/data'); }
  catch (e) { if (e.status === 401) return renderLogin('Your session ended. Please sign in again.'); main.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
  A.work = { albums: structuredClone(A.data.albums), settings: structuredClone(A.data.settings), notes: structuredClone(A.data.notes || {}) };
  setDirty(false);
  $('[data-act="logout"]').hidden = false;
  render();
}

function setDirty(v) {
  A.dirty = v;
  renderStatus();
  let bar = $('.savebar');
  if (v && !bar) {
    bar = document.createElement('div'); bar.className = 'savebar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Unsaved changes');
    bar.innerHTML = `<span>Unsaved changes</span><button class="btn btn-small" type="button" data-act="discard">Discard</button><button class="btn btn-small btn-primary" type="button" data-act="save">Save changes</button>`;
    document.body.appendChild(bar);
  } else if (!v && bar) bar.remove();
}

function renderStatus() {
  const d = A.data; if (!d) return;
  const st = { upstash: ['ok', 'Storage: Upstash Redis'], file: ['ok', 'Storage: local file'], none: ['bad', 'Storage: not connected'] }[d.storage] || ['warn', 'Storage: ' + d.storage];
  $('[data-status]').innerHTML = `<span class="pill ${st[0]}">${st[1]}</span><span class="pill">v${d.version}${d.origin === 'seed' ? ' · starting data' : ''}</span>${d.updatedAt && d.origin === 'store' ? `<span class="pill">saved ${esc(new Date(d.updatedAt).toLocaleString())}</span>` : ''}${A.dirty ? '<span class="pill warn">● unsaved</span>' : ''}`;
}

async function save() {
  const btn = $('[data-act="save"]'); if (btn) btn.disabled = true;
  try {
    const r = await api('/api/admin/data', { method: 'PUT', body: { baseVersion: A.data.version, albums: A.work.albums, settings: A.work.settings, notes: A.work.notes } });
    A.data = { ...A.data, version: r.version, updatedAt: r.updatedAt, origin: 'store', albums: structuredClone(A.work.albums), settings: structuredClone(A.work.settings), notes: structuredClone(A.work.notes) };
    setDirty(false);
    toast(`Saved. The public site shows it within about 10 seconds.`);
    // reload to get the server-sanitised copy
    await loadData();
  } catch (e) {
    if (btn) btn.disabled = false;
    if (e.status === 401) { toast('Session expired — sign in again (your changes are kept in this tab).'); return; }
    toast(e.status === 409 ? 'Saved elsewhere in the meantime. Reload the page, then redo your change.' : 'Not saved: ' + e.message);
  }
}

/* ------------------------------------------------------------ layout */
const TABS = [['albums', 'Albums'], ['import', 'Import CSV'], ['spinning', 'Now spinning'], ['home', 'Homepage'], ['backup', 'Backup']];
function render() {
  const d = A.data;
  main.innerHTML = `
    ${d.storage === 'none' ? `<div class="banner bad"><b>Storage isn’t connected.</b> You can look around, but changes can’t be saved until an Upstash Redis store is connected to this project (README → “Connect storage”).</div>` : ''}
    ${d.storageError ? `<div class="banner bad">Storage error: ${esc(d.storageError)}. Showing the starting data.</div>` : ''}
    <div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${A.tab === k}">${l}</button>`).join('')}</div>
    <section data-panel></section>`;
  renderPanel();
}
function renderPanel() {
  const p = $('[data-panel]');
  ({ albums: panelAlbums, import: panelImport, spinning: panelSpinning, home: panelHome, backup: panelBackup })[A.tab](p);
}

function thumb(a) {
  const src = coverUrl(a, 250);
  return `<div class="sleeve" style="background:var(--paper-3)">${src ? `<img class="cover loaded" data-cover alt="" src="${src}" loading="lazy" referrerpolicy="no-referrer">` : ''}</div>`;
}

/* ------------------------------------------------------------ albums */
function albumMatches(a) {
  if (A.filter === 'fav' && !a.favorite) return false;
  if (A.filter === 'hidden' && !a.hidden) return false;
  if (A.filter === 'nocover' && a.coverStatus === 'verified') return false;
  if (A.filter === 'unmatched' && a.mbid) return false;
  if (A.filter === 'noted' && !a.publicNote && !A.work.notes[a.id]) return false;
  if (A.q) { const q = norm(A.q); if (!norm([a.title, a.artist, a.label, a.id].join(' ')).includes(q)) return false; }
  return true;
}

function panelAlbums(p) {
  const list = A.work.albums.filter(albumMatches).sort((x, y) => norm(x.artistSort || x.artist || '~').localeCompare(norm(y.artistSort || y.artist || '~')) || norm(x.title).localeCompare(norm(y.title)));
  p.innerHTML = `
    <div class="adm-tools">
      <label class="search"><span class="sr">Search</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input class="input" type="search" data-q placeholder="Search title, artist, label or ID" value="${esc(A.q)}"></label>
      <label class="field"><span>Show</span><select class="select" data-filter>
        ${[['all', 'All albums'], ['fav', 'Favourites'], ['hidden', 'Hidden from public'], ['nocover', 'Without verified cover'], ['unmatched', 'Not matched on MusicBrainz'], ['noted', 'With notes']].map(([v, l]) => `<option value="${v}"${A.filter === v ? ' selected' : ''}>${l}</option>`).join('')}
      </select></label>
      <button class="btn btn-small btn-primary" type="button" data-act="add-open">+ Add album</button>
    </div>
    <div data-add hidden></div>
    <p class="muted" style="font-size:13px;margin:0 0 8px">${list.length} of ${A.work.albums.length} albums · ★ favourite · “Hide” keeps an album in your data but off the public site.</p>
    <div style="overflow-x:auto"><table class="adm-table">
      <thead><tr><th></th><th>Album</th><th class="hide-sm">Year</th><th class="hide-sm">MusicBrainz</th><th style="text-align:right">Actions</th></tr></thead>
      <tbody>${list.map((a) => albumRow(a)).join('')}</tbody></table></div>`;
  const q = $('[data-q]', p);
  let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { A.q = q.value; const pos = q.selectionStart; panelAlbums(p); const nq = $('[data-q]', p); nq.focus(); nq.setSelectionRange(pos, pos); }, 150); });
  $('[data-filter]', p).addEventListener('change', (e) => { A.filter = e.target.value; panelAlbums(p); });
}

function albumRow(a) {
  const open = A.open === a.id;
  return `<tr data-id="${esc(a.id)}" class="${a.hidden ? 'hidden-row' : ''}">
    <td style="width:56px">${thumb(a)}</td>
    <td><div class="t" dir="auto">${esc(a.title)}</div><div class="a" dir="auto">${esc(displayArtist(a.artist) || 'Unknown artist')} · <span class="mono">${esc(a.id)}</span></div></td>
    <td class="hide-sm mono" style="font-size:12.5px">${a.pressingYear || '—'}${a.originalYear && a.originalYear !== a.pressingYear ? `<br><span class="muted">orig. ${a.originalYear}</span>` : ''}</td>
    <td class="hide-sm"><span class="status-tag ${esc(a.mbStatus)}">${esc(a.mbStatus || 'unchecked')}</span>${a.coverStatus === 'verified' ? ' <span class="status-tag matched">cover</span>' : ''}</td>
    <td><div class="adm-actions">
      <button class="tbtn" type="button" data-row="fav" aria-pressed="${!!a.favorite}" title="Favourite">★</button>
      <button class="tbtn" type="button" data-row="hide" aria-pressed="${!!a.hidden}">${a.hidden ? 'Hidden' : 'Hide'}</button>
      <button class="tbtn" type="button" data-row="edit" aria-expanded="${open}">${open ? 'Close' : 'Edit'}</button>
      <button class="tbtn danger" type="button" data-row="remove">Remove</button>
    </div></td></tr>
    ${open ? editorRow(a) : ''}`;
}

function editorRow(a) {
  const lk = A.lookup && A.lookup.id === a.id ? A.lookup : null;
  return `<tr class="editor" data-editor="${esc(a.id)}"><td colspan="5"><div class="editor-grid">
    <label class="field"><span>Public note (shown on the album page)</span><textarea class="textarea" data-field="publicNote" dir="auto" maxlength="2000">${esc(a.publicNote || '')}</textarea></label>
    <label class="field"><span>Private note (only you see this)</span><textarea class="textarea" data-field="privateNote" dir="auto" maxlength="5000">${esc(A.work.notes[a.id] || '')}</textarea></label>
    <div class="mb-box">
      <div class="row-inline"><b>MusicBrainz &amp; cover</b> <span class="status-tag ${esc(a.mbStatus)}">${esc(a.mbStatus || 'unchecked')}</span>
        ${a.mbid ? `<a class="mono" style="font-size:12.5px" href="https://musicbrainz.org/release-group/${esc(a.mbid)}" target="_blank" rel="noopener">${esc(a.mbid)}</a>` : '<span class="muted" style="font-size:13px">not linked</span>'}
        ${a.originalYear ? `<span class="muted" style="font-size:13px">first released ${esc(a.originalDate || a.originalYear)}</span>` : ''}</div>
      ${a.mbNote ? `<div class="muted" style="font-size:13px">${esc(a.mbNote)}</div>` : ''}
      <div class="row-inline">
        <button class="btn btn-small" type="button" data-mb="find"${a.artist ? '' : ' disabled title="Add an artist first"'}>Find on MusicBrainz</button>
        <input class="input" style="max-width:340px;height:36px" data-mb-id placeholder="…or paste a release-group MBID / URL">
        <button class="btn btn-small" type="button" data-mb="use">Use this ID</button>
        ${a.mbid ? '<button class="btn btn-small" type="button" data-mb="clear">Unlink</button>' : ''}
      </div>
      ${lk ? `<div class="mb-result" aria-live="polite">${lookupHtml(lk)}</div>` : ''}
    </div></div></td></tr>`;
}

function lookupHtml(lk) {
  if (lk.busy) return 'Looking up on MusicBrainz… (about 1 request per second)';
  if (lk.error) return `<span class="err">${esc(lk.error)}</span>`;
  const r = lk.result;
  if (!r) return '';
  if (r.status === 'matched' || r.status === 'manual') {
    return `<b>${r.status === 'manual' ? 'Found' : 'Exact match'}:</b> ${esc(r.mbTitle)} · ${esc([r.mbType, r.mbSecondary].filter(Boolean).join(' / ') || 'release group')} · first released ${esc(r.originalDate || 'unknown')} · cover ${r.coverFront ? 'available' : 'not available'}${r.links?.length ? ` · ${r.links.length} verified link(s)` : ''}
      <div class="row-inline" style="margin-top:8px"><button class="btn btn-small btn-primary" type="button" data-mb="apply">Apply to this album</button><a class="btn btn-small" href="https://musicbrainz.org/release-group/${esc(r.mbid)}" target="_blank" rel="noopener">Check on MusicBrainz</a></div>`;
  }
  if (r.status === 'ambiguous' || r.status === 'check') {
    return `<b>${r.status === 'ambiguous' ? 'Several equally good matches' : 'Possible match needs checking'}</b> — not applied automatically. Candidates:<ul style="margin:6px 0 0;padding-left:18px">${[{ mbid: r.mbid, title: r.mbTitle, type: r.mbType, first: r.originalDate }, ...(r.alts || [])].map((x) => `<li><a href="https://musicbrainz.org/release-group/${esc(x.mbid)}" target="_blank" rel="noopener">${esc(x.title)}</a> · ${esc(x.type || '')} · ${esc(x.first || 'undated')} <span class="mono" style="font-size:11.5px">${esc(x.mbid)}</span></li>`).join('')}</ul><p class="muted" style="margin:6px 0 0">If one is right, paste its ID above and choose “Use this ID”.</p>`;
  }
  if (r.status === 'skipped') return 'Skipped: ' + esc(r.reason || 'missing data');
  if (r.status === 'error') return `<span class="err">MusicBrainz didn’t answer (${esc(r.error || 'error')}). Try again in a minute.</span>`;
  return 'No exact match on MusicBrainz. The album keeps its designed placeholder sleeve. If you know the release group, paste its ID above.';
}

function applyMb(a, r) {
  a.mbid = r.mbid; a.mbTitle = r.mbTitle || null; a.mbType = r.mbType || null; a.mbSecondary = r.mbSecondary || null;
  a.originalDate = r.originalDate || null; a.originalYear = r.originalYear || null;
  a.coverStatus = r.coverFront ? 'verified' : 'none';
  a.links = Array.isArray(r.links) ? r.links : [];
  a.mbStatus = r.status === 'manual' ? 'manual' : 'matched'; a.mbNote = null; a.mbCheckedAt = new Date().toISOString();
}
function recordMiss(a, r) {
  a.mbStatus = r.status === 'error' ? 'error' : (r.status || 'none');
  a.mbCheckedAt = new Date().toISOString();
  a.mbNote = r.status === 'ambiguous' ? 'Several MusicBrainz release groups match equally well; not linked automatically.' : r.status === 'check' ? 'MusicBrainz first-release date is later than this pressing; not linked automatically.' : null;
  if (!a.mbid) a.coverStatus = 'none';
}

async function mbLookup(a, body) {
  return api('/api/admin/musicbrainz', { method: 'POST', body: { artist: a.artist, title: a.title, pressingYear: a.pressingYear, links: true, ...body } });
}

/* ------------------------------------------------------------ add album */
function addFormHtml() {
  const today = new Date().toISOString().slice(0, 10);
  return `<div class="card-box"><h2>Add an album</h2><p>Only fill in what you know. Empty fields stay unknown on the site.</p>
    <form data-addform class="form-grid">
      <label class="field span2"><span>Artist</span><input class="input" name="artist" dir="auto" placeholder="e.g. Radiohead (several: A; B)"></label>
      <label class="field span2"><span>Title *</span><input class="input" name="title" dir="auto" required></label>
      <label class="field"><span>Pressing year</span><input class="input" name="year" inputmode="numeric" pattern="\\d{4}" placeholder="YYYY"></label>
      <label class="field"><span>Label</span><input class="input" name="label"></label>
      <label class="field"><span>Discs</span><input class="input" name="discs" inputmode="numeric" pattern="\\d{1,3}"></label>
      <label class="field"><span>Tracks</span><input class="input" name="tracks" inputmode="numeric" pattern="\\d{1,4}"></label>
      <label class="field span2"><span>Genres &amp; styles (separate with |)</span><input class="input" name="genre" placeholder="Rock | Prog Rock"></label>
      <label class="field"><span>Running time</span><input class="input" name="length" placeholder="42:10"></label>
      <label class="field"><span>Added on</span><input class="input" type="date" name="added" value="${today}"></label>
      <label class="check span4"><input type="checkbox" name="lookup" checked> Look up cover &amp; original release date on MusicBrainz after adding</label>
      <div class="span4 btn-row"><button class="btn btn-primary btn-small" type="submit">Add to collection</button><button class="btn btn-small" type="button" data-act="add-close">Cancel</button></div>
      <p class="err span4" data-adderr hidden></p>
    </form></div>`;
}

async function submitAdd(form) {
  const fd = Object.fromEntries(new FormData(form));
  const errEl = $('[data-adderr]', form);
  const title = fd.title.trim();
  const errs = [];
  if (!title) errs.push('Title is required.');
  if (fd.year && !/^\d{4}$/.test(fd.year)) errs.push('Year must be 4 digits.');
  if (fd.discs && !/^\d{1,3}$/.test(fd.discs)) errs.push('Discs must be a number.');
  if (fd.tracks && !/^\d{1,4}$/.test(fd.tracks)) errs.push('Tracks must be a number.');
  if (fd.length && !parseLength(fd.length)) errs.push('Running time looks like 42:10 or 1:02:33.');
  if (errs.length) { errEl.textContent = errs.join(' '); errEl.hidden = false; return; }
  const { genres, styles } = splitGenre(fd.genre);
  const a = {
    id: newAlbumId(A.work.albums.map((x) => x.id)),
    artist: fd.artist.trim() || null, artistSort: fd.artist.trim() || null, title,
    pressingYear: fd.year ? +fd.year : null, pressingDate: null,
    discs: fd.discs ? +fd.discs : null, tracks: fd.tracks ? +fd.tracks : null, lengthSec: parseLength(fd.length),
    genres, styles, label: fd.label.trim() || null, addedDate: fd.added || null,
    favorite: false, hidden: false, publicNote: null, links: [], mbid: null, originalDate: null, originalYear: null,
    coverStatus: 'unchecked', mbStatus: 'unchecked', source: { file: 'added in owner room', row: null, raw: {} },
  };
  const dupe = A.work.albums.find((x) => norm(x.title) === norm(a.title) && norm(x.artist) === norm(a.artist));
  if (dupe && !confirm(`You already have “${dupe.title}” (${dupe.pressingYear || 'year unknown'}). Add another copy anyway?`)) return;
  A.work.albums.push(a);
  setDirty(true);
  A.q = a.title; A.filter = 'all'; A.open = a.id;
  if (fd.lookup && a.artist) {
    A.lookup = { id: a.id, busy: true };
    panelAlbums($('[data-panel]'));
    try { const r = await mbLookup(a); if (r.status === 'matched') { applyMb(a, r); A.lookup = { id: a.id, result: r }; toast('Added, and matched on MusicBrainz. Remember to save.'); } else { recordMiss(a, r); A.lookup = { id: a.id, result: r }; } }
    catch (e) { A.lookup = { id: a.id, error: e.message }; }
  }
  panelAlbums($('[data-panel]'));
}

/* ------------------------------------------------------------ import */
function panelImport(p) {
  const imp = A.imp;
  p.innerHTML = `<div class="card-box"><h2>Update from a CSV export</h2>
    <p>Upload a new export from your collection app. Nothing changes until you review the preview and apply it — and nothing is published until you save. Your favourites, notes and cover matches are kept.</p>
    <label class="drop" data-drop><input type="file" accept=".csv,text/csv" data-file hidden><b>Drop the CSV here</b> or <span class="linkish">choose a file</span><br><span class="muted" style="font-size:13px">Columns used: Artist, Artist Sort, Title, Release Date, Discs, Tracks, Length, Genre, Label, Added Date</span></label>
    ${imp?.error ? `<p class="err" role="alert" style="margin-top:12px">${esc(imp.error)}</p>` : ''}
  </div>
  ${imp?.diff ? importPreview(imp) : ''}
  ${imp?.applied ? importAfter(imp) : ''}`;
  const drop = $('[data-drop]', p), file = $('[data-file]', p);
  drop.addEventListener('click', (e) => { if (e.target !== file) file.click(); });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) readCsv(e.dataTransfer.files[0]); });
  file.addEventListener('change', () => { if (file.files[0]) readCsv(file.files[0]); });
}

async function readCsv(f) {
  if (f.size > 5_000_000) { A.imp = { error: 'That file is over 5 MB — is it the right export?' }; return panelImport($('[data-panel]')); }
  try {
    const text = await f.text();
    const { header, records } = csvToRecords(text);
    const { map, missing } = detectColumns(header);
    if (missing.length) throw new Error(`This file has no ${missing.join(', ')} column. Found columns: ${header.join(', ') || 'none'}`);
    if (!records.length) throw new Error('The file has a header but no rows.');
    const incoming = records.map((r) => rowToAlbum(r, map, f.name)).filter((a) => a.title);
    const diff = diffImport(A.work.albums, incoming);
    A.imp = { name: f.name, rows: records.length, unmapped: header.filter((h) => !Object.values(map).includes(h)), diff,
      pick: { added: diff.added.map((x) => !diff.duplicatesInFile.some((d) => d.again === x.incoming)), changed: diff.changed.map(() => true), missing: diff.missing.map(() => false) } };
  } catch (e) { A.imp = { error: 'Could not read the CSV: ' + e.message }; }
  panelImport($('[data-panel]'));
}

const show = (v) => (v == null || v === '' ? '—' : Array.isArray(v) ? v.join(', ') || '—' : String(v));
const FIELD_LABEL = { artist: 'Artist', artistSort: 'Artist sort', title: 'Title', pressingYear: 'Year', pressingDate: 'Release date', discs: 'Discs', tracks: 'Tracks', lengthSec: 'Length', genres: 'Genres', styles: 'Styles', label: 'Label', addedDate: 'Added' };
const showField = (f, v) => (f === 'lengthSec' ? (v ? formatLength(v) : '—') : show(v));

function importPreview(imp) {
  const d = imp.diff;
  const dupKeys = new Set(d.duplicatesInFile.map((x) => x.again));
  return `<div class="card-box"><h2>Preview: ${esc(imp.name)}</h2>
    <p>${imp.rows} rows read.${imp.unmapped.length ? ` Ignored columns: ${esc(imp.unmapped.join(', '))}.` : ''}</p>
    <div class="sum">
      <div><b>${d.added.length}</b><span>new albums</span></div>
      <div><b>${d.changed.length}</b><span>changed</span></div>
      <div><b>${d.unchanged.length}</b><span>unchanged</span></div>
      <div><b>${d.missing.length}</b><span>not in this file</span></div>
      <div><b>${d.duplicatesInFile.length}</b><span>duplicates in file</span></div>
      <div><b>${d.warnings.length}</b><span>data warnings</span></div>
    </div>
    ${d.added.length ? `<h3>New albums</h3><div class="diff-list">${d.added.map((x, i) => `<label class="diff-item"><input type="checkbox" data-pick="added" data-i="${i}"${imp.pick.added[i] ? ' checked' : ''}><span><b dir="auto">${esc(x.incoming.title)}</b> — <span dir="auto">${esc(displayArtist(x.incoming.artist) || 'Unknown artist')}</span> <span class="f">${esc([x.incoming.pressingYear, x.incoming.label].filter(Boolean).join(' · '))} · row ${x.incoming.source.row}</span>
      ${x.otherPressings.length ? `<br><span class="f">⚠ You already own this title (${x.otherPressings.map(esc).join(', ')}) — another pressing or a duplicate?</span>` : ''}${dupKeys.has(x.incoming) ? '<br><span class="f">⚠ Exact repeat of another row in this file — left unticked; tick it if you own two copies</span>' : ''}</span></label>`).join('')}</div>` : ''}
    ${d.changed.length ? `<h3 style="margin-top:18px">Changed albums</h3><div class="diff-list">${d.changed.map((x, i) => `<label class="diff-item"><input type="checkbox" data-pick="changed" data-i="${i}"${imp.pick.changed[i] ? ' checked' : ''}><span><b dir="auto">${esc(x.current.title)}</b> <span class="f">${esc(x.current.id)}</span>${x.fields.map((f) => `<br><span class="f">${FIELD_LABEL[f] || f}: <del dir="auto">${esc(showField(f, x.current[f]))}</del> → <ins dir="auto">${esc(showField(f, x.incoming[f]))}</ins></span>`).join('')}</span></label>`).join('')}</div>` : ''}
    ${d.missing.length ? `<h3 style="margin-top:18px">In the collection but not in this file</h3><p class="muted" style="font-size:13.5px;margin:0 0 8px">These stay unless you tick them for removal.</p><div class="diff-list">${d.missing.map((a, i) => `<label class="diff-item"><input type="checkbox" data-pick="missing" data-i="${i}"${imp.pick.missing[i] ? ' checked' : ''}><span>Remove <b dir="auto">${esc(a.title)}</b> — <span dir="auto">${esc(displayArtist(a.artist) || 'Unknown artist')}</span> <span class="f">${esc(a.id)}</span></span></label>`).join('')}</div>` : ''}
    ${d.warnings.length ? `<details class="help" style="margin-top:14px"><summary>Data warnings (${d.warnings.length})</summary><ul>${d.warnings.map((w) => `<li>Row ${w.row}: ${esc(w.title)} — ${esc(w.warning)}</li>`).join('')}</ul></details>` : ''}
    <div class="btn-row" style="margin-top:18px">
      <button class="btn btn-primary" type="button" data-act="apply-import"${d.added.length + d.changed.length + d.missing.length ? '' : ' disabled'}>Apply selected changes</button>
      <button class="btn" type="button" data-act="cancel-import">Cancel</button>
    </div></div>`;
}

function applyImport() {
  const imp = A.imp, d = imp.diff;
  const ids = A.work.albums.map((a) => a.id);
  const newOnes = [];
  d.added.forEach((x, i) => {
    if (!imp.pick.added[i]) return;
    const { _warnings, ...inc } = x.incoming;
    const a = { ...inc, id: newAlbumId(ids), favorite: false, hidden: false, publicNote: null, links: [], mbid: null, originalDate: null, originalYear: null, coverStatus: 'unchecked', mbStatus: 'unchecked' };
    ids.push(a.id); newOnes.push(a); A.work.albums.push(a);
  });
  let changed = 0;
  d.changed.forEach((x, i) => {
    if (!imp.pick.changed[i]) return;
    const idx = A.work.albums.findIndex((a) => a.id === x.current.id);
    if (idx >= 0) { const { _warnings, ...inc } = x.incoming; A.work.albums[idx] = applyIncoming(A.work.albums[idx], inc); changed++; }
  });
  const removeIds = new Set(d.missing.filter((_, i) => imp.pick.missing[i]).map((a) => a.id));
  A.work.albums = A.work.albums.filter((a) => !removeIds.has(a.id));
  for (const id of removeIds) delete A.work.notes[id];
  for (const k of ['nowSpinning', 'featured']) if (A.work.settings[k]?.albumId && removeIds.has(A.work.settings[k].albumId)) A.work.settings[k].albumId = null;
  A.imp = { applied: { added: newOnes.length, changed, removed: removeIds.size, toLookup: newOnes.filter((a) => a.artist).map((a) => a.id), done: 0, matched: 0 } };
  setDirty(true);
  panelImport($('[data-panel]'));
}

function importAfter(imp) {
  const a = imp.applied;
  const running = a.running, n = a.toLookup.length;
  return `<div class="card-box"><h2>Applied to your working copy</h2>
    <p>${a.added} added · ${a.changed} updated · ${a.removed} removed. Click <b>Save changes</b> to publish.</p>
    ${n ? `<p>${n} new album${n > 1 ? 's' : ''} can be looked up on MusicBrainz for cover art and original release dates (≈${Math.ceil(n * 4 / 60)} min).</p>
      <div class="progress" aria-hidden="true"><span style="width:${(a.done / n) * 100}%"></span></div>
      <p class="muted" style="font-size:13px" aria-live="polite">${a.done} / ${n} checked · ${a.matched} matched</p>
      <div class="btn-row"><button class="btn btn-small btn-primary" type="button" data-act="lookup-new"${running || a.done >= n ? ' disabled' : ''}>${running ? 'Looking up…' : a.done >= n ? 'Done' : 'Look up covers'}</button></div>` : ''}</div>`;
}

async function lookupNew() {
  const a = A.imp.applied; a.running = true; panelImport($('[data-panel]'));
  for (const id of a.toLookup.slice(a.done)) {
    const al = A.work.albums.find((x) => x.id === id);
    if (al) {
      try { const r = await mbLookup(al); if (r.status === 'matched') { applyMb(al, r); a.matched++; } else recordMiss(al, r); }
      catch (e) { if (e.status === 401) { toast('Session expired — sign in again in another tab, then continue.'); break; } al.mbStatus = 'error'; }
    }
    a.done++; setDirty(true);
    if (A.tab === 'import') panelImport($('[data-panel]'));
  }
  a.running = false;
  if (A.tab === 'import') panelImport($('[data-panel]'));
}

/* ------------------------------------------------------------ now spinning / homepage */
function albumOptions(selected) {
  return [...A.work.albums].filter((a) => !a.hidden).sort((x, y) => norm(x.artistSort || x.artist || '~').localeCompare(norm(y.artistSort || y.artist || '~')) || norm(x.title).localeCompare(norm(y.title)))
    .map((a) => `<option value="${esc(a.id)}"${a.id === selected ? ' selected' : ''}>${esc((displayArtist(a.artist) || 'Unknown artist') + ' — ' + a.title)}${a.pressingYear ? ` (${a.pressingYear})` : ''}</option>`).join('');
}

function panelSpinning(p) {
  const ns = A.work.settings.nowSpinning || {};
  const cur = ns.albumId && A.work.albums.find((a) => a.id === ns.albumId);
  p.innerHTML = `<div class="card-box"><h2>Now spinning</h2><p>Shown on the homepage while set.</p>
    <div class="form-grid">
      <label class="field span4"><span>Album</span><select class="select" data-ns-album><option value="">— Nothing on the turntable —</option>${albumOptions(ns.albumId)}</select></label>
      <label class="field span4"><span>A line about it (optional)</span><input class="input" data-ns-note dir="auto" maxlength="300" value="${esc(ns.note || '')}" placeholder="Side B, with coffee."></label>
    </div>
    <p class="muted" style="font-size:13px;margin:12px 0 0">${cur ? `Currently: ${esc(cur.title)}${ns.since ? ' · since ' + esc(new Date(ns.since).toLocaleString()) : ''}` : 'Nothing set.'}</p>
    <div class="btn-row" style="margin-top:14px"><button class="btn btn-primary btn-small" type="button" data-act="ns-set">Set</button><button class="btn btn-small" type="button" data-act="ns-random">Pick one at random</button><button class="btn btn-small" type="button" data-act="ns-clear">Clear</button></div>
  </div>`;
}

function panelHome(p) {
  const s = A.work.settings;
  p.innerHTML = `<div class="card-box"><h2>Homepage</h2><p>Text and sections visitors see on the front page.</p>
    <form class="form-grid" data-homeform>
      <label class="field"><span>Owner name</span><input class="input" name="ownerName" maxlength="60" value="${esc(s.ownerName)}"></label>
      <label class="field" style="grid-column:span 3"><span>Tagline</span><input class="input" name="tagline" maxlength="140" value="${esc(s.tagline)}"></label>
      <label class="field span4"><span>Intro heading</span><input class="input" name="introHeading" dir="auto" maxlength="140" value="${esc(s.intro?.heading)}"></label>
      <label class="field span4"><span>Intro text</span><textarea class="textarea" name="introBody" dir="auto" maxlength="2400" rows="4">${esc(s.intro?.body)}</textarea></label>
      <fieldset class="span4" style="border:1px solid var(--line);border-radius:12px;padding:12px 14px"><legend class="mono" style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)">Featured album</legend>
        <label class="check"><input type="radio" name="featMode" value="daily"${s.featured?.mode !== 'pinned' ? ' checked' : ''}> Album of the day (changes daily, same for every visitor)</label><br>
        <label class="check"><input type="radio" name="featMode" value="pinned"${s.featured?.mode === 'pinned' ? ' checked' : ''}> Pin one album</label>
        <select class="select" name="featAlbum" style="margin-top:8px"><option value="">Choose…</option>${albumOptions(s.featured?.albumId)}</select>
      </fieldset>
      <fieldset class="span4" style="border:1px solid var(--line);border-radius:12px;padding:12px 14px"><legend class="mono" style="font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)">Sections</legend>
        ${[['stats', 'Collection totals'], ['nowSpinning', 'Now spinning'], ['recent', 'Recently added'], ['rotating', 'Rotating covers']].map(([k, l]) => `<label class="check" style="margin-right:18px"><input type="checkbox" name="sec_${k}"${s.sections?.[k] !== false ? ' checked' : ''}> ${l}</label>`).join('')}
      </fieldset>
    </form></div>`;
  const f = $('[data-homeform]', p);
  f.addEventListener('input', () => {
    const v = Object.fromEntries(new FormData(f));
    s.ownerName = v.ownerName; s.tagline = v.tagline;
    s.intro = { heading: v.introHeading, body: v.introBody };
    s.featured = { mode: v.featMode === 'pinned' && v.featAlbum ? 'pinned' : 'daily', albumId: v.featAlbum || null };
    s.sections = { stats: !!v.sec_stats, nowSpinning: !!v.sec_nowSpinning, recent: !!v.sec_recent, rotating: !!v.sec_rotating };
    setDirty(true);
  });
}

/* ------------------------------------------------------------ backup */
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

function panelBackup(p) {
  p.innerHTML = `<div class="card-box"><h2>Backup &amp; restore</h2><p>Keep a copy of everything, including private notes. Backups include unsaved changes in this tab.</p>
    <div class="btn-row"><button class="btn btn-small btn-primary" type="button" data-act="dl-json">Download full backup (.json)</button><button class="btn btn-small" type="button" data-act="dl-csv">Download collection (.csv)</button></div>
    <h3 style="margin-top:22px">Restore</h3><p class="muted" style="font-size:14px">Load a .json backup into this tab. Review, then Save to publish it.</p>
    <input type="file" accept=".json,application/json" data-restore></div>`;
  $('[data-restore]', p).addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (j.app !== 'gils-record-room' || !Array.isArray(j.albums)) throw new Error('Not a Record Room backup file.');
      if (!confirm(`Replace the working copy with this backup (${j.albums.length} albums, exported ${j.exportedAt || 'unknown date'})?`)) return;
      A.work = { albums: j.albums, settings: j.settings || A.work.settings, notes: j.notes || {} };
      setDirty(true); toast('Backup loaded. Save to publish it.');
    } catch (err) { toast('Restore failed: ' + err.message); }
  });
}

function exportCsv() {
  const cols = ['ID', 'Artist', 'Artist Sort', 'Title', 'Release Date', 'Discs', 'Tracks', 'Length', 'Genre', 'Label', 'Added Date', 'Original Release (MusicBrainz)', 'MusicBrainz Release Group', 'Cover Verified', 'Favorite', 'Hidden', 'Public Note', 'Private Note'];
  const lines = [cols.join(',')];
  for (const a of A.work.albums) {
    lines.push([a.id, a.artist, a.artistSort, a.title, a.pressingDate || a.pressingYear, a.discs, a.tracks, a.lengthSec ? formatLength(a.lengthSec) : '', [...(a.genres || []), ...(a.styles || [])].join(' | '), a.label, a.addedDate,
      a.originalDate || a.originalYear || '', a.mbid || '', a.coverStatus === 'verified' ? 'yes' : 'no', a.favorite ? 'yes' : '', a.hidden ? 'yes' : '', a.publicNote || '', A.work.notes[a.id] || ''].map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/* ------------------------------------------------------------ events */
function findAlbum(el) { const id = el.closest('[data-id],[data-editor]')?.dataset.id || el.closest('[data-editor]')?.dataset.editor; return A.work.albums.find((a) => a.id === id); }

async function globalClick(e) {
  const t = e.target;
  const act = t.closest('[data-act]')?.dataset.act;
  if (act === 'theme') { const m = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = m; try { localStorage.setItem('rr-theme', m); } catch { /* ignore */ } return; }
  if (act === 'logout') { if (A.dirty && !confirm('You have unsaved changes. Log out anyway?')) return; await api('/api/session', { method: 'DELETE' }).catch(() => {}); A.dirty = false; location.reload(); return; }
  if (act === 'save') return save();
  if (act === 'discard') { if (confirm('Discard all unsaved changes?')) { A.imp = null; await loadData(); } return; }
  const tab = t.closest('[data-tab]');
  if (tab) { A.tab = tab.dataset.tab; $$('[data-tab]').forEach((b) => b.setAttribute('aria-selected', b === tab)); renderPanel(); return; }
  if (act === 'add-open') { const box = $('[data-add]'); box.hidden = false; box.innerHTML = addFormHtml(); $('[data-addform]').addEventListener('submit', (ev) => { ev.preventDefault(); submitAdd(ev.target); }); $('[name=artist]', box).focus(); return; }
  if (act === 'add-close') { $('[data-add]').hidden = true; return; }
  if (act === 'apply-import') return applyImport();
  if (act === 'cancel-import') { A.imp = null; return panelImport($('[data-panel]')); }
  if (act === 'lookup-new') return lookupNew();
  if (act === 'dl-json') { const stamp = new Date().toISOString().slice(0, 10); return download(`record-room-backup-${stamp}.json`, JSON.stringify({ app: 'gils-record-room', schema: 1, exportedAt: new Date().toISOString(), version: A.data.version, ...A.work }, null, 1), 'application/json'); }
  if (act === 'dl-csv') return download(`record-room-collection-${new Date().toISOString().slice(0, 10)}.csv`, exportCsv(), 'text/csv;charset=utf-8');
  if (act === 'ns-set' || act === 'ns-random' || act === 'ns-clear') {
    const s = A.work.settings;
    if (act === 'ns-clear') s.nowSpinning = { albumId: null, note: '', since: null };
    else {
      let id = $('[data-ns-album]').value;
      if (act === 'ns-random') { const pool = A.work.albums.filter((a) => !a.hidden); id = pool[Math.floor(Math.random() * pool.length)]?.id; }
      if (!id) { toast('Choose an album first.'); return; }
      s.nowSpinning = { albumId: id, note: $('[data-ns-note]').value.trim(), since: new Date().toISOString() };
    }
    setDirty(true); panelSpinning($('[data-panel]')); toast(act === 'ns-clear' ? 'Cleared. Save to publish.' : 'Set. Save to publish.');
    return;
  }
  const pick = t.closest('[data-pick]');
  if (pick && A.imp?.pick) { A.imp.pick[pick.dataset.pick][+pick.dataset.i] = pick.checked; return; }
  const row = t.closest('[data-row]');
  if (row) {
    const a = findAlbum(row); if (!a) return;
    const k = row.dataset.row;
    if (k === 'fav') { a.favorite = !a.favorite; row.setAttribute('aria-pressed', a.favorite); setDirty(true); }
    if (k === 'hide') { a.hidden = !a.hidden; setDirty(true); panelAlbums($('[data-panel]')); }
    if (k === 'edit') { A.open = A.open === a.id ? null : a.id; A.lookup = null; panelAlbums($('[data-panel]')); }
    if (k === 'remove') {
      if (!confirm(`Remove “${a.title}” from the collection? (It disappears from the site when you save. A backup keeps a copy.)`)) return;
      A.work.albums = A.work.albums.filter((x) => x.id !== a.id); delete A.work.notes[a.id];
      for (const key of ['nowSpinning', 'featured']) if (A.work.settings[key]?.albumId === a.id) A.work.settings[key].albumId = null;
      setDirty(true); panelAlbums($('[data-panel]'));
    }
    return;
  }
  const mb = t.closest('[data-mb]');
  if (mb) {
    const a = findAlbum(mb); if (!a) return;
    const k = mb.dataset.mb;
    if (k === 'clear') { Object.assign(a, { mbid: null, mbTitle: null, mbType: null, mbSecondary: null, originalDate: null, originalYear: null, coverStatus: 'none', links: [], mbStatus: 'none', mbNote: 'Unlinked by the owner.' }); A.lookup = null; setDirty(true); panelAlbums($('[data-panel]')); return; }
    if (k === 'apply') { if (A.lookup?.result) { applyMb(a, A.lookup.result); setDirty(true); toast('Applied. Save to publish.'); A.lookup = null; panelAlbums($('[data-panel]')); } return; }
    let body = {};
    if (k === 'use') {
      const m = ($('[data-mb-id]', mb.closest('.mb-box')).value || '').match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      if (!m) { toast('Paste a MusicBrainz release-group ID or link.'); return; }
      body = { mbid: m[0] };
    }
    A.lookup = { id: a.id, busy: true }; panelAlbums($('[data-panel]'));
    try { const r = await mbLookup(a, body); A.lookup = { id: a.id, result: r }; if (r.status !== 'matched' && r.status !== 'manual') { recordMiss(a, r); setDirty(true); } }
    catch (err) { A.lookup = { id: a.id, error: err.status === 404 ? 'That ID is not a MusicBrainz release group.' : err.message }; }
    panelAlbums($('[data-panel]'));
  }
}

document.addEventListener('input', (e) => {
  const f = e.target.dataset?.field;
  if (!f) return;
  const a = findAlbum(e.target); if (!a) return;
  if (f === 'publicNote') a.publicNote = e.target.value || null;
  if (f === 'privateNote') { if (e.target.value) A.work.notes[a.id] = e.target.value; else delete A.work.notes[a.id]; }
  setDirty(true);
});

start();
