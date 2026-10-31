/*
 * Admin im Aufbau von Transfer. Ansichten über den Hash:
 *   #/              Startseite „Reviews": Projekte und Einzelne Videos
 *   #/projekt/<id>  Projektseite
 *   #/links         alle Kunden-Links
 *   #/papierkorb    Papierkorb
 *
 * Klick auf eine Kachel öffnet sie: ein Projekt auf seiner Seite, ein Video
 * auf der Kundenseite in neuem Tab. Die Checkbox oder Cmd/Strg-Klick wählt.
 * Auswahlschlüssel sind 'p:<id>' für Projekte und 'v:<id>' für Videos, im
 * Papierkorb 't:<typ>:<id>'.
 */
import { resumeUpload, initDrop, pickFiles, configureUploads } from './admin-upload.js';
import { openUploadDialog, openNewVersionDialog, openProjectDialog, openVideoDialog, openMoveDialog, dropMove, confirmDialog, configureDialogs } from './admin-dialogs.js';
import { $, h, icon, iconButton, toast, api, copyText, fmtDay, fmtDateTime } from './admin-ui.js';

export const state = {
  route: { name: 'home', id: null },
  layout: readLayout(),
  selection: new Set(),
  data: null,
};

/*
 * Aktionen der Knöpfe. Die Dialoge liegen in admin-dialogs.js, die Knöpfe
 * rufen immer handlers.<name>.
 */
const uploadTarget = () => (state.route.name === 'trash' ? null : { projectId: state.route.name === 'project' ? state.route.id : null });

/** In den Papierkorb nach Bestätigung. items: {type: 'project'|'video', id}. */
async function trashItems(items) {
  const cards = currentItems();
  const title = (i) => cards.find((c) => c.type === i.type && c.card.id === i.id)?.card.title || '';
  let text;
  if (items.length > 1) text = `${plural(items.length, 'Eintrag', 'Einträge')} in den Papierkorb legen?`;
  else if (items[0].type === 'project') text = `Das Projekt „${title(items[0])}“ mit allen Videos in den Papierkorb legen?`;
  else text = `„${title(items[0])}“ mit allen Versionen in den Papierkorb legen?`;
  if (!(await confirmDialog(text))) return;
  try {
    await api('/admin/trash', { method: 'POST', body: { items } });
  } catch (e) {
    toast(e.message || String(e));
    return;
  }
  toast('In den Papierkorb gelegt');
  state.selection.clear();
  await load(true);
}

/** Wiederherstellen aus dem Papierkorb. items: {type, id}. */
async function restoreItems(items) {
  try {
    await api('/admin/trash/restore', { method: 'POST', body: { items } });
  } catch (e) {
    toast(e.message || String(e));
    return;
  }
  toast(items.length === 1 ? 'Wiederhergestellt' : `${plural(items.length, 'Eintrag', 'Einträge')} wiederhergestellt`);
  state.selection.clear();
  await load(true);
}

const purgeText = (n) => `Löscht ${plural(n, 'Element', 'Elemente')} samt Kommentaren und die Videos bei Bunny. Das lässt sich nicht rückgängig machen.`;

/** Endgültig löschen nach Bestätigung. items: {type, id}, ohne Angabe der ganze Papierkorb. */
async function purgeItems(items) {
  const all = items === undefined;
  const n = all ? (state.data?.items.length || 0) : items.length;
  if (!n || !(await confirmDialog(purgeText(n), all ? 'Papierkorb leeren' : 'Endgültig löschen'))) return;
  try {
    await api('/admin/trash/purge', { method: 'POST', body: all ? { all: true } : { items } });
  } catch (e) {
    toast(e.message || String(e));
    return;
  }
  toast('Endgültig gelöscht');
  state.selection.clear();
  await load(true);
}
const emptyTrash = () => purgeItems();

export const handlers = {
  upload: () => openUploadDialog(uploadTarget() || { projectId: null }),
  newProject: () => openProjectDialog(null),
  editProject: (project) => openProjectDialog(project),
  editVideo: (video) => openVideoDialog(video.id),
  newVersion: (video) => openNewVersionDialog(video),
  resumeUpload: (video) => {
    if (!video.version) return;
    pickFiles((files) => resumeUpload(video.version.id, files[0]), { multiple: false });
  },
  move: (videos) => openMoveDialog(videos),
  trash: trashItems,
  restore: restoreItems,
  purge: purgeItems,
  emptyTrash,
};
configureUploads({ reload: () => load(true) });
configureDialogs({ state, load, navigate });
initDrop(uploadTarget);

/* ---------- Ansicht merken ---------- */

function readLayout() {
  try { return localStorage.getItem('review-layout') === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
}
function setLayout(layout) {
  state.layout = layout;
  try { localStorage.setItem('review-layout', layout); } catch { /* nur Komfort */ }
  render();
}

/* ---------- Routen und Laden ---------- */

function parseHash() {
  const hash = location.hash.replace(/^#/, '') || '/';
  if (hash === '/papierkorb') return { name: 'trash', id: null };
  if (hash === '/links') return { name: 'links', id: null };
  const m = hash.match(/^\/projekt\/(\d+)$/);
  return m ? { name: 'project', id: Number(m[1]) } : { name: 'home', id: null };
}

export function navigate(hash) {
  if (location.hash === hash || (hash === '#/' && !location.hash)) load(true);
  else location.hash = hash;
}

// Kommt eine ältere Antwort nach einer neueren an, darf sie den Stand nicht überschreiben.
let loadSeq = 0;
let pollTimer = 0;

/** Lädt die aktuelle Ansicht neu. keepSelection behält die Auswahl, solange die Einträge noch da sind. */
export async function load(keepSelection = false) {
  clearTimeout(pollTimer);
  // Ein Neuaufbau mitten im Ziehen entfernt die gezogene Zeile und bricht das
  // Ziehen ab. Das Nachladen im Hintergrund wartet deshalb.
  if (keepSelection && dragVideos) { pollTimer = setTimeout(() => load(true), 1000); return; }
  const seq = ++loadSeq;
  const route = parseHash();
  const changed = route.name !== state.route.name || route.id !== state.route.id;
  state.route = route;
  if (changed || !keepSelection) state.selection.clear();
  if (changed) { state.data = null; render(); }
  try {
    let data = null;
    if (route.name === 'home') data = await api('/admin/library');
    else if (route.name === 'project') data = await api(`/admin/projects/${route.id}`);
    else if (route.name === 'trash') data = await api('/admin/trash');
    else if (route.name === 'links') data = await api('/admin/links');
    if (seq !== loadSeq) return;
    state.data = data;
  } catch (e) {
    if (seq !== loadSeq) return;
    if (route.name === 'project' && e.status === 404) { location.replace('#/'); return; }
    toast(e.message || String(e));
  }
  const keys = new Set(currentItems().map((i) => i.key));
  for (const k of [...state.selection]) if (!keys.has(k)) state.selection.delete(k);
  render();
  // Solange Bunny noch verarbeitet, alle 5 Sekunden neu laden.
  if (currentItems().some((i) => i.type === 'video' && i.card.version?.video_status === 'encoding')) {
    pollTimer = setTimeout(() => load(true), 5000);
  }
}

/** Alle Einträge der aktuellen Ansicht: {key, type, card}. */
function currentItems() {
  const d = state.data;
  if (!d) return [];
  if (state.route.name === 'trash') return (d.items || []).map((c) => ({ key: `t:${c.type}:${c.id}`, type: c.type, card: c }));
  const vids = (d.videos || []).map((c) => ({ key: `v:${c.id}`, type: 'video', card: c }));
  if (state.route.name === 'home') return [...(d.projects || []).map((c) => ({ key: `p:${c.id}`, type: 'project', card: c })), ...vids];
  if (state.route.name === 'project') return vids;
  return [];
}
const selectedItems = () => currentItems().filter((i) => state.selection.has(i.key));

/* ---------- Links ---------- */

const shareBase = () => state.data?.share_base || location.origin;
const viewPath = (item) => (item.type === 'project' ? `/p/${item.card.slug}` : `/r/${item.card.slug}`);

function openView(item) {
  window.open(shareBase() + viewPath(item), '_blank', 'noopener');
}
async function copyLink(item) {
  const url = shareBase() + viewPath(item);
  toast(await copyText(url) ? 'Link kopiert' : url);
}

/* ---------- Aktionen ---------- */

/**
 * Aktionen für eine Auswahl. Dieselbe Liste speist die Auswahlleiste und
 * die Symbole an der Zeile. Mehrere Einträge: Verschieben nur, wenn alle
 * Videos sind, In den Papierkorb immer.
 */
function actionsFor(items) {
  if (!items.length) return [];
  if (state.route.name === 'trash') {
    const ref = items.map((i) => ({ type: i.type, id: i.card.id }));
    return [
      { key: 'restore', label: 'Wiederherstellen', fn: () => handlers.restore(ref) },
      { key: 'purge', icon: 'trash', label: 'Endgültig löschen', danger: true, fn: () => handlers.purge(ref) },
    ];
  }
  const toTrash = { key: 'trash', label: 'In den Papierkorb', danger: true,
    fn: () => handlers.trash(items.map((i) => ({ type: i.type, id: i.card.id }))) };
  if (items.length > 1) {
    return [
      items.every((i) => i.type === 'video') && { key: 'move', label: 'Verschieben', fn: () => handlers.move(items.map((i) => i.card)) },
      toTrash,
    ].filter(Boolean);
  }
  const item = items[0];
  const c = item.card;
  const common = [
    { key: 'link', label: 'Link kopieren', fn: () => copyLink(item) },
    { key: 'eye', label: 'Ansehen', fn: () => openView(item) },
  ];
  if (item.type === 'project') {
    return [...common, { key: 'edit', label: 'Bearbeiten', fn: () => handlers.editProject(c) }, toTrash];
  }
  const ver = c.version;
  return [
    ...common,
    { key: 'edit', label: 'Bearbeiten', fn: () => handlers.editVideo(c) },
    { key: 'version', label: 'Neue Version hochladen', fn: () => handlers.newVersion(c) },
    ver?.video_status === 'uploading' && { key: 'upload', label: 'Upload fortsetzen', fn: () => handlers.resumeUpload(c) },
    ver?.fps && { key: 'edl', icon: 'download', label: 'EDL herunterladen', fn: () => { location.href = `/admin/versions/${ver.id}/edl`; } },
    { key: 'move', label: 'Verschieben', fn: () => handlers.move([c]) },
    toTrash,
  ].filter(Boolean);
}

/** Symbole am Zeilenende. Schmal, ohne Maus und auf Kacheln bleibt nur „mehr“, das das Aktionen-Menü öffnet. */
function rowActions(item) {
  const more = h('button', {
    class: 'ibtn ibtn--more', type: 'button', 'aria-label': 'Aktionen', 'aria-haspopup': 'menu', dataset: { tip: 'Aktionen' },
    onclick: (ev) => {
      ev.stopPropagation();
      state.selection = new Set([item.key]);
      syncSelection();
      const r = ev.currentTarget.getBoundingClientRect();
      openMenu(r.right, r.bottom + 4, [item], true);
    },
  }, icon('more'));
  return h('span', { class: 'c-actions' }, ...actionsFor([item]).map((a) => iconButton(a)), more);
}

/* ---------- Aktionen-Menü (wie in Transfer) ---------- */

const menu = h('div', { class: 'ctx', role: 'menu', hidden: true });
document.body.append(menu);

/** Menü an x/y öffnen. alignRight: rechte Kante an x (für den „mehr“-Knopf). */
function openMenu(x, y, items, alignRight = false) {
  const acts = actionsFor(items);
  if (!acts.length) return;
  menu.replaceChildren(
    h('div', { class: 'ctx__head' }, items.length === 1 ? items[0].card.title : `${items.length} ausgewählt`),
    ...acts.map((a) => h('button', {
      class: `ctx__item ${a.danger ? 'ctx__item--danger' : ''}`.trim(), type: 'button', role: 'menuitem', dataset: { action: a.key },
      onclick: () => { closeMenu(); a.fn(); },
    }, icon(a.icon || a.key), h('span', {}, a.label))));
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  const left = alignRight ? x - r.width : x;
  menu.style.left = `${Math.max(8, Math.min(left, innerWidth - r.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
  menu.querySelector('.ctx__item').focus({ preventScroll: true });
}

function closeMenu() {
  menu.hidden = true;
}

$('list').addEventListener('contextmenu', (ev) => {
  const row = ev.target.closest('.row[data-key]');
  if (!row) return;
  ev.preventDefault();
  const key = row.dataset.key;
  // Rechtsklick auf eine nicht gewählte Zeile wählt nur diese, wie im Finder.
  if (!state.selection.has(key)) {
    state.selection = new Set([key]);
    syncSelection();
  }
  openMenu(ev.clientX, ev.clientY, selectedItems());
});
document.addEventListener('mousedown', (ev) => { if (!menu.hidden && !menu.contains(ev.target)) closeMenu(); });
window.addEventListener('blur', closeMenu);
window.addEventListener('resize', closeMenu);
document.addEventListener('scroll', closeMenu, true);
menu.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeMenu(); return; }
  if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
  ev.preventDefault();
  const items = [...menu.querySelectorAll('.ctx__item')];
  const i = items.indexOf(document.activeElement);
  items[(i + (ev.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
});

/* ---------- Darstellung ---------- */

const STATUS = { uploading: 'Upload offen', encoding: 'wird verarbeitet …', failed: 'Fehler' };

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function badge(n) {
  return n > 0 ? h('span', { class: 'badge badge--solid', title: plural(n, 'offener Kommentar', 'offene Kommentare') }, String(n)) : null;
}

/** Vorschaubild. Lädt es nicht, bleibt das Symbol stehen. */
function thumbImg(src) {
  return h('img', { src, alt: '', loading: 'lazy', draggable: 'false',
    onerror: (ev) => {
      const img = ev.currentTarget;
      const cell = img.parentElement;
      img.remove();
      // Im Projektraster fällt nur das Bild weg. Ohne Bild bleibt ein Symbol.
      if (cell && !cell.querySelector('img')) {
        const quad = cell.classList.contains('c-thumb--quad');
        cell.className = 'c-thumb';
        cell.append(icon(quad ? 'folder' : 'video'));
      }
    } });
}

function videoThumb(c) {
  const cell = h('span', { class: 'c-thumb' });
  const status = c.version ? c.version.video_status : null;
  if (status === 'ready' && c.thumb) cell.append(thumbImg(c.thumb));
  else if (status && STATUS[status]) cell.append(h('span', { class: `c-thumb__status${status === 'failed' ? ' is-error' : ''}` }, STATUS[status]));
  else cell.append(icon('video'));
  // Aufrufe aller Versionen. Nur hier im Admin, die Kundenseiten zeigen keine Zahlen.
  if (c.view_count > 0) {
    cell.append(h('span', { class: 'c-thumb__badge c-thumb__views', title: plural(c.view_count, 'Aufruf', 'Aufrufe') },
      icon('eye'), String(c.view_count)));
  }
  return cell;
}

function projectThumb(c) {
  const n = c.thumbs.length;
  if (!n) return h('span', { class: 'c-thumb' }, icon('folder'));
  return h('span', { class: `c-thumb c-thumb--quad c-thumb--q${n}` }, ...c.thumbs.map(thumbImg));
}

/** Datum der aktuellen Version, bei offenem Upload oder Verarbeitung der Status. */
function videoState(c) {
  const status = c.version ? c.version.video_status : null;
  if (!c.version) return h('span', {}, 'Keine Version');
  if (STATUS[status]) return h('span', { class: status === 'failed' ? 'is-status is-error' : 'is-status' }, STATUS[status]);
  return h('span', {}, fmtDay(c.version.created_at));
}

function verTag(c) {
  return c.version && c.version.number > 1 ? h('span', { class: 'c-ver' }, `v${c.version.number}`) : null;
}

function check(item, label) {
  return h('span', { class: 'c-check' }, h('input', { type: 'checkbox', checked: state.selection.has(item.key), 'aria-label': `${label} auswählen` }));
}

function videoRow(item) {
  const c = item.card;
  return h('div', { class: rowClass(item, 'row--vid'), dataset: { key: item.key }, draggable: 'true' },
    videoThumb(c),
    check(item, c.title),
    h('span', { class: 'c-name' }, h('span', { class: 'c-label' },
      h('span', { class: 'name' }, c.title, verTag(c)),
      h('span', { class: 'c-sub' }, videoState(c), badge(c.open_count)))),
    h('span', { class: 'c-date' }, videoState(c)),
    h('span', { class: 'c-open' }, badge(c.open_count)),
    h('span', { class: 'c-views' }, String(c.view_count)),
    h('span', { class: 'c-last' }, c.last_viewed_at ? fmtDateTime(c.last_viewed_at) : '–'),
    rowActions(item));
}

function projectRow(item) {
  const c = item.card;
  const sub = `${plural(c.video_count, 'Video', 'Videos')} · ${c.open_count} offen`;
  return h('div', { class: rowClass(item, 'row--proj row--folder'), dataset: { key: item.key } },
    projectThumb(c),
    check(item, c.title),
    h('span', { class: 'c-name' }, icon('folder'), h('span', { class: 'c-label' },
      h('span', { class: 'name name--folder' }, c.title),
      h('span', { class: 'c-sub' }, sub))),
    h('span', { class: 'c-count' }, plural(c.video_count, 'Video', 'Videos')),
    h('span', { class: 'c-open' }, badge(c.open_count)),
    h('span', { class: 'c-date' }, fmtDay(c.updated_at)),
    rowActions(item));
}

function rowClass(item, extra) {
  return ['row', extra, state.selection.has(item.key) && 'is-selected'].filter(Boolean).join(' ');
}

/** Ein Abschnitt mit eigener Liste, damit die Überschrift nicht ins Kachelraster fällt. */
function section(name, label, items, type) {
  const isVid = type === 'video';
  const head = h('div', { class: `row row--head ${isVid ? 'row--vid' : 'row--proj'}` },
    h('span', { class: 'c-check' }, h('input', { type: 'checkbox', 'aria-label': 'Alle auswählen', dataset: { all: name },
      checked: items.length > 0 && items.every((i) => state.selection.has(i.key)) })),
    h('span', {}, 'Titel'),
    ...(isVid
      ? [h('span', { class: 'c-date' }, 'Datum'), h('span', { class: 'c-open' }, 'Offen'), h('span', { class: 'c-views' }, 'Aufrufe'), h('span', { class: 'c-last' }, 'Letzter Aufruf')]
      : [h('span', { class: 'c-count' }, 'Videos'), h('span', { class: 'c-open' }, 'Offen'), h('span', { class: 'c-date' }, 'Geändert')]),
    h('span', { class: 'c-actions' }));
  const list = h('div', { class: `list${state.layout === 'grid' ? ' is-grid' : ''}`, dataset: { section: name } },
    head, ...items.map(isVid ? videoRow : projectRow));
  return h('section', { class: 'lib' }, label ? h('h2', { class: 'section-label' }, label) : null, list);
}

function emptyState(title, text) {
  return h('div', { class: 'empty' },
    h('h1', { class: 'page-title' }, title),
    text ? h('p', {}, text) : null,
    h('p', {}, h('button', { class: 'btn', type: 'button', id: 'btn-empty-upload', onclick: () => handlers.upload() }, 'Video hochladen')));
}

const TRASH_ICON = { project: 'folder', video: 'video', version: 'version' };
const TRASH_TYPE = { project: 'Projekt', video: 'Video', version: 'Version' };

function trashRow(item) {
  const c = item.card;
  const purge = `wird am ${fmtDay(c.purge_at)} gelöscht`;
  return h('div', { class: rowClass(item, 'row--trash'), dataset: { key: item.key } },
    check(item, c.title),
    h('span', { class: 'c-name', title: TRASH_TYPE[item.type] }, icon(TRASH_ICON[item.type]), h('span', { class: 'c-label' },
      h('span', { class: 'name' }, c.title),
      h('span', { class: 'c-sub' }, c.parent_title ? `${c.parent_title} · ${purge}` : purge))),
    h('span', { class: 'c-from' }, c.parent_title || ''),
    h('span', { class: 'c-date' }, fmtDay(c.trashed_at)),
    h('span', { class: 'c-purge' }, purge),
    rowActions(item));
}

/* ---------- Links (wie in Transfer) ---------- */

const DL_SHORT = { off: 'kein Download', mp4: 'Download MP4', original: 'Download Original', both: 'Download MP4 + Original' };

function linkRow(item) {
  const c = item.card;
  const isProject = item.type === 'project';
  const target = isProject
    ? plural(c.video_count, 'Video', 'Videos')
    : (c.project_title ? `im Projekt ${c.project_title}` : 'einzelnes Video');
  const views = isProject ? null
    : `${plural(c.view_count, 'Aufruf', 'Aufrufe')}${c.last_viewed_at ? `, zuletzt ${fmtDateTime(c.last_viewed_at)}` : ''}`;
  const dl = DL_SHORT[isProject ? c.download : c.effective_download] || '';
  const acts = [
    { key: 'link', label: 'Link kopieren', fn: () => copyLink(item) },
    { key: 'eye', label: 'Ansehen', fn: () => openView(item) },
    isProject
      ? { key: 'edit', label: 'Bearbeiten', fn: () => handlers.editProject(c) }
      : { key: 'edit', label: 'Bearbeiten', fn: () => handlers.editVideo(c) },
  ];
  return h('div', { class: 'lrow', dataset: { key: item.key } },
    h('div', { class: 'lrow__main' },
      h('div', { class: 'lrow__title' },
        h('span', { class: 'lrow__name' }, c.title),
        c.has_password && h('span', { class: 'lrow__lock', title: 'mit Passwort', 'aria-label': 'mit Passwort' }, icon('lock'))),
      h('div', { class: 'lrow__sub' },
        c.project_id != null && !isProject
          ? h('button', { type: 'button', class: 'linkbtn lrow__target', onclick: () => navigate(`#/projekt/${c.project_id}`) }, target)
          : h('span', { class: 'lrow__target' }, target)),
      h('div', { class: 'lrow__sub muted' },
        h('span', { class: 'lrow__url' }, shareBase() + viewPath(item)),
        ' · ', [dl, views].filter(Boolean).join(' · '))),
    h('span', { class: 'c-actions' }, ...acts.map((a) => iconButton(a))));
}

function renderLinks() {
  const d = state.data;
  $('list').classList.remove('is-grid');
  const section = (title, rows, empty) => h('section', { class: 'links' },
    h('h2', { class: 'links__head' }, title, h('span', { class: 'muted' }, rows.length ? ` ${rows.length}` : '')),
    rows.length ? rows.map(linkRow) : h('p', { class: 'hint' }, empty));
  $('list').replaceChildren(
    section('Projekt-Links', (d.projects || []).map((c) => ({ key: `p:${c.id}`, type: 'project', card: c })),
      'Noch keine Projekte.'),
    section('Video-Links', (d.videos || []).map((c) => ({ key: `v:${c.id}`, type: 'video', card: c })),
      'Noch keine Videos.'));
}

function renderTrash() {
  const items = currentItems();
  const days = state.data.trash_days;
  const hint = h('p', { class: 'hint' }, `Alles hier wird nach ${days} Tagen endgültig gelöscht.`);
  if (!items.length) {
    $('list').replaceChildren(h('div', { class: 'empty' }, h('p', {}, 'Der Papierkorb ist leer.'), hint));
    return;
  }
  const head = h('div', { class: 'row row--head row--trash' },
    h('span', { class: 'c-check' }, h('input', { type: 'checkbox', 'aria-label': 'Alle auswählen', dataset: { all: 'trash' },
      checked: items.every((i) => state.selection.has(i.key)) })),
    h('span', {}, 'Titel'), h('span', { class: 'c-from' }, 'Gehört zu'), h('span', { class: 'c-date' }, 'Gelöscht'), h('span', { class: 'c-purge' }, 'Endgültig'),
    h('span', { class: 'c-actions' }));
  $('list').replaceChildren(
    h('section', { class: 'lib' }, h('div', { class: 'list', dataset: { section: 'trash' } }, head, ...items.map(trashRow))),
    hint);
}

function renderList() {
  const list = $('list');
  const { name } = state.route;
  if (name === 'trash' && state.data) { renderTrash(); return; }
  if (name === 'links' && state.data) { renderLinks(); return; }
  if (!state.data) { list.replaceChildren(h('p', { class: 'hint' }, 'Lade …')); return; }
  const items = currentItems();
  const projects = items.filter((i) => i.type === 'project');
  const videos = items.filter((i) => i.type === 'video');
  if (name === 'project') {
    list.replaceChildren(videos.length ? section('videos', null, videos, 'video') : emptyState('Noch keine Videos', 'Dieses Projekt ist leer.'));
    return;
  }
  if (!items.length) { list.replaceChildren(emptyState('Noch keine Reviews')); return; }
  list.replaceChildren(
    projects.length ? section('projects', 'Projekte', projects, 'project') : '',
    videos.length ? section('videos', 'Einzelne Videos', videos, 'video') : '');
}

function renderCrumbs() {
  const crumbs = $('crumbs');
  const { name } = state.route;
  if (name === 'trash') { crumbs.replaceChildren(h('span', { class: 'crumb crumb--static' }, 'Papierkorb')); return; }
  if (name === 'links') { crumbs.replaceChildren(h('h1', { class: 'crumb crumb--static' }, 'Links')); return; }
  if (name === 'home') { crumbs.replaceChildren(h('h1', { class: 'crumb crumb--static' }, 'Reviews')); return; }
  const title = state.data?.project?.title || '…';
  crumbs.replaceChildren(
    h('button', { class: 'crumb', type: 'button', dataset: { drop: 'single' }, onclick: () => navigate('#/') }, 'Reviews'),
    h('span', { class: 'crumb__sep' }, '/'),
    h('h1', { class: 'crumb crumb--static' }, title));
}

/**
 * Die Leiste bleibt immer stehen, ohne Auswahl mit einer Zusammenfassung.
 * Würde sie erst mit der Auswahl erscheinen, rutschte die Liste nach unten.
 */
function renderSelbar() {
  const sel = selectedItems();
  const items = currentItems();
  $('selbar').classList.toggle('is-empty', !sel.length);
  $('sel-clear').hidden = !sel.length;
  $('layout').hidden = state.route.name === 'trash';
  for (const b of $('layout').querySelectorAll('button')) b.classList.toggle('is-on', b.dataset.layout === state.layout);
  for (const l of $('list').querySelectorAll('.list')) l.classList.toggle('has-sel', sel.length > 0);
  if (!sel.length) {
    if (state.route.name === 'trash') {
      $('sel-count').textContent = items.length ? plural(items.length, 'Eintrag', 'Einträge') : '';
      $('sel-actions').replaceChildren();
      return;
    }
    const p = items.filter((i) => i.type === 'project').length;
    const v = items.length - p;
    const parts = [p && plural(p, 'Projekt', 'Projekte'), v && plural(v, 'Video', 'Videos')].filter(Boolean);
    $('sel-count').textContent = parts.join(' · ');
    $('sel-actions').replaceChildren();
    return;
  }
  $('sel-count').textContent = `${sel.length} ausgewählt`;
  $('sel-actions').replaceChildren(...actionsFor(sel).map((a) => iconButton(a, 'ibtn--bar')));
}

export function render() {
  const { name } = state.route;
  const nav = name === 'project' ? 'home' : name;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('is-active', a.dataset.nav === nav));
  $('btn-new-project').hidden = name !== 'home';
  $('btn-project-link').hidden = name !== 'project';
  $('btn-project-edit').hidden = name !== 'project';
  $('btn-upload').hidden = name === 'trash' || name === 'links';
  $('selbar').hidden = name === 'links';
  $('btn-empty-trash').hidden = name !== 'trash';
  $('btn-empty-trash').disabled = !state.data?.items?.length;
  renderCrumbs();
  renderList();
  renderSelbar();
}

/** Auswahl in der vorhandenen Liste nachziehen, ohne sie neu aufzubauen. */
function syncSelection() {
  for (const row of $('list').querySelectorAll('.row[data-key]')) {
    const on = state.selection.has(row.dataset.key);
    row.classList.toggle('is-selected', on);
    const cb = row.querySelector('.c-check input');
    if (cb) cb.checked = on;
  }
  for (const all of $('list').querySelectorAll('input[data-all]')) {
    const keys = [...$('list').querySelectorAll(`.list[data-section="${all.dataset.all}"] .row[data-key]`)].map((r) => r.dataset.key);
    all.checked = keys.length > 0 && keys.every((k) => state.selection.has(k));
  }
  renderSelbar();
}

function toggle(key) {
  state.selection.has(key) ? state.selection.delete(key) : state.selection.add(key);
  syncSelection();
}

/* ---------- Verschieben per Drag & Drop ---------- */

// Eigener Typ, damit der Datei-Drop (admin-upload.js, reagiert nur auf
// „Files“) ein internes Ziehen nie für einen Upload hält.
const DRAG_TYPE = 'application/x-review-video';
let dragVideos = null;
let dropTarget = null;

/** Ziel unter dem Zeiger: eine Projektzeile oder der Rückweg „Reviews“ (= Einzelnes Video). */
function dropTargetAt(el) {
  const t = el && el.closest && el.closest('.row--proj[data-key], .crumb[data-drop]');
  if (!t) return null;
  if (t.classList.contains('crumb')) return { el: t, to: null };
  return { el: t, to: Number(t.dataset.key.slice(2)) };
}

function setDropTarget(el) {
  if (dropTarget === el) return;
  if (dropTarget) dropTarget.classList.remove('is-drop');
  dropTarget = el;
  if (el) el.classList.add('is-drop');
}

$('list').addEventListener('dragstart', (ev) => {
  const row = ev.target.closest('.row--vid[data-key]');
  if (!row || state.route.name === 'trash') return;
  const key = row.dataset.key;
  // Nur Klassen umschalten: Ein Neuaufbau der Liste würde das gezogene Element entfernen und das Ziehen abbrechen.
  if (!state.selection.has(key)) { state.selection = new Set([key]); syncSelection(); }
  dragVideos = selectedItems().filter((i) => i.type === 'video').map((i) => i.card);
  ev.dataTransfer.setData(DRAG_TYPE, JSON.stringify(dragVideos.map((v) => v.id)));
  ev.dataTransfer.effectAllowed = 'move';
  const ghost = h('div', { class: 'drag-ghost' }, dragVideos.length === 1 ? dragVideos[0].title : plural(dragVideos.length, 'Video', 'Videos'));
  document.body.append(ghost);
  ev.dataTransfer.setDragImage(ghost, 12, 12);
  setTimeout(() => ghost.remove(), 0);
});
$('list').addEventListener('dragend', () => { dragVideos = null; setDropTarget(null); });

document.addEventListener('dragover', (ev) => {
  if (!dragVideos) return;
  const t = dropTargetAt(ev.target);
  const valid = t && dragVideos.some((v) => (v.project_id ?? null) !== t.to);
  setDropTarget(valid ? t.el : null);
  if (!valid) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = 'move';
});
document.addEventListener('drop', (ev) => {
  if (!dragVideos) return;
  ev.preventDefault();
  const t = dropTargetAt(ev.target);
  const videos = dragVideos;
  dragVideos = null;
  setDropTarget(null);
  if (t) dropMove(videos, t.to);
});

/* ---------- Klicks und Tastatur ---------- */

$('list').addEventListener('click', (ev) => {
  const all = ev.target.closest('input[data-all]');
  if (all) {
    const keys = [...$('list').querySelectorAll(`.list[data-section="${all.dataset.all}"] .row[data-key]`)].map((r) => r.dataset.key);
    for (const k of keys) all.checked ? state.selection.add(k) : state.selection.delete(k);
    syncSelection();
    return;
  }
  const row = ev.target.closest('.row[data-key]');
  if (!row) return;
  const key = row.dataset.key;
  // Auch ein Klick knapp neben die Checkbox wählt, statt die Kachel zu öffnen.
  if (ev.target.closest('.c-check')) { toggle(key); return; }
  if (ev.target.closest('.c-actions')) return;
  if (ev.metaKey || ev.ctrlKey) { toggle(key); return; }
  const item = currentItems().find((i) => i.key === key);
  if (!item) return;
  if (state.route.name === 'trash') { toggle(key); return; }
  if (item.type === 'project') navigate(`#/projekt/${item.card.id}`);
  else openView(item);
});

document.addEventListener('keydown', (ev) => {
  if ($('dlg').open || ev.target.matches('input, textarea, select')) return;
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'a' && currentItems().length) {
    ev.preventDefault();
    state.selection = new Set(currentItems().map((i) => i.key));
    syncSelection();
  } else if (ev.key === 'Escape' && state.selection.size) {
    state.selection.clear();
    syncSelection();
  }
});

$('sel-clear').addEventListener('click', () => { state.selection.clear(); syncSelection(); });
for (const b of $('layout').querySelectorAll('button')) {
  b.append(icon(b.dataset.layout));
  b.addEventListener('click', () => setLayout(b.dataset.layout));
}

$('btn-upload').addEventListener('click', () => handlers.upload());
$('btn-empty-trash').addEventListener('click', () => handlers.emptyTrash());
$('btn-new-project').addEventListener('click', () => handlers.newProject());
$('btn-project-edit').addEventListener('click', () => { if (state.data?.project) handlers.editProject(state.data.project); });
$('btn-project-link').addEventListener('click', () => {
  if (state.data?.project) copyLink({ type: 'project', card: state.data.project });
});
$('logout').addEventListener('click', async () => {
  try { await api('/admin/logout', { method: 'POST' }); } finally { location.href = '/admin'; }
});

window.addEventListener('hashchange', () => load());
load();
