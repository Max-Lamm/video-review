/*
 * Upload-Leiste und Drag & Drop, Aufbau wie in transfer. Die Queue lädt
 * nacheinander direkt zu Bunny (TUS), die Datei läuft nie über diesen Server.
 * Pro Datei entsteht ein neues Video oder, mit videoId, eine neue Version.
 */
import { $, h, toast, api } from './admin-ui.js';

// admin.js trägt hier ein, wie die Ansicht neu lädt und ob Drop gerade erlaubt ist.
const hooks = { reload: () => {}, dropTarget: () => null };
export function configureUploads(opts) { Object.assign(hooks, opts); }

const items = [];
let seq = 0;
let paused = false;
let running = false;

function fmtSize(b) {
  if (b < 1000) return `${b} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { b /= 1000; i++; } while (b >= 1000 && i < u.length - 1);
  return `${b.toLocaleString('de-DE', { maximumFractionDigits: b < 10 ? 1 : 0 })} ${u[i]}`;
}

const isActive = () => items.some((i) => ['waiting', 'uploading', 'preparing'].includes(i.state));

/* ---------- Eingang ---------- */

/** Dateiname ohne Endung, gekürzt auf 200 Zeichen. */
const titleOf = (file) => file.name.replace(/\.[^.]+$/, '').trim().slice(0, 200) || file.name.slice(0, 200);

/**
 * Stellt Dateien in die Queue. Mit target.videoId entsteht eine neue Version
 * (nur eine Datei), sonst pro Datei ein neues Video. target: {projectId, videoId,
 * title, download, downloadOverride, password}.
 */
export function enqueueUploads(files, target = {}) {
  files = [...files];
  if (!files.length) return;
  if (target.videoId && files.length > 1) { toast('Für eine neue Version bitte nur eine Datei wählen.'); return; }
  for (const file of files) {
    items.push({
      key: ++seq, file, state: 'waiting', error: '', bytes: 0, upload: null, versionId: null,
      mode: target.videoId ? 'version' : 'video',
      title: target.videoId ? '' : (files.length === 1 && target.title ? target.title : titleOf(file)),
      target,
    });
  }
  $('queue').classList.remove('is-collapsed');
  changed();
  pump();
}

/** „Upload fortsetzen": dieselbe Datei an der alten Stelle weiterladen. */
export function resumeUpload(versionId, file) {
  items.push({
    key: ++seq, file, state: 'waiting', error: '', bytes: 0, upload: null,
    versionId, mode: 'resume', title: file.name, target: {},
  });
  $('queue').classList.remove('is-collapsed');
  changed();
  pump();
}

/* ---------- Ablauf ---------- */

/**
 * Lädt die Datei per TUS zu Bunny. Der Fingerprint enthält die Video-ID:
 * Ohne sie würde dieselbe Datei in einem zweiten Review den Upload des
 * ersten fortsetzen und im falschen Video landen.
 */
function tusUpload(item, sig) {
  const file = item.file;
  return new Promise((resolve, reject) => {
    const upload = new window.tus.Upload(file, {
      endpoint: sig.endpoint,
      retryDelays: [0, 3000, 5000, 10000, 20000, 60000],
      headers: {
        AuthorizationSignature: sig.signature,
        AuthorizationExpire: String(sig.expire),
        LibraryId: String(sig.library_id),
        VideoId: sig.guid,
      },
      metadata: { filetype: file.type || 'video/mp4', title: file.name },
      fingerprint: (f) => Promise.resolve(['bunny', sig.guid, f.name, f.size, f.lastModified].join('-')),
      removeFingerprintOnSuccess: true,
      onProgress: (sent) => { item.bytes = sent; changed(); },
      onError: reject,
      onSuccess: resolve,
    });
    // abort() löst keinen Fehler aus, die Promise muss hier selbst enden.
    item.upload = { abort: () => { upload.abort(); reject(new Error('Upload abgebrochen')); } };
    upload.findPreviousUploads().then((previous) => {
      if (previous.length) upload.resumeFromPreviousUpload(previous[0]);
      upload.start();
    }, reject);
  });
}

/** Legt Video oder Version an (nur beim ersten Anlauf) und liefert die Signatur. */
async function prepare(item) {
  if (item.versionId) {
    return (await api(`/admin/versions/${item.versionId}/upload-signature`)).upload;
  }
  const t = item.target;
  let res;
  if (item.mode === 'version') {
    res = await api(`/admin/videos/${t.videoId}/versions`, { method: 'POST', body: { filename: item.file.name } });
  } else {
    const body = { title: item.title, filename: item.file.name };
    if (t.projectId != null) {
      body.project_id = t.projectId;
      if (t.downloadOverride && t.downloadOverride !== 'inherit') body.download_override = t.downloadOverride;
    } else {
      body.download = t.download || 'off';
      if (t.password) body.password = t.password;
    }
    res = await api('/admin/videos', { method: 'POST', body });
  }
  item.versionId = res.version_id;
  // Das neue Video soll sofort als „Upload offen“ in der Liste stehen.
  hooks.reload();
  return res.upload;
}

async function runItem(item) {
  item.state = 'uploading';
  item.error = '';
  changed();
  try {
    const sig = await prepare(item);
    if (item.state !== 'uploading') return;
    await tusUpload(item, sig);
    await api(`/admin/versions/${item.versionId}/uploaded`, { method: 'POST' });
    item.state = 'done';
    item.bytes = item.file.size;
    hooks.reload();
  } catch (e) {
    // Abbruch und Pause setzen den Zustand selbst vorher.
    if (item.state === 'uploading') {
      item.state = 'error';
      item.error = e?.message || String(e);
    }
  } finally {
    item.upload = null;
    changed();
  }
}

async function pump() {
  if (running) return;
  running = true;
  try {
    let next;
    while (!paused && (next = items.find((i) => i.state === 'waiting'))) await runItem(next);
  } finally {
    running = false;
    changed();
  }
}

function pause() {
  paused = true;
  const cur = items.find((i) => i.state === 'uploading');
  if (cur) { cur.state = 'waiting'; cur.upload?.abort(); }
  changed();
}

function resume() {
  paused = false;
  changed();
  pump();
}

/** Bricht nur den Upload ab. Das Video bleibt mit „Upload offen“ stehen. */
function cancel(item) {
  const wasRunning = item.state === 'uploading';
  item.state = 'canceled';
  item.upload?.abort();
  items.splice(items.indexOf(item), 1);
  changed();
  if (wasRunning) hooks.reload();
}

function retry(item) {
  item.state = 'waiting';
  item.error = '';
  changed();
  pump();
}

/* ---------- Darstellung ---------- */

let timer = 0;
function changed() {
  if (!timer) timer = setTimeout(() => { timer = 0; renderQueue(); }, 50);
}

// Breite per CSSOM setzen, ein style-Attribut verbietet die CSP.
function barFill(frac) {
  const el = h('span');
  el.style.width = `${(frac * 100).toFixed(1)}%`;
  return el;
}

const STATE_TEXT = { waiting: 'Wartet', done: 'Fertig' };

function renderQueue() {
  const q = $('queue');
  q.hidden = !items.length;
  if (!items.length) return;
  const total = items.reduce((n, i) => n + i.file.size, 0);
  const done = items.reduce((n, i) => n + (i.state === 'done' ? i.file.size : i.bytes), 0);
  const filesDone = items.filter((i) => i.state === 'done').length;
  const active = isActive();
  $('q-title').textContent = active ? `Uploads · ${filesDone} von ${items.length}` : `Uploads fertig · ${filesDone} von ${items.length}`;
  $('q-stat').textContent = active
    ? `${fmtSize(done)} von ${fmtSize(total)}${paused ? ' · pausiert' : ''}`
    : fmtSize(total);
  $('q-bar').value = total ? done / total : 1;
  $('q-pause').hidden = !active && !paused;
  $('q-pause').textContent = paused ? 'Fortsetzen' : 'Pause';
  $('q-clear').hidden = !items.some((i) => i.state === 'done');
  const order = { uploading: 0, error: 1, waiting: 2, done: 3 };
  const shown = [...items].sort((a, b) => order[a.state] - order[b.state]).slice(0, 150);
  $('q-list').replaceChildren(...shown.map((item) => {
    const pct = item.file.size ? item.bytes / item.file.size : 1;
    let status = STATE_TEXT[item.state] || '';
    if (item.state === 'uploading') status = item.versionId ? `${Math.floor(pct * 100)} %` : 'Wird vorbereitet';
    return h('li', { class: `qitem qitem--${item.state}` },
      h('div', { class: 'qitem__top' },
        h('span', { class: 'qitem__name', title: item.file.name }, item.file.name),
        h('span', { class: 'qitem__size' }, fmtSize(item.file.size))),
      h('div', { class: 'qitem__bar' }, barFill(item.state === 'done' ? 1 : pct)),
      h('div', { class: 'qitem__meta' },
        h('span', { class: 'muted' }, item.mode === 'version' ? 'Neue Version' : item.mode === 'resume' ? 'Fortsetzen' : item.title),
        h('span', {},
          item.state === 'error'
            ? [h('span', { class: 'msg' }, item.error), ' ', h('button', { class: 'linkbtn', type: 'button', onclick: () => retry(item) }, 'Erneut')]
            : status,
          item.state !== 'done' && h('button', { class: 'linkbtn qitem__x', type: 'button', 'aria-label': 'Abbrechen', title: 'Abbrechen', onclick: () => cancel(item) }, '×'))));
  }), ...(items.length > shown.length ? [h('li', { class: 'qitem muted' }, `… und ${items.length - shown.length} weitere`)] : []));
}

$('q-pause').addEventListener('click', () => (paused ? resume() : pause()));
$('q-clear').addEventListener('click', () => {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].state === 'done') items.splice(i, 1);
  changed();
});
$('q-toggle').addEventListener('click', () => {
  const c = $('queue').classList.toggle('is-collapsed');
  $('q-toggle').textContent = c ? '+' : '–';
});

window.addEventListener('beforeunload', (ev) => {
  if (isActive()) { ev.preventDefault(); ev.returnValue = ''; }
});

/* ---------- Datei wählen ---------- */

/** Öffnet den Dateidialog. onFiles bekommt die gewählten Dateien. */
export function pickFiles(onFiles, { multiple = true } = {}) {
  const input = $('pick-files');
  input.multiple = multiple;
  input.onchange = () => {
    const files = [...input.files];
    input.value = '';
    if (files.length) onFiles(files);
  };
  input.click();
}

/* ---------- Drag & Drop ---------- */

const isVideoFile = (f) => f.type.startsWith('video/') || /\.(mov|mxf)$/i.test(f.name);
const hasFiles = (ev) => ev.dataTransfer && [...ev.dataTransfer.types].includes('Files');

/** getTarget liefert {projectId} oder null, wenn Drop gerade aus sein soll (Papierkorb). */
export function initDrop(getTarget) {
  const drop = $('drop');
  const off = () => { drop.hidden = true; };
  const allowed = (ev) => hasFiles(ev) && getTarget() && !$('dlg').open;

  const over = (ev) => {
    if (!allowed(ev)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
    drop.hidden = false;
  };
  document.addEventListener('dragenter', over);
  document.addEventListener('dragover', over);
  document.addEventListener('dragleave', (ev) => { if (!ev.relatedTarget) off(); });
  document.addEventListener('drop', (ev) => {
    // Auch bei nicht erlaubtem Drop verhindern, dass der Browser die Datei öffnet.
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    off();
    const target = getTarget();
    if (!target || $('dlg').open) return;
    const files = [...ev.dataTransfer.files];
    const ok = files.filter(isVideoFile);
    const bad = files.filter((f) => !isVideoFile(f));
    if (bad.length) toast(bad.length === 1 ? `„${bad[0].name}“ ist kein Video und wurde übersprungen.` : `${bad.length} Dateien sind keine Videos und wurden übersprungen.`);
    if (ok.length) enqueueUploads(ok, { projectId: target.projectId ?? null });
  });
}
