/*
 * Dialoge des Admins: Upload, neue Version, Projekt, Video, Verschieben und
 * die Bestätigung für den Papierkorb. Alle nutzen <dialog class="dlg">,
 * Esc schließt (natives cancel), Fehler der API stehen in .msg im Dialog.
 */
import { h, iconButton, toast, api, fmtDateTime, fmtDay } from './admin-ui.js';
import { enqueueUploads } from './admin-upload.js';

// admin.js trägt hier Stand, Neuladen und Navigation ein. Ein Import von admin.js
// selbst würde die Seite ohne ?v= noch einmal als zweites Modul laden.
const app = { state: { route: {}, data: null }, load: async () => {}, navigate: () => {} };
export function configureDialogs(opts) { Object.assign(app, opts); }
const load = (...a) => app.load(...a);
const navigate = (...a) => app.navigate(...a);

const DOWNLOADS = [
  ['off', 'Kein Download'],
  ['mp4', 'Ansichtskopie (MP4, bis 1080p)'],
  ['original', 'Originaldatei'],
  ['both', 'Beides (Kunde wählt)'],
];

const dlLabel = (mode) => (DOWNLOADS.find(([v]) => v === mode) || [mode, mode])[1];

/** Download eines Videos im Projekt: wie das Projekt oder eine eigene Wahl. */
const overrideOptions = (projectDownload) => [
  ['inherit', projectDownload ? `Wie Projekt (${dlLabel(projectDownload)})` : 'Wie Projekt'],
  ...DOWNLOADS,
];

const VSTATUS = { uploading: 'Upload offen', encoding: 'wird verarbeitet …', ready: 'Bereit', failed: 'Fehler' };

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
let uid = 0;
const nextId = (p) => `${p}-${++uid}`;

/* ---------- Grundbausteine ---------- */

/**
 * Zeigt einen Dialog. build(close) liefert den Inhalt. Das Ergebnis ist der
 * Wert aus close(), bei Esc undefined. Der Hauptdialog ist #dlg, wer einen
 * zweiten über einem offenen braucht (Bestätigung), nimmt ein eigenes Element.
 */
function openDialog(build, { wide = false, own = false } = {}) {
  return new Promise((resolve) => {
    const dlg = own ? h('dialog', { class: 'dlg' }) : document.getElementById('dlg');
    if (own) document.body.append(dlg);
    dlg.classList.toggle('dlg--wide', wide);
    let done = false;
    const close = (value) => {
      if (done) return;
      done = true;
      if (dlg.open) dlg.close();
      if (own) dlg.remove();
      resolve(value);
    };
    dlg.replaceChildren(...build(close));
    dlg.onclose = () => close(undefined);
    dlg.showModal();
    const first = dlg.querySelector('[autofocus]');
    if (first) first.focus();
  });
}

const field = (label, control, id) => h('div', { class: 'field' }, h('label', { for: id }, label), control);

function select(options, value, id) {
  const el = h('select', { id }, ...options.map(([v, t]) => h('option', { value: v }, t)));
  el.value = value;
  return el;
}

/** Passwortwahl wie im alten Admin: behalten, neu setzen, entfernen. */
function passwordEdit(hint) {
  const id = nextId('pw');
  const mode = select([['keep', 'Behalten'], ['set', 'Neu setzen'], ['remove', 'Entfernen']], 'keep', id);
  const input = h('input', { type: 'text', autocomplete: 'off', maxlength: 200, placeholder: 'neues Passwort', class: 'pw-set', hidden: true, 'aria-label': 'Neues Passwort' });
  mode.addEventListener('change', () => {
    input.hidden = mode.value !== 'set';
    if (!input.hidden) input.focus();
  });
  return {
    node: h('div', { class: 'field' }, h('label', { for: id }, 'Passwort'), mode, input, h('p', { class: 'field__hint' }, hint)),
    /** Felder für den Body. */
    body: () => (mode.value === 'set' ? { password_action: 'set', password: input.value } : { password_action: mode.value }),
  };
}

/** Knöpfe unten. Absenden sperrt, bis die Antwort da ist. */
function buttons(okLabel, close, { danger = false } = {}) {
  const ok = h('button', { type: 'submit', class: danger ? 'btn btn--danger-solid' : 'btn' }, okLabel);
  return {
    ok,
    node: h('div', { class: 'dlg__btns' },
      h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => close(undefined) }, 'Abbrechen'), ok),
  };
}

/** Form, das async absendet und Fehler in msg zeigt. fn wirft mit der Meldung. */
function submitForm(msg, okBtn, fn) {
  return async (ev) => {
    ev.preventDefault();
    msg.textContent = '';
    okBtn.disabled = true;
    try {
      await fn();
    } catch (e) {
      msg.textContent = e.message || String(e);
      okBtn.disabled = false;
    }
  };
}

/** Bestätigung statt window.confirm. Liefert true nur bei „okLabel". */
export function confirmDialog(text, okLabel = 'In den Papierkorb', danger = true) {
  return openDialog((close) => [
    h('p', {}, text),
    h('div', { class: 'dlg__btns' },
      h('button', { type: 'button', class: 'btn btn--ghost', autofocus: true, onclick: () => close(false) }, 'Abbrechen'),
      h('button', { type: 'button', class: danger ? 'btn btn--danger-solid' : 'btn', onclick: () => close(true) }, okLabel)),
  ], { own: true }).then((v) => v === true);
}

/** Alle Projekte für Zielauswahlen. Auf der Startseite liegen sie schon im Stand. */
async function allProjects() {
  if (app.state.route.name === 'home' && app.state.data?.projects) return app.state.data.projects;
  return (await api('/admin/library')).projects;
}

/* ---------- Upload ---------- */

export async function openUploadDialog({ projectId = null } = {}) {
  let projects = [];
  try { projects = await allProjects(); } catch (e) { toast(e.message || String(e)); return; }
  openDialog((close) => {
    const files = h('input', { type: 'file', id: 'up-files', multiple: true, accept: 'video/*,.mov,.mxf', autofocus: true });
    const target = select([['', 'Einzelnes Video'], ...projects.map((p) => [String(p.id), p.title])], projectId == null ? '' : String(projectId), 'up-target');
    if (projectId != null && target.value !== String(projectId)) target.value = '';
    const title = h('input', { type: 'text', id: 'up-title', maxlength: 200, autocomplete: 'off', placeholder: 'Dateiname' });
    const titleField = field('Titel', title, 'up-title');
    const dl = select(DOWNLOADS, 'off', 'up-dl');
    const pw = h('input', { type: 'text', id: 'up-pw', autocomplete: 'off', maxlength: 200, placeholder: 'leer lassen für kein Passwort' });
    const ovr = select(overrideOptions(null), 'inherit', 'up-ovr');
    const single = h('div', {}, field('Download', dl, 'up-dl'), field('Passwort (optional)', pw, 'up-pw'));
    const inProject = h('div', {}, field('Download', ovr, 'up-ovr'));
    const msg = h('p', { class: 'msg', role: 'alert' });
    let edited = false;
    title.addEventListener('input', () => { edited = true; });

    const sync = () => {
      const n = files.files.length;
      titleField.hidden = n > 1;
      if (n === 1 && !edited) title.value = files.files[0].name.replace(/\.[^.]+$/, '').slice(0, 200);
      if (n !== 1 && !edited) title.value = '';
      const toProject = target.value !== '';
      single.hidden = toProject;
      inProject.hidden = !toProject;
      if (toProject) {
        const p = projects.find((x) => String(x.id) === target.value);
        ovr.options[0].textContent = overrideOptions(p && p.download)[0][1];
      }
    };
    files.addEventListener('change', sync);
    target.addEventListener('change', sync);
    sync();

    const btns = buttons('Hochladen', close);
    const form = h('form', {
      onsubmit: submitForm(msg, btns.ok, async () => {
        if (!files.files.length) throw new Error('Bitte mindestens eine Datei wählen.');
        const toProject = target.value !== '';
        enqueueUploads([...files.files], {
          projectId: toProject ? Number(target.value) : null,
          title: files.files.length === 1 ? title.value.trim() : '',
          download: dl.value,
          downloadOverride: ovr.value,
          password: pw.value,
        });
        close(true);
      }),
    },
      h('h2', {}, 'Video hochladen'),
      field('Dateien', files, 'up-files'),
      field('Ziel', target, 'up-target'),
      titleField, single, inProject, msg, btns.node);
    return [form];
  });
}

export function openNewVersionDialog(video) {
  return openDialog((close) => {
    const file = h('input', { type: 'file', id: 'nv-file', accept: 'video/*,.mov,.mxf', autofocus: true });
    const msg = h('p', { class: 'msg', role: 'alert' });
    const btns = buttons('Hochladen', close);
    const next = (video.version?.number || 0) + 1;
    return [h('form', {
      onsubmit: submitForm(msg, btns.ok, async () => {
        if (!file.files.length) throw new Error('Bitte eine Datei wählen.');
        enqueueUploads([file.files[0]], { videoId: video.id });
        close(true);
      }),
    },
      h('h2', {}, 'Neue Version hochladen'),
      h('p', { class: 'dlg__target' }, `${video.title} wird zu v${next}`),
      field('Datei', file, 'nv-file'), msg, btns.node)];
  });
}

/* ---------- Projekt ---------- */

export function openProjectDialog(project) {
  const isNew = !project;
  return openDialog((close) => {
    const title = h('input', { type: 'text', id: 'pj-title', maxlength: 200, autocomplete: 'off', value: project?.title || '', autofocus: true });
    const dl = select(DOWNLOADS, project?.download || 'off', 'pj-dl');
    const msg = h('p', { class: 'msg', role: 'alert' });
    const btns = buttons(isNew ? 'Anlegen' : 'Speichern', close);
    let pwNode;
    let pwBody = () => ({});
    if (isNew) {
      const pw = h('input', { type: 'text', id: 'pj-pw', autocomplete: 'off', maxlength: 200, placeholder: 'leer lassen für kein Passwort' });
      pwNode = field('Passwort (optional)', pw, 'pj-pw');
      pwBody = () => ({ password: pw.value });
    } else {
      const pe = passwordEdit('Neu setzen und Entfernen meldet alle Kunden des Projekts ab, auch auf den Einzel-Links.');
      pwNode = pe.node;
      pwBody = pe.body;
    }
    return [h('form', {
      onsubmit: submitForm(msg, btns.ok, async () => {
        const body = { title: title.value, download: dl.value, ...pwBody() };
        if (isNew) {
          const res = await api('/admin/projects', { method: 'POST', body });
          close(true);
          navigate(`#/projekt/${res.id}`);
        } else {
          await api(`/admin/projects/${project.id}`, { method: 'POST', body });
          close(true);
          await load(true);
        }
      }),
    },
      h('h2', {}, isNew ? 'Neues Projekt' : 'Projekt bearbeiten'),
      field('Titel', title, 'pj-title'), field('Download', dl, 'pj-dl'), pwNode, msg, btns.node)];
  });
}

/* ---------- Video ---------- */

export async function openVideoDialog(videoId) {
  let data;
  try { data = await api(`/admin/videos/${videoId}`); } catch (e) { toast(e.message || String(e)); return; }
  return openDialog((close) => {
    const video = data.video;
    const inProject = video.project_id != null;
    const title = h('input', { type: 'text', id: 'vd-title', maxlength: 200, autocomplete: 'off', value: video.title, autofocus: true });
    const msg = h('p', { class: 'msg', role: 'alert' });
    const btns = buttons('Speichern', close);
    let extra;
    let extraBody;
    if (inProject) {
      const ovr = select(overrideOptions(video.project_download), video.download_override || 'inherit', 'vd-ovr');
      extra = field('Download', ovr, 'vd-ovr');
      extraBody = () => ({ download_override: ovr.value });
    } else {
      const dl = select(DOWNLOADS, video.download, 'vd-dl');
      const pe = passwordEdit('Neu setzen und Entfernen melden alle Kunden ab, die das alte Passwort eingegeben haben.');
      extra = h('div', {}, field('Download', dl, 'vd-dl'), pe.node);
      extraBody = () => ({ download: dl.value, ...pe.body() });
    }

    const list = h('div', { class: 'vers' });
    let versions = data.versions;
    const renderVersions = () => {
      const last = versions.length <= 1;
      list.replaceChildren(...versions.map((v) => versionRow(v, last)));
    };
    const reloadVersions = async () => {
      versions = (await api(`/admin/videos/${videoId}`)).versions;
      renderVersions();
      load(true);
    };
    const act = (fn) => async () => {
      msg.textContent = '';
      try { await fn(); } catch (e) { msg.textContent = e.message || String(e); }
    };

    function versionRow(v, onlyOne) {
      const meta = h('span', { class: 'ver__meta' },
        h('span', {}, fmtDateTime(v.created_at)),
        h('span', {}, VSTATUS[v.video_status] || v.video_status),
        h('span', {}, plural(v.comment_count, 'Kommentar', 'Kommentare')),
        h('span', {}, plural(v.view_count, 'Aufruf', 'Aufrufe')));
      const actions = h('span', { class: 'ver__act' },
        v.fps != null && iconButton({ key: 'edl', icon: 'download', label: 'EDL herunterladen', fn: () => { location.href = `/admin/versions/${v.id}/edl`; } }),
        (() => {
          const b = iconButton({ key: 'trash', label: 'In den Papierkorb', danger: true, fn: act(async () => {
            if (!(await confirmDialog(`v${v.number} von „${video.title}“ in den Papierkorb legen?`))) return;
            await api('/admin/trash', { method: 'POST', body: { items: [{ type: 'version', id: v.id }] } });
            await reloadVersions();
          }) });
          if (onlyOne) { b.disabled = true; b.dataset.tip = 'Die letzte Version bleibt'; b.setAttribute('aria-label', 'Die letzte Version bleibt'); }
          return b;
        })());
      const row = h('div', { class: 'ver', dataset: { version: String(v.id) } }, h('span', { class: 'ver__n' }, `v${v.number}`), meta, actions);
      if (v.fps == null) {
        const fps = h('input', { type: 'text', inputmode: 'decimal', placeholder: 'z. B. 25 oder 23.976', 'aria-label': `Framerate für v${v.number}`, autocomplete: 'off' });
        const saveFps = act(async () => {
          await api(`/admin/versions/${v.id}`, { method: 'POST', body: { fps: fps.value.trim().replace(',', '.') } });
          await reloadVersions();
        });
        const save = h('button', { type: 'button', class: 'btn btn--ghost btn--small', onclick: saveFps }, 'Eintragen');
        // Enter im Feld speichert nur die Framerate, nicht das ganze Formular.
        fps.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveFps(); } });
        row.append(h('div', { class: 'ver__fps' },
          h('div', { class: 'fps-row' }, fps, save),
          h('p', { class: 'hint' }, 'Bunny hat keine Framerate geliefert. Ohne sie gibt es keine EDL. Der Wert ist danach fest.')));
      }
      return row;
    }
    renderVersions();

    return [h('form', {
      onsubmit: submitForm(msg, btns.ok, async () => {
        await api(`/admin/videos/${videoId}`, { method: 'POST', body: { title: title.value, ...extraBody() } });
        close(true);
        await load(true);
      }),
    },
      h('h2', {}, 'Video bearbeiten'),
      field('Titel', title, 'vd-title'), extra,
      h('p', { class: 'hint' }, video.view_count > 0
        ? `${plural(video.view_count, 'Aufruf', 'Aufrufe')} · zuletzt ${fmtDay(video.last_viewed_at)}`
        : 'Noch nicht angesehen'),
      h('h3', { class: 'dlg__sub' }, 'Versionen'), list, msg, btns.node)];
  }, { wide: true });
}

/* ---------- Verschieben ---------- */

/**
 * Warnung zum Verschieben nach to (null = Einzelnes Video). Leer, wenn sich
 * an Passwort und Erreichbarkeit nichts ändert. moving: Videos, die sich
 * tatsächlich bewegen.
 */
function moveWarning(videos, to, projects) {
  const moving = videos.filter((v) => (v.project_id ?? null) !== to);
  let warn;
  if (to === null) {
    warn = moving.length ? 'Die Videos haben danach kein Passwort. Der Download bleibt wie bisher.' : 'Die Videos sind schon Einzelne Videos.';
  } else if (!projects.find((p) => p.id === to)?.has_password) {
    // Ziel ohne Passwort: geschützte Videos (eigenes oder vom Quellprojekt) werden frei.
    const n = moving.filter((v) => v.has_password).length;
    warn = n === 0 ? (moving.length ? '' : 'Die Videos liegen schon in diesem Projekt.')
      : n === 1 ? '1 Video ist danach ohne Passwort erreichbar.'
        : `${n} Videos sind danach ohne Passwort erreichbar.`;
  } else {
    const n = moving.filter((v) => v.project_id == null && v.has_password).length;
    warn = n === 0 ? (moving.length ? '' : 'Die Videos liegen schon in diesem Projekt.')
      : n === 1 ? '1 Video verliert sein eigenes Passwort und nutzt das Passwort des Projekts.'
        : `${n} Videos verlieren ihr eigenes Passwort und nutzen das Passwort des Projekts.`;
  }
  return { moving, warn };
}

async function doMove(videos, to) {
  const res = await api('/admin/videos/move', { method: 'POST', body: { ids: videos.map((v) => v.id), project_id: to } });
  toast(`${plural(res.moved, 'Video', 'Videos')} verschoben`);
  await load(true);
}

/**
 * Verschieben per Drag & Drop. Ohne Warnung sofort, mit Warnung (Passwort
 * fällt weg oder wechselt) über den Dialog mit vorgewähltem Ziel.
 */
export async function dropMove(videos, to) {
  let projects = [];
  try { projects = await allProjects(); } catch (e) { toast(e.message || String(e)); return; }
  const { moving, warn } = moveWarning(videos, to, projects);
  if (!moving.length) return;
  if (warn) { await openMoveDialog(videos, to); return; }
  try { await doMove(videos, to); } catch (e) { toast(e.message || String(e)); }
}

export async function openMoveDialog(videos, preset) {
  let projects = [];
  try { projects = await allProjects(); } catch (e) { toast(e.message || String(e)); return; }
  return openDialog((close) => {
    const inProj = videos.some((v) => v.project_id != null);
    const options = [['', 'Einzelnes Video'], ...projects.map((p) => [String(p.id), p.title])];
    const initial = preset !== undefined ? (preset === null ? '' : String(preset))
      : inProj ? '' : (projects[0] ? String(projects[0].id) : '');
    const target = select(options, initial, 'mv-target');
    const warn = h('p', { class: 'dlg__warn', role: 'status' });
    const msg = h('p', { class: 'msg', role: 'alert' });
    const btns = buttons('Verschieben', close);

    const sync = () => {
      const to = target.value === '' ? null : Number(target.value);
      const r = moveWarning(videos, to, projects);
      btns.ok.disabled = r.moving.length === 0;
      warn.textContent = r.warn;
    };
    target.addEventListener('change', sync);
    sync();

    return [h('form', {
      onsubmit: submitForm(msg, btns.ok, async () => {
        const to = target.value === '' ? null : Number(target.value);
        const res = await api('/admin/videos/move', { method: 'POST', body: { ids: videos.map((v) => v.id), project_id: to } });
        close(true);
        toast(`${plural(res.moved, 'Video', 'Videos')} verschoben`);
        await load(true);
      }),
    },
      h('h2', {}, 'Verschieben'),
      h('p', { class: 'dlg__target' }, videos.length === 1 ? videos[0].title : plural(videos.length, 'Video', 'Videos')),
      field('Ziel', target, 'mv-target'), warn, msg, btns.node)];
  });
}
