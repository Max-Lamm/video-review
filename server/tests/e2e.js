/*
 * Browser-Test der Kunden- und Admin-Ansicht gegen den Fake-Bunny (Aufruf
 * über tests/e2e.sh). Die Testdaten entstehen über die Admin-API, die
 * HLS-Anfragen an das Bunny-CDN fängt page.route() ab und liefert den
 * Testclip aus dem Temp-Verzeichnis.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const [base, fake, hlsDir, hlsHochDir, hlsStufenDir] = process.argv.slice(2);
let failed = 0;
let passed = 0;
const ok = (msg) => { passed++; console.log('ok   ' + msg); };
const fail = (msg) => { failed++; console.log('FAIL ' + msg); };
const check = (msg, cond) => (cond ? ok(msg) : fail(msg));
const eq = (msg, want, got) => (want === got ? ok(msg) : fail(`${msg} (erwartet ${JSON.stringify(want)}, bekommen ${JSON.stringify(got)})`));

// Bunny-GUIDs, die den Hochkant-Clip bekommen.
const hochGuids = new Set();
// Bunny-GUIDs, die den Clip mit zwei Stufen (360p, 180p) bekommen.
const stufenGuids = new Set();

/* ---------- Testdaten über die API ---------- */

async function api(ctx, csrf, method, url, data) {
  const r = await ctx.request.fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
    data: data === undefined ? undefined : JSON.stringify(data),
  });
  let body = null;
  try { body = await r.json(); } catch (e) { /* kein JSON */ }
  return { status: r.status(), body };
}

async function login(ctx) {
  const r = await api(ctx, null, 'POST', '/admin/login', { password: 'test' });
  if (r.status !== 200) throw new Error('Login fehlgeschlagen: ' + r.status);
  return r.body.csrf;
}

async function fakeStatus(guid, fields) {
  await fetch(`${fake}/_fake/status/${guid}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields),
  });
}

/** Legt ein fertiges Video an. Ergebnis: Antwort von POST /admin/videos. */
async function createVideo(ctx, csrf, fields, opts = {}) {
  const r = await api(ctx, csrf, 'POST', '/admin/videos', {
    filename: 'clip.mp4', project_id: null, download: 'off', ...fields,
  });
  if (r.status !== 201) throw new Error('Video anlegen: ' + r.status + ' ' + JSON.stringify(r.body));
  await readyVersion(ctx, csrf, r.body.version_id, r.body.upload.guid, opts);
  return r.body;
}

async function readyVersion(ctx, csrf, versionId, guid, opts = {}) {
  if (opts.hoch) hochGuids.add(guid);
  if (opts.stufen) stufenGuids.add(guid);
  await api(ctx, csrf, 'POST', `/admin/versions/${versionId}/uploaded`);
  await fakeStatus(guid, { status: 4, framerate: opts.fps === undefined ? 25 : opts.fps, length: opts.hoch ? 6 : 10,
    width: opts.hoch ? 360 : 640, height: opts.hoch ? 640 : 360 });
  // Der Status wird beim nächsten Lesen abgeholt.
  await api(ctx, csrf, 'GET', '/admin/library');
}

async function newVersion(ctx, csrf, videoId, opts = {}) {
  const r = await api(ctx, csrf, 'POST', `/admin/videos/${videoId}/versions`, { filename: 'clip-v2.mp4' });
  if (r.status !== 201 && r.status !== 200) throw new Error('Neue Version: ' + r.status + ' ' + JSON.stringify(r.body));
  await readyVersion(ctx, csrf, r.body.version_id, r.body.upload.guid, opts);
  return r.body;
}

async function addComment(ctx, slug, author, t, body, email = 'kunde@example.com') {
  const r = await api(ctx, null, 'POST', `/api/review/${slug}/comments`, { author, t, body, email });
  if (r.status !== 201 && r.status !== 200) throw new Error('Kommentar: ' + r.status);
  return r.body;
}

/* ---------- Browser ---------- */

async function newContext(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts });
  await ctx.route('https://vz-fake.b-cdn.net/**', (route) => {
    const u = new URL(route.request().url());
    // Pfad hinter der GUID, z. B. "playlist.m3u8" oder "360p/seg000.ts".
    const name = u.pathname.replace(/^.*?[0-9a-f-]{36}\//, '');
    const has = (set) => [...set].some((g) => u.pathname.includes(g));
    const dir = has(hochGuids) ? hlsHochDir : has(stufenGuids) ? hlsStufenDir : hlsDir;
    const file = path.join(dir, name);
    if (path.relative(dir, file).startsWith('..')) return route.fulfill({ status: 404, body: '' });
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    const type = name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl'
      : name.endsWith('.ts') ? 'video/mp2t'
      : name.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream';
    return route.fulfill({ status: 200, contentType: type, body: fs.readFileSync(file),
      headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  return ctx;
}

// Bildschirmfotos für die Sichtprüfung: E2E_SHOTS=<Ordner>.
async function shot(page, name) {
  if (!process.env.E2E_SHOTS) return;
  await page.screenshot({ path: path.join(process.env.E2E_SHOTS, name + '.png') });
}

/** Wartet, bis fn() wahr ist (fn darf async sein). */
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function waitForVideo(page) {
  await page.waitForFunction(() => {
    const v = document.getElementById('player');
    return v && v.readyState >= 2 && v.duration > 0;
  }, null, { timeout: 15000 });
}

/** Kommentare sind auf 20 pro Stunde und IP begrenzt. Alle Tests laufen von 127.0.0.1, deshalb zählt der Test den Zähler vor jedem Test zurück. */
function resetRateLimit() {
  if (!process.env.E2E_DB) return;
  execFileSync('sqlite3', [process.env.E2E_DB, '.timeout 3000', 'DELETE FROM rate_limit;']);
}

/* ---------- Tests ---------- */

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('Grundlauf: Video spielt, Kommentar mit Timecode', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-grund' });
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  await waitForVideo(page);
  ok('Video lädt');
  await page.evaluate(() => { const p = document.getElementById('player'); p.muted = true; return p.play(); });
  await page.waitForFunction(() => document.getElementById('player').currentTime > 1.2);
  ok('Video spielt');
  await page.click('#body');
  await page.keyboard.type('Schnitt zu früh');
  check('Video pausiert beim Tippen', await page.evaluate(() => document.getElementById('player').paused));
  check('Zeitchip sichtbar', await page.isVisible('#chip'));
  await page.keyboard.press('Enter');
  await page.waitForSelector('#who', { state: 'visible' });
  await page.fill('#who-name', 'Kunde Eins');
  await page.fill('#who-email', 'kunde.eins@example.com');
  await page.click('#who-save');
  await page.waitForSelector('.comment');
  eq('Kommentar erscheint', 'Schnitt zu früh', (await page.textContent('.comment__body')).trim());
  check('Kommentar hat Timecode', (await page.locator('.comment .seek').count()) === 1);
  await ctx.close();
});

test('Punkt 1: Tippen ohne Klick fokussiert das Textfeld', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-tippen' });
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  await waitForVideo(page);
  await page.evaluate(() => { const p = document.getElementById('player'); p.muted = true; return p.play(); });
  await page.waitForFunction(() => document.getElementById('player').currentTime > 1.2);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.type('ab');
  eq('Feld hat den Fokus', 'body', await page.evaluate(() => document.activeElement.id));
  eq('Erstes Zeichen ist im Feld', 'ab', await page.inputValue('#body'));
  check('Video pausiert', await page.evaluate(() => document.getElementById('player').paused));
  check('Zeitchip zeigt Timecode', /^\d\d:\d\d:\d\d:\d\d$/.test((await page.textContent('#chip .timechip__t')).trim()));

  // Kürzel und Leertaste bleiben beim Browser.
  await page.fill('#body', '');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Meta+a');
  await page.keyboard.press('Space');
  eq('Kürzel und Leertaste schreiben nichts', '', await page.inputValue('#body'));

  // Im Namensfeld des Popups bleibt das Zeichen dort.
  await page.click('#burger');
  await page.click('#menu-edit');
  await page.click('#who-name');
  await page.keyboard.type('Max');
  eq('Namensfeld behält Eingabe', 'Max', await page.inputValue('#who-name'));
  eq('Kommentarfeld bleibt leer', '', await page.inputValue('#body'));
  await ctx.close();
});

test('Punkt 2: Kommentatoren-Kreise je Person gefärbt', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-farben' });
  await addComment(admin, v.slug, 'Anna', 1, 'eins');
  await addComment(admin, v.slug, 'Ben', 2, 'zwei');
  await addComment(admin, v.slug, 'anna ', 3, 'drei');
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  await page.waitForSelector('.comment');
  const bgs = await page.$$eval('.comment__avatar', (els) => els.map((e) => getComputedStyle(e).backgroundColor));
  eq('drei Kreise', 3, bgs.length);
  check('Anna und Ben verschieden', bgs[0] !== bgs[1]);
  eq('Anna gleich, auch mit anderer Schreibweise', bgs[0], bgs[2]);
  await ctx.close();
});

test('Punkt 2: gleicher Hash, trotzdem verschiedene Farben', async ({ browser, admin, csrf }) => {
  // „Max #1“ und „Herbert“ landen im Hash auf derselben Farbe (Live, 2026-11-01).
  const v = await createVideo(admin, csrf, { title: 'e2e-farben-kollision' });
  await addComment(admin, v.slug, 'Max #1', 1, 'eins');
  await addComment(admin, v.slug, 'Herbert', 2, 'zwei');
  await addComment(admin, v.slug, 'Peter', 3, 'drei');
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  await page.waitForSelector('.comment');
  const bgs = await page.$$eval('.comment__avatar', (els) => els.map((e) => getComputedStyle(e).backgroundColor));
  eq('drei verschiedene Farben', 3, new Set(bgs).size);
  await ctx.close();
});

test('Punkte 3 und 4: Version in der Kopfleiste, Datum sichtbar', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-versionen' });
  const today = new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  eq('eine Version: kein Auswahlfeld', 0, await page.locator('#version-select').count());
  eq('eine Version: Label v1', 'v1', (await page.textContent('#review-top .review-top__vlabel')).trim());
  eq('eine Version: Datum', `hochgeladen am ${today}`, (await page.textContent('#version-date')).trim());

  await newVersion(admin, csrf, v.id);
  await page.goto(`${base}/r/${v.slug}`);
  check('Auswahl steht in der Kopfleiste', (await page.locator('#review-top #version-select').count()) === 1);
  check('Datum steht in der Kopfleiste', (await page.locator('#review-top #version-date').count()) === 1);
  await page.selectOption('#version-select', '?v=1');
  await page.waitForURL(/\?v=1$/);
  eq('Version 1 gewählt', '?v=1', await page.inputValue('#version-select'));
  check('Datum auch bei alter Version', (await page.textContent('#version-date')).includes(today));

  await page.setViewportSize({ width: 375, height: 800 });
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  check('Handy: kein seitliches Scrollen', sw <= 375);
  await ctx.close();
});

test('Punkte 5 und 6: Erledigt und EDL nur für den Admin', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-admin' });
  const c1 = await addComment(admin, v.slug, 'Anna', 2, 'offen');
  const c2 = await addComment(admin, v.slug, 'Anna', 4, 'schon erledigt');
  eq('API: Kunde darf nicht abhaken', 401,
    (await api(await browser.newContext(), null, 'POST', `/api/review/${v.slug}/comments/${c2.id}/done`, { done: true })).status);
  eq('API: Admin ohne CSRF', 401, (await api(admin, null, 'POST', `/api/review/${v.slug}/comments/${c2.id}/done`, { done: true })).status);
  eq('API: Admin hakt ab', 200, (await api(admin, csrf, 'POST', `/api/review/${v.slug}/comments/${c2.id}/done`, { done: true })).status);

  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  await page.waitForSelector('.comment');
  eq('Kunde: kein Haken-Knopf', 0, await page.locator('[data-done]').count());
  eq('Kunde: erledigt sichtbar markiert', 1, await page.locator('.comment.is-done .donemark').count());
  eq('Kunde: kein EDL-Knopf', 0, await page.locator('#edl').count());
  await ctx.close();

  const apage = await admin.newPage();
  await apage.goto(`${base}/r/${v.slug}`);
  await apage.waitForSelector('.comment');
  eq('Admin: Haken-Knöpfe', 2, await apage.locator('[data-done]').count());
  await apage.click(`[data-done="${c1.id}"]`);
  await apage.waitForTimeout(500);
  const r = await api(admin, null, 'GET', `/api/review/${v.slug}`);
  check('Admin: Klick hakt ab', r.body.comments.find((c) => c.id === c1.id).done === true);
  eq('Admin: EDL-Knopf', 1, await apage.locator('#edl').count());
  const [dl] = await Promise.all([apage.waitForEvent('download'), apage.click('#edl')]);
  const edl = fs.readFileSync(await dl.path(), 'utf8');
  check('Admin: EDL enthält die Marker', edl.includes('Anna: offen') && edl.includes('Anna: schon erledigt'));
  await apage.close();
});

test('Punkt 7: Player im Homepage-Look mit Tempo', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-player' });
  await addComment(admin, v.slug, 'Anna', 6, 'bei sechs');
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  await waitForVideo(page);
  check('keine nativen Controls', !(await page.evaluate(() => document.getElementById('player').controls)));
  check('eigene Leiste da', await page.isVisible('.pc'));
  await page.evaluate(() => { document.getElementById('player').muted = true; });

  await page.click('.pc__play');
  await page.waitForFunction(() => !document.getElementById('player').paused);
  ok('Play-Knopf startet');
  await page.click('.pc__play');
  check('Play-Knopf pausiert', await page.evaluate(() => document.getElementById('player').paused));

  await page.click('.pc__speedbtn');
  check('Tempo-Menü offen', await page.isVisible('.pc__speedlist'));
  await shot(page, 'p7-tempo-menue');
  eq('acht Tempi', 8, await page.locator('.pc__speeditem').count());
  eq('Tempi', '0,25× 0,5× 0,75× 1× 1,25× 1,5× 1,75× 2×',
    (await page.$$eval('.pc__speeditem', (els) => els.map((e) => e.textContent))).join(' '));
  await page.click('.pc__speeditem[data-speed="2"]');
  eq('Tempo 2', 2, await page.evaluate(() => document.getElementById('player').playbackRate));
  eq('Knopf zeigt 2×', '2×', (await page.textContent('.pc__speedbtn')).trim());
  check('Menü zu', !(await page.isVisible('.pc__speedlist')));
  await page.keyboard.press('Escape');
  await page.click('.pc__speedbtn');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  eq('Tastatur: Pfeil hoch, Enter', 1.75, await page.evaluate(() => document.getElementById('player').playbackRate));

  // Tempo überlebt eine neue Quelle (Token-Erneuerung).
  await page.evaluate(() => { const p = document.getElementById('player'); p.load(); });
  eq('Tempo nach neuer Quelle', 1.75, await page.evaluate(() => document.getElementById('player').playbackRate));

  // Leertaste ohne Fokus in einem Feld.
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !document.getElementById('player').paused);
  ok('Leertaste spielt');
  await page.keyboard.press('Space');
  check('Leertaste pausiert', await page.evaluate(() => document.getElementById('player').paused));

  // Marker und Karte springen weiter.
  await page.waitForSelector('.marker');
  ok('Marker sichtbar');
  await page.click('.comment[data-t]');
  await page.waitForFunction(() => Math.abs(document.getElementById('player').currentTime - 6) < 0.5);
  ok('Karte springt zur Stelle');
  check('Sprung startet nicht', await page.evaluate(() => document.getElementById('player').paused));

  // Tippen startet weiter einen Kommentar, auch mit Fokus auf einem Knopf der Leiste.
  await page.focus('.pc__play');
  await page.keyboard.type('x');
  eq('Tippen nach Klick in die Leiste', 'x', await page.inputValue('#body'));

  // Spulen in der Leiste, dann tippen: der Regler hat den Fokus, der Kommentar startet trotzdem.
  await page.fill('#body', '');
  await page.evaluate(() => { const p = document.getElementById('player'); p.pause(); p.playbackRate = 1; });
  const seekBox = await page.locator('.pc__seek').boundingBox();
  await page.mouse.click(seekBox.x + seekBox.width * 0.6, seekBox.y + seekBox.height / 2);
  eq('Spulen: Regler hat den Fokus', 'INPUT', await page.evaluate(() => document.activeElement.tagName));
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !document.getElementById('player').paused);
  ok('Spulen: Leertaste spielt trotz Fokus auf dem Regler');
  await page.keyboard.type('x');
  eq('Spulen: Tippen schreibt in das Feld', 'x', await page.inputValue('#body'));
  check('Spulen: Video pausiert', await page.evaluate(() => document.getElementById('player').paused));
  const chip = (await page.textContent('#chip .timechip__t')).trim();
  const chipSek = await page.evaluate((c) => window.ReviewTime.parse(c, 25, 10), chip);
  check(`Spulen: Zeitchip nahe 01:00:06:00 (${chip})`, chipSek !== null && Math.abs(chipSek - 6) <= 2);

  // Start-Timecode der Version (aus Resolve), ohne Angabe 01:00:00:00.
  eq('Boot trägt den Start', '01:00:00:00', await page.evaluate(() => JSON.parse(document.getElementById('boot').textContent).startTc));
  const tcStart = await page.evaluate(() => [
    window.ReviewTime.format(10, 25, '00:59:50:00'),
    window.ReviewTime.parse('01:00:00:00', 25, 20, '00:59:50:00'),
    window.ReviewTime.parse('00:59:49:24', 25, 20, '00:59:50:00'),
    window.ReviewTime.format(1, 23.976, '10:00:00:23'),
    window.ReviewTime.format(0, 25, 'Unsinn'),
  ]);
  eq('Start 00:59:50:00: 10 s', '01:00:00:00', tcStart[0]);
  eq('Start 00:59:50:00: Eingabe zurück', 10, tcStart[1]);
  eq('Start 00:59:50:00: vor dem Start', null, tcStart[2]);
  eq('Start 10:00:00:23 bei 23,976', '10:00:01:23', tcStart[3]);
  eq('Ungültiger Start zählt als 01:00:00:00', '01:00:00:00', tcStart[4]);

  // Außerhalb des Vollbilds bleibt die Leiste immer sichtbar.
  await page.fill('#body', '');
  await page.evaluate(() => { document.activeElement.blur(); const p = document.getElementById('player'); p.playbackRate = 1; p.currentTime = 0; return p.play(); });
  await page.mouse.move(5, 5);
  await page.waitForTimeout(3300);
  check('Leiste bleibt sichtbar, auch bei Wiedergabe', await page.evaluate(() =>
    !document.querySelector('.review-main').classList.contains('pc-idle') && getComputedStyle(document.querySelector('.pc')).opacity === '1'));

  check('Kontextmenü am Video gesperrt', await page.evaluate(() => {
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    return !document.getElementById('player').dispatchEvent(e);
  }));

  await page.setViewportSize({ width: 375, height: 800 });
  await page.evaluate(() => document.getElementById('player').pause());
  await shot(page, 'p7-handy');
  check('Handy: Leiste passt', await page.evaluate(() => {
    const r = document.querySelector('.pc__row'); return r.scrollWidth <= r.clientWidth + 1;
  }));
  await ctx.close();
});

async function createProject(ctx, csrf, fields) {
  const r = await api(ctx, csrf, 'POST', '/admin/projects', { download: 'off', ...fields });
  if (r.status !== 201) throw new Error('Projekt anlegen: ' + r.status);
  return r.body;
}

test('Punkt 8: Download pro Video im Projekt', async ({ admin, csrf }) => {
  const p = await createProject(admin, csrf, { title: 'e2e-dl-proj', download: 'both' });
  const v = await createVideo(admin, csrf, { title: 'e2e-dl-video', project_id: p.id });
  const page = await admin.newPage();
  await page.goto(`${base}/admin#/projekt/${p.id}`);
  const row = page.locator('.row[data-key^="v:"]', { hasText: 'e2e-dl-video' });
  await row.locator('[aria-label="Bearbeiten"]').click();
  await page.waitForSelector('#vd-ovr');
  eq('erste Option nennt den Projektwert', 'Wie Projekt (Beides (Kunde wählt))', await page.$eval('#vd-ovr option', (o) => o.textContent));
  eq('Standard ist wie Projekt', 'inherit', await page.inputValue('#vd-ovr'));
  await page.selectOption('#vd-ovr', 'original');
  await page.click('dialog button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('dlg').open);
  const r = await api(admin, null, 'GET', `/admin/projects/${p.id}`);
  eq('gespeichert', 'original', r.body.videos[0].download_override);
  eq('wirkt', 'original', r.body.videos[0].effective_download);

  await page.goto(`${base}/admin#/projekt/${p.id}`);
  await page.locator('.row[data-key^="v:"]', { hasText: 'e2e-dl-video' }).locator('[aria-label="Bearbeiten"]').click();
  await page.waitForSelector('#vd-ovr');
  eq('Dialog zeigt die eigene Wahl', 'original', await page.inputValue('#vd-ovr'));
  await page.close();
});

test('Punkt 9: Aktionen-Menü wie in Transfer', async ({ admin, csrf }) => {
  const p = await createProject(admin, csrf, { title: 'e2e-menue-proj' });
  await createVideo(admin, csrf, { title: 'e2e-menue-video', project_id: p.id });
  const page = await admin.newPage();
  await page.goto(`${base}/admin#/projekt/${p.id}`);
  const row = page.locator('.row[data-key^="v:"]', { hasText: 'e2e-menue-video' });
  await row.waitFor();

  // Liste: Rechtsklick öffnet das Menü.
  await row.click({ button: 'right' });
  check('Rechtsklick öffnet Menü', await page.isVisible('.ctx'));
  eq('Kopf nennt das Video', 'e2e-menue-video', (await page.textContent('.ctx__head')).trim());
  const labels = await page.$$eval('.ctx__item', (els) => els.map((e) => e.textContent.trim()));
  check('Menü hat Bearbeiten, Verschieben, Papierkorb',
    ['Bearbeiten', 'Verschieben', 'In den Papierkorb'].every((l) => labels.includes(l)));
  eq('erster Eintrag hat Fokus', labels[0], await page.evaluate(() => document.activeElement.textContent.trim()));
  await page.keyboard.press('ArrowDown');
  eq('Pfeil runter', labels[1], await page.evaluate(() => document.activeElement.textContent.trim()));
  await page.keyboard.press('Escape');
  check('Escape schließt', !(await page.isVisible('.ctx')));

  // Kacheln: der Knopf „Aktionen“ öffnet dasselbe Menü als Dropdown.
  await page.click('#layout button[data-layout="grid"]');
  await row.hover();
  await row.locator('.ibtn--more').click();
  check('Knopf öffnet Menü', await page.isVisible('.ctx'));
  await shot(page, 'p9-menue');
  const mb = await row.locator('.ibtn--more').boundingBox();
  const cb = await page.locator('.ctx').boundingBox();
  // Unter dem Knopf, außer das Fenster ist dort zu Ende. Dann rückt es nach oben.
  const vh = page.viewportSize().height;
  check(`Menü am Knopf (Knopf ${JSON.stringify(mb)}, Menü ${JSON.stringify(cb)})`,
    // Rechte Kante am Knopf, links höchstens bis zum Fensterrand (8 px).
    (Math.abs(cb.x + cb.width - (mb.x + mb.width)) < 10 || Math.abs(cb.x - 8) < 1)
      && (cb.y >= mb.y + mb.height - 1 || cb.y + cb.height >= vh - 9)
      && cb.y + cb.height <= vh);
  await page.click('.ctx__item[data-action="edit"]');
  await page.waitForSelector('#vd-title');
  check('Bearbeiten öffnet den Dialog', !(await page.isVisible('.ctx')));
  eq('Dialog für das Video', 'e2e-menue-video', await page.inputValue('#vd-title'));
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);
  check('Klick daneben schließt', !(await page.isVisible('.ctx')));
  await page.click('#layout button[data-layout="list"]');
  await page.close();
});

test('Punkt 10: Ansicht aller Links', async ({ browser, admin, csrf }) => {
  const p = await createProject(admin, csrf, { title: 'e2e-links-proj', password: 'geheim-123' });
  await createVideo(admin, csrf, { title: 'e2e-links-im-projekt', project_id: p.id });
  const single = await createVideo(admin, csrf, { title: 'e2e-links-einzeln', download: 'mp4' });
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.addCookies((await admin.cookies()));
  const page = await ctx.newPage();
  await page.goto(`${base}/admin#/links`);
  await page.waitForSelector('.lrow');
  check('Nav: Links aktiv', await page.locator('[data-nav="links"].is-active').count() === 1);
  await shot(page, 'p10-links');
  const proj = page.locator('.lrow', { hasText: 'e2e-links-proj' }).first();
  check('Projekt-Link mit Schloss', await proj.locator('.lrow__lock').count() === 1);
  check('Projekt-Link zeigt URL', (await proj.textContent()).includes(`/p/${p.slug}`));
  const inProj = page.locator('.lrow', { hasText: 'e2e-links-im-projekt' });
  check('Video im Projekt nennt das Projekt', (await inProj.textContent()).includes('im Projekt e2e-links-proj'));
  const one = page.locator('.lrow', { hasText: 'e2e-links-einzeln' });
  check('Einzelvideo zeigt Download', (await one.textContent()).includes('Download MP4'));
  check('Einzelvideo zeigt Aufrufe', (await one.textContent()).includes('0 Aufrufe'));
  check('keine Auswahlleiste', !(await page.isVisible('#selbar')));
  await one.locator('[aria-label="Link kopieren"]').click();
  eq('Kopieren schreibt den Link', `${base}/r/${single.slug}`, await page.evaluate(() => navigator.clipboard.readText()));
  await inProj.locator('.lrow__target').click();
  await page.waitForURL(new RegExp(`#/projekt/${p.id}$`));
  ok('Projektname führt ins Projekt');
  await page.waitForSelector('.row[data-key^="v:"]');
  check('Auswahlleiste im Projekt wieder da', await page.isVisible('#selbar'));
  await ctx.close();
});

test('Projektseite: Kopf und Ansicht', async ({ browser, admin, csrf }) => {
  const p = await createProject(admin, csrf, { title: 'e2e-ansicht-proj' });
  await createVideo(admin, csrf, { title: 'e2e-ansicht-a', project_id: p.id });
  await createVideo(admin, csrf, { title: 'e2e-ansicht-b', project_id: p.id });
  const ctx = await newContext(browser);
  const cpage = await ctx.newPage();
  await cpage.goto(`${base}/p/${p.slug}`);
  const meta = await cpage.locator('.project__head .muted').boundingBox();
  const grid = await cpage.locator('#tiles').boundingBox();
  check('Unterzeile steht über den Kacheln', meta.y + meta.height <= grid.y);
  check('Umschalter sichtbar', await cpage.locator('#layout').isVisible());
  check('Standard: Kacheln', !(await cpage.locator('#tiles').evaluate((el) => el.classList.contains('is-list'))));
  check('Kachel-Knopf aktiv', await cpage.locator('#layout [data-layout="grid"]').evaluate((el) => el.classList.contains('is-on')));
  await cpage.click('#layout [data-layout="list"]');
  check('Liste aktiv', await cpage.locator('#tiles').evaluate((el) => el.classList.contains('is-list')));
  eq('Liste: nur Listen-Knopf aktiv', 'list', await cpage.locator('#layout .is-on').evaluate((el) => el.dataset.layout));
  eq('Liste: ein Knopf aktiv', 1, await cpage.locator('#layout .is-on').count());
  const t = await cpage.locator('#tiles li').first().locator('.tile__thumb').boundingBox();
  check('Liste: Vorschaubild klein', t.width <= 140);
  await cpage.reload();
  check('Liste nach Neuladen', await cpage.locator('#tiles').evaluate((el) => el.classList.contains('is-list')));
  await cpage.click('#layout [data-layout="grid"]');
  check('zurück auf Kacheln', !(await cpage.locator('#tiles').evaluate((el) => el.classList.contains('is-list'))));
  await ctx.close();
});

test('Punkt 11: Aufrufe auf der Kachel', async ({ browser, admin, csrf }) => {
  const p = await createProject(admin, csrf, { title: 'e2e-count-proj' });
  const seen = await createVideo(admin, csrf, { title: 'e2e-count-gesehen', project_id: p.id });
  await createVideo(admin, csrf, { title: 'e2e-count-neu', project_id: p.id });
  const ctx = await newContext(browser);
  const cpage = await ctx.newPage();
  await cpage.goto(`${base}/r/${seen.slug}`);
  await cpage.reload();
  await cpage.goto(`${base}/p/${p.slug}`);
  eq('Kunden-Projektseite ohne Zähler', 0, await cpage.locator('.c-thumb__views').count());
  await ctx.close();

  const page = await admin.newPage();
  await page.goto(`${base}/admin#/projekt/${p.id}`);
  await page.waitForSelector('.row[data-key^="v:"]');
  await page.click('#layout button[data-layout="grid"]');
  const tile = page.locator('.row', { hasText: 'e2e-count-gesehen' });
  eq('Kachel zeigt 2 Aufrufe', '2', (await tile.locator('.c-thumb__views').textContent()).trim());
  check('Badge sichtbar', await tile.locator('.c-thumb__views').isVisible());
  eq('ohne Aufrufe kein Badge', 0, await page.locator('.row', { hasText: 'e2e-count-neu' }).locator('.c-thumb__views').count());
  await shot(page, 'p11-kacheln');
  await page.click('#layout button[data-layout="list"]');
  await page.close();
});

test('Punkt 13: Videos per Drag & Drop verschieben', async ({ admin, csrf }) => {
  const proj = await createProject(admin, csrf, { title: 'e2e-dnd-proj' });
  const a = await createVideo(admin, csrf, { title: 'e2e-dnd-frei' });
  const b = await createVideo(admin, csrf, { title: 'e2e-dnd-passwort', password: 'geheim-123' });
  const inProject = async () => (await api(admin, null, 'GET', `/admin/projects/${proj.id}`)).body.videos.map((v) => v.title).sort();
  const page = await admin.newPage();
  // Die Startseite ist nach den anderen Tests lang. Quelle und Ziel müssen
  // gleichzeitig sichtbar sein, sonst scrollt Playwright mitten im Ziehen.
  await page.setViewportSize({ width: 1280, height: 4000 });
  await page.goto(`${base}/admin#/`);
  const projRow = page.locator('.row--proj', { hasText: 'e2e-dnd-proj' });
  await projRow.waitFor();

  // Zuerst: Datei-Drop für den Upload geht weiter.
  const before = (await api(admin, null, 'GET', '/admin/library')).body.videos.length;
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(2048)], 'e2e-dropdatei.mp4', { type: 'video/mp4' }));
    document.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
    document.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    window.__dropOverlay = !document.getElementById('drop').hidden;
    document.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  check('Datei-Drop zeigt die Fläche', await page.evaluate(() => window.__dropOverlay));
  check('Datei-Drop legt ein Video an', await until(async () => (await api(admin, null, 'GET', '/admin/library')).body.videos.length > before));

  // Internes Ziehen zeigt die Upload-Fläche nicht.
  await page.goto(`${base}/admin#/`);
  await projRow.waitFor();
  const rowA = page.locator('.row--vid', { hasText: 'e2e-dnd-frei' });
  const dt = await page.evaluateHandle(() => new DataTransfer());
  await rowA.dispatchEvent('dragstart', { dataTransfer: dt });
  await projRow.dispatchEvent('dragover', { dataTransfer: dt });
  check('internes Ziehen: keine Upload-Fläche', await page.evaluate(() => document.getElementById('drop').hidden));
  check('internes Ziehen: Projekt als Ziel markiert', await projRow.evaluate((e) => e.classList.contains('is-drop')));
  await rowA.dispatchEvent('dragend', { dataTransfer: dt });
  check('Ziehen beendet: Markierung weg', !(await projRow.evaluate((e) => e.classList.contains('is-drop'))));

  // Ohne Passwort: sofort verschoben.
  await rowA.dragTo(projRow);
  await until(async () => (await inProject()).length === 1);
  eq('frei: direkt im Projekt', 'e2e-dnd-frei', (await inProject()).join());
  check('kein Dialog', !(await page.evaluate(() => document.getElementById('dlg').open)));

  // Mit Passwort: Dialog mit Warnung und vorgewähltem Ziel.
  await page.locator('.row--vid', { hasText: 'e2e-dnd-passwort' }).dragTo(projRow);
  await page.waitForSelector('#mv-target');
  eq('Dialog: Ziel vorgewählt', String(proj.id), await page.inputValue('#mv-target'));
  check('Dialog: Warnung', (await page.textContent('.dlg__warn')).includes('ohne Passwort erreichbar'));
  await page.click('dialog button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('dlg').open);
  eq('passwort: nach Bestätigung im Projekt', 'e2e-dnd-frei,e2e-dnd-passwort', (await inProject()).join());

  // Im Projekt: auf „Reviews“ ziehen macht ein Einzelnes Video (immer mit Dialog).
  await page.goto(`${base}/admin#/projekt/${proj.id}`);
  const rowB = page.locator('.row--vid', { hasText: 'e2e-dnd-frei' });
  await rowB.waitFor();
  await rowB.dragTo(page.locator('.crumb[data-drop]'));
  await page.waitForSelector('#mv-target');
  eq('zurück: Ziel Einzelnes Video', '', await page.inputValue('#mv-target'));
  await page.click('dialog button[type="submit"]');
  await page.waitForFunction(() => !document.getElementById('dlg').open);
  eq('zurück: nur noch eins im Projekt', 'e2e-dnd-passwort', (await inProject()).join());
  check('Einzelvideo wieder in der Bibliothek', (await api(admin, null, 'GET', '/admin/library')).body.videos.some((v) => v.id === a.id));

  // Mehrfachauswahl: alle gewählten Videos wandern mit.
  const proj2 = await createProject(admin, csrf, { title: 'e2e-dnd-ziel2' });
  await createVideo(admin, csrf, { title: 'e2e-dnd-multi-1' });
  await createVideo(admin, csrf, { title: 'e2e-dnd-multi-2' });
  await page.goto(`${base}/admin#/`);
  const m1 = page.locator('.row--vid', { hasText: 'e2e-dnd-multi-1' });
  const m2 = page.locator('.row--vid', { hasText: 'e2e-dnd-multi-2' });
  await m1.waitFor();
  await m1.locator('.c-check input').check();
  await m2.locator('.c-check input').check();
  await m1.dragTo(page.locator('.row--proj', { hasText: 'e2e-dnd-ziel2' }));
  check('Mehrfachauswahl: beide verschoben', await until(async () => (await api(admin, null, 'GET', `/admin/projects/${proj2.id}`)).body.videos.length === 2));
  await page.close();
});

test('Punkt 12: Layout mit fester Höhe, Spalte und Burger-Menü', async ({ browser, admin, csrf }) => {
  const quer = await createVideo(admin, csrf, { title: 'e2e-layout-quer' });
  const hoch = await createVideo(admin, csrf, { title: 'e2e-layout-hoch' }, { hoch: true });
  const ctx = await newContext(browser, { viewport: { width: 1190, height: 770 } });
  const page = await ctx.newPage();
  // Anteil der Bildfläche (das Bild, nicht der Kasten) an der Fensterfläche.
  const bild = () => page.evaluate(() => {
    const v = document.getElementById('player');
    const b = v.getBoundingClientRect();
    const ar = v.videoWidth / v.videoHeight;
    const w = Math.min(b.width, b.height * ar);
    return (w * (w / ar)) / (innerWidth * innerHeight);
  });
  const ohneScroll = () => page.evaluate(() =>
    document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth);

  await page.goto(`${base}/r/${quer.slug}`);
  await waitForVideo(page);
  check('16:9: Seite scrollt nicht', await ohneScroll());
  check('16:9: Bildfläche mindestens 46 %', (await bild()) >= 0.46);
  check('Spalte ist 320 px breit', Math.abs((await page.locator('#side').boundingBox()).width - 320) < 1);
  const comp = await page.locator('.composer').boundingBox();
  check('Textfeld im Fenster', comp.y + comp.height <= 770);
  eq('Kommentarliste scrollt selbst', 'auto', await page.evaluate(() => getComputedStyle(document.getElementById('comments')).overflowY));
  eq('kein Footer auf der Review-Seite', 0, await page.locator('footer.site-footer').count());
  eq('keine alte Kopfzeile', 0, await page.locator('header.topbar').count());
  await shot(page, 'p12-quer-desktop');

  await page.click('#side-toggle');
  check('Spalte zu: nicht sichtbar', !(await page.isVisible('#side')));
  check('Spalte zu: Bildfläche mindestens 79 %', (await bild()) >= 0.79);
  await shot(page, 'p12-quer-spalte-zu');
  await page.reload();
  await waitForVideo(page);
  check('Spalte bleibt nach dem Neuladen zu', !(await page.isVisible('#side')));
  await page.click('#side-toggle');
  check('Spalte wieder offen', await page.isVisible('#side'));

  await page.goto(`${base}/r/${hoch.slug}`);
  await waitForVideo(page);
  check('9:16: Seite scrollt nicht', await ohneScroll());
  check('9:16: Bildfläche mindestens 25 %', (await bild()) >= 0.25);
  await shot(page, 'p12-hoch-desktop');

  await page.click('#burger');
  check('Menü offen', await page.isVisible('#menu'));
  eq('Menü: Links wie im Footer',
    'https://maxlamm.de|https://maxlamm.de/impressum/|https://maxlamm.de/datenschutz/|https://maxlamm.de/agb/',
    (await page.$$eval('#menu a', (els) => els.map((e) => e.getAttribute('href')))).join('|'));
  await page.keyboard.press('Escape');
  check('Esc schließt das Menü', !(await page.isVisible('#menu')));
  await page.click('#burger');
  await page.click('#stage');
  check('Klick daneben schließt das Menü', !(await page.isVisible('#menu')));

  // Andere Seiten behalten Kopfzeile und Footer.
  await page.goto(`${base}/r/zzzzzzzzzzzzzzzz`);
  eq('Fehlerseite: Footer bleibt', 1, await page.locator('footer.site-footer').count());
  eq('Fehlerseite: Kopfzeile bleibt', 1, await page.locator('header.topbar').count());
  await page.goto(`${base}/admin`);
  eq('Admin-Login: Kopfzeile bleibt', 1, await page.locator('header.topbar').count());
  await ctx.close();
});

test('Punkt 14: Bedienleiste unter dem Video und Timecode-Eingabe', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-leiste' });
  await addComment(admin, v.slug, 'Anna', 6, 'bei sechs');
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  await waitForVideo(page);
  await page.waitForSelector('.marker');
  await page.evaluate(() => { document.getElementById('player').muted = true; });
  const cur = () => page.evaluate(() => document.getElementById('player').currentTime);
  const paused = () => page.evaluate(() => document.getElementById('player').paused);
  const bad = () => page.evaluate(() => document.getElementById('tc').classList.contains('bad'));
  const jump = async (txt) => { await page.click('#tc'); await page.fill('#tc', txt); await page.press('#tc', 'Enter'); };

  // Aufbau: Leiste unter dem Video, Reihenfolge Regler, Marker, Bedienzeile.
  const stage = await page.locator('#stage').boundingBox();
  const bar = await page.locator('#bar').boundingBox();
  check('Leiste liegt unter dem Video', bar.y >= stage.y + stage.height - 1);
  check('Reihenfolge: Regler, Marker, Bedienzeile', await page.evaluate(() => {
    const q = (sel) => document.querySelector('#bar ' + sel);
    const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    return before(q('.pc__seek'), q('#markers')) && before(q('#markers'), q('.pc__row'));
  }));

  // Marker stehen bündig zur Position auf dem Regler.
  const seek = await page.locator('.pc__seek').boundingBox();
  const mk = await page.locator('.marker').first().boundingBox();
  const want = seek.x + seek.width * 6 / 10;
  check(`Marker bündig zur Position (${Math.abs(mk.x + mk.width / 2 - want).toFixed(1)} px daneben)`, Math.abs(mk.x + mk.width / 2 - want) <= 2);

  // Timecode: Anzeige und Eingabe.
  eq('Timecode zeigt den Start', '01:00:00:00', await page.inputValue('#tc'));
  await jump('01:00:03:00');
  await page.waitForFunction(() => Math.abs(document.getElementById('player').currentTime - 3) < 0.05);
  ok('voller Timecode springt');
  check('Sprung startet nicht', await paused());
  check('Anzeige folgt dem Sprung', await until(async () => (await page.inputValue('#tc')) === '01:00:03:00'));
  await jump('0:05');
  await page.waitForFunction(() => Math.abs(document.getElementById('player').currentTime - 5) < 0.05);
  ok('M:SS springt');
  await jump('7');
  await page.waitForFunction(() => Math.abs(document.getElementById('player').currentTime - 7) < 0.05);
  ok('Sekunden springen');
  await jump('abc');
  check('Unsinn: roter Rahmen', await bad());
  check('Unsinn: kein Sprung', Math.abs((await cur()) - 7) < 0.05);
  await page.press('#tc', 'Escape');
  check('Esc: Rahmen weg', !(await bad()));
  check('Esc: alter Wert zurück', await until(async () => (await page.inputValue('#tc')) === '01:00:07:00'));
  await jump('99:00');
  check('hinter dem Ende: roter Rahmen', await bad());
  check('hinter dem Ende: kein Sprung', Math.abs((await cur()) - 7) < 0.05);
  await page.press('#tc', 'Escape');

  // Tippen im Feld startet keinen Kommentar, Enter dort sendet nichts.
  await page.click('#tc');
  await page.keyboard.type('xyz');
  eq('Tippen im Timecode-Feld: Fokus bleibt', 'tc', await page.evaluate(() => document.activeElement.id));
  eq('Tippen im Timecode-Feld: Kommentarfeld leer', '', await page.inputValue('#body'));
  await page.keyboard.press('Enter');
  eq('Enter im Timecode-Feld: kein neuer Kommentar', 1, await page.locator('.comment').count());
  await page.keyboard.press('Escape');

  // Großer Play-Knopf nur vor dem ersten Start.
  check('Play-Knopf im Bild vor dem Start', await page.isVisible('#bigplay'));
  await page.click('.pc__play');
  await page.waitForFunction(() => !document.getElementById('player').paused);
  await page.click('.pc__play');
  check('Play-Knopf nach dem Pausieren weg', !(await page.isVisible('#bigplay')));

  // Vollbild: nur dort liegt die Leiste über dem Bild und blendet aus.
  await page.click('.pc__fs');
  await page.waitForFunction(() => document.fullscreenElement === document.querySelector('.review-main'), null, { timeout: 5000 });
  ok('Vollbild zeigt die linke Spalte');
  await page.waitForFunction(() => document.querySelector('.review-main').classList.contains('is-fullscreen'));
  ok('Vollbild: Klasse gesetzt');
  await page.evaluate(() => document.getElementById('player').play());
  await page.mouse.move(100, 100);
  await page.mouse.move(120, 120);
  await page.waitForFunction(() => document.querySelector('.review-main').classList.contains('pc-idle'), null, { timeout: 6000 });
  ok('Vollbild: Leiste blendet aus');
  await page.mouse.move(300, 300);
  await page.waitForFunction(() => !document.querySelector('.review-main').classList.contains('pc-idle'));
  ok('Vollbild: Bewegung blendet ein');
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.waitForFunction(() => !document.querySelector('.review-main').classList.contains('is-fullscreen'));
  ok('nach dem Vollbild: Klasse weg');
  await ctx.close();

  // Ohne Framerate: M:SS, die Eingabe lehnt Frames ab.
  const ohne = await createVideo(admin, csrf, { title: 'e2e-leiste-ohne-fps' }, { fps: 0 });
  const ctx2 = await newContext(browser);
  const p2 = await ctx2.newPage();
  await p2.goto(`${base}/r/${ohne.slug}`);
  await waitForVideo(p2);
  eq('ohne Framerate: Anzeige M:SS', '0:00', await p2.inputValue('#tc'));
  await p2.click('#tc');
  await p2.fill('#tc', '01:00:03:00');
  await p2.press('#tc', 'Enter');
  check('ohne Framerate: Frames abgelehnt', await p2.evaluate(() => document.getElementById('tc').classList.contains('bad')));
  await p2.fill('#tc', '0:04');
  await p2.press('#tc', 'Enter');
  await p2.waitForFunction(() => Math.abs(document.getElementById('player').currentTime - 4) < 0.05);
  ok('ohne Framerate: M:SS springt');
  await ctx2.close();
});

test('Punkt 15: Zeit-Chip, framegenaue Stelle und Spalte beim Tippen', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-chip' });
  await addComment(admin, v.slug, 'Anna', 6, 'bei sechs');
  const ctx = await newContext(browser);
  await ctx.addInitScript(() => { localStorage.setItem('mgr_name', 'Kunde Chip'); localStorage.setItem('mgr_email', 'chip@example.com'); });
  const page = await ctx.newPage();
  const posts = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/comments(\?|$)/.test(r.url())) posts.push(JSON.parse(r.postData())); });
  await page.goto(`${base}/r/${v.slug}`);
  await waitForVideo(page);
  await page.waitForSelector('.comment');
  await page.evaluate(() => { document.getElementById('player').muted = true; });
  const jump = async (txt) => { await page.click('#tc'); await page.fill('#tc', txt); await page.press('#tc', 'Enter'); };
  const chip = async () => (await page.textContent('#chip .timechip__t')).trim();
  const frozen = () => page.evaluate(() => document.getElementById('chip').classList.contains('is-frozen'));

  // Der Chip ist von Anfang an da und läuft mit der Position mit.
  check('Chip ist sichtbar', await page.isVisible('#chip'));
  eq('Chip zeigt den Start', '01:00:00:00', await chip());
  await jump('0:03');
  check('Chip folgt dem Sprung', await until(async () => (await chip()) === '01:00:03:00'));
  check('Chip ist noch nicht eingefroren', !(await frozen()));

  // Der erste Tastendruck friert ihn ein, auch wenn die Position danach springt.
  await page.click('#body');
  await page.keyboard.type('a');
  check('Chip friert beim Tippen ein', await frozen());
  await jump('0:07');
  await page.waitForFunction(() => Math.abs(document.getElementById('player').currentTime - 7) < 0.05);
  eq('eingefrorener Chip bleibt stehen', '01:00:03:00', await chip());

  // Das × macht einen allgemeinen Kommentar daraus.
  await page.click('#chip-x');
  eq('allgemeiner Kommentar: Chip zeigt Allgemein', 'Allgemein', await chip());
  await page.click('#body');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.comment').length === 2);
  eq('allgemeiner Kommentar: t ist null', null, posts[0].t);

  // Framegenau: 01:00:03:07 sind 3,28 s, 82 Frames bei 25 fps.
  await jump('01:00:03:07');
  await page.waitForFunction(() => Math.abs(document.getElementById('player').currentTime - 3.28) < 0.05);
  await page.click('#body');
  await page.keyboard.type('genau');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.comment').length === 3);
  const t = posts[1].t;
  check(`gesendetes t ist ein voller Frame (${t} s, ${t * 25} Frames)`, Math.abs(t * 25 - Math.round(t * 25)) < 1e-6 && Math.round(t * 25) === 82);
  const api2 = await api(admin, null, 'GET', `/api/review/${v.slug}`);
  check('gespeichertes t ist ein voller Frame', api2.body.comments.some((c) => c.t !== null && Math.abs(c.t * 25 - 82) < 1e-6));

  // Karten, Marker und Sprechblase zeigen den Timecode.
  const seeks = await page.$$eval('.comment .seek', (els) => els.map((e) => e.textContent.trim()));
  check(`Karten zeigen Timecode (${seeks.join(', ')})`, seeks.length === 2 && seeks.every((x) => /^01:00:\d\d:\d\d$/.test(x)));
  await page.hover('.marker >> nth=0');
  check('Sprechblase zeigt Timecode', /01:00:\d\d:\d\d/.test(await page.textContent('#bubble')));
  await page.mouse.move(5, 5);

  // Spalte zu: Lostippen öffnet sie, das erste Zeichen landet im Feld.
  await page.click('#side-toggle');
  check('Spalte ist zu', !(await page.isVisible('#side')));
  await page.click('.pc__play');
  await page.waitForFunction(() => !document.getElementById('player').paused);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.type('x');
  check('Lostippen öffnet die Spalte', await page.isVisible('#side'));
  eq('erstes Zeichen steht im Textfeld', 'x', await page.inputValue('#body'));
  check('Video pausiert', await page.evaluate(() => document.getElementById('player').paused));
  check('Stelle ist eingefroren', await frozen());
  await page.fill('#body', '');

  // Ein Marker springt, öffnet die zugeklappte Spalte aber nicht.
  await page.click('#side-toggle');
  check('Spalte wieder zu', !(await page.isVisible('#side')));
  await page.click('.marker >> nth=0');
  check('Marker öffnet die Spalte nicht', !(await page.isVisible('#side')));
  await ctx.close();
});

test('Punkt 16: E-Mail im Popup, nur für den Admin sichtbar', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-mail' });
  await addComment(admin, v.slug, 'Anna', 2, 'mit Mail', 'anna@example.com');

  // API: Der Kunde sieht die E-Mail nie, der Admin schon.
  const kunde = await browser.newContext();
  const rk = await api(kunde, null, 'GET', `/api/review/${v.slug}`);
  check('API: Kunde sieht keine E-Mail', !JSON.stringify(rk.body).includes('anna@example.com') && !('email' in rk.body.comments[0]));
  await kunde.close();
  const ra = await api(admin, null, 'GET', `/api/review/${v.slug}`);
  eq('API: Admin sieht die E-Mail', 'anna@example.com', ra.body.comments[0].email);

  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  const posts = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/comments(\?|$)/.test(r.url())) posts.push(JSON.parse(r.postData())); });
  await page.goto(`${base}/r/${v.slug}`);
  await waitForVideo(page);
  await page.waitForSelector('.comment');
  const count = () => page.locator('.comment').count();
  const type = async (txt) => { await page.click('#body'); await page.keyboard.type(txt); await page.keyboard.press('Enter'); };
  eq('kein Namensfeld im Textfeld mehr', 0, await page.locator('#author').count());
  eq('kein „ändern“ im Textfeld mehr', 0, await page.locator('#as-edit').count());

  // Erster Kommentar: Das Popup fragt nach Name und E-Mail und prüft das Format.
  await type('Hallo');
  check('Popup erscheint', await page.isVisible('#who'));
  await page.fill('#who-name', 'Kunde Mail');
  await page.fill('#who-email', 'max@kein');
  await page.click('#who-save');
  check('falsche E-Mail: Fehlermeldung', await page.isVisible('#who-error'));
  await shot(page, 'p16-popup-fehler');
  check('falsche E-Mail: Popup bleibt', await page.isVisible('#who'));
  eq('falsche E-Mail: nichts gesendet', 0, posts.length);
  await page.fill('#who-email', 'max@maxlamm.de');
  await page.click('#who-save');
  await page.waitForFunction(() => document.querySelectorAll('.comment').length === 2);
  check('Popup schließt nach dem Senden', !(await page.isVisible('#who')));
  eq('POST trägt die E-Mail', 'max@maxlamm.de', posts[0].email);
  eq('POST trägt den Namen', 'Kunde Mail', posts[0].author);
  eq('Zeile unter dem Textfeld: als Name', 'Kunde Mail', (await page.textContent('#as-name')).trim());
  eq('Admin sieht die E-Mail des neuen Kommentars', 'max@maxlamm.de',
    (await api(admin, null, 'GET', `/api/review/${v.slug}`)).body.comments.find((c) => c.body === 'Hallo').email);

  // Zweiter Kommentar: kein Popup mehr.
  await type('Noch einer');
  await page.waitForFunction(() => document.querySelectorAll('.comment').length === 3);
  check('zweiter Kommentar ohne Popup', !(await page.isVisible('#who')));
  eq('zweiter POST trägt die gespeicherte E-Mail', 'max@maxlamm.de', posts[1].email);

  // Name und E-Mail ändern über das Menü: speichert nur, sendet nichts.
  await page.click('#burger');
  check('Menü: Du kommentierst als', (await page.textContent('#menu-who')).includes('Kunde Mail'));
  await page.click('#menu-edit');
  check('Popup aus dem Menü', await page.isVisible('#who'));
  eq('Menü-Popup: Knopf heißt Speichern', 'Speichern', (await page.textContent('#who-save')).trim());
  eq('Menü-Popup: Name vorausgefüllt', 'Kunde Mail', await page.inputValue('#who-name'));
  await page.fill('#who-name', 'Neuer Name');
  await page.fill('#who-email', 'neu@example.com');
  await page.click('#who-save');
  check('Menü-Popup schließt', !(await page.isVisible('#who')));
  eq('Menü-Popup sendet nichts', 3, await count());
  eq('Zeile zeigt den neuen Namen', 'Neuer Name', (await page.textContent('#as-name')).trim());
  await type('Mit neuem Namen');
  await page.waitForFunction(() => document.querySelectorAll('.comment').length === 4);
  eq('neuer Name im POST', 'Neuer Name', posts[2].author);
  eq('neue E-Mail im POST', 'neu@example.com', posts[2].email);
  await page.click('#burger');
  await page.click('#menu-edit');
  await page.keyboard.press('Escape');
  check('Esc schließt das Menü-Popup', !(await page.isVisible('#who')));

  // Admin: Der Name ist ein mailto-Link. Der Kunde sieht keinen.
  const apage = await admin.newPage();
  await apage.goto(`${base}/r/${v.slug}`);
  await apage.waitForSelector('.comment');
  eq('Admin: Name als mailto-Link', 1, await apage.locator('a.comment__author[href="mailto:anna@example.com"]').count());
  await apage.close();
  eq('Kunde: kein mailto-Link', 0, await page.locator('.comment a[href^="mailto:"]').count());
  const edl = await (await admin.request.get(`${base}/admin/versions/${v.version_id}/edl`)).text();
  check('EDL enthält keine E-Mail', !edl.includes('example.com') && !edl.includes('maxlamm.de'));
  await ctx.close();

  // Nur der Name ist gespeichert: Das Popup erscheint einmal, Esc behält den Entwurf.
  const ctx2 = await newContext(browser);
  await ctx2.addInitScript(() => localStorage.setItem('mgr_name', 'Altnutzer'));
  const p2 = await ctx2.newPage();
  const posts2 = [];
  p2.on('request', (r) => { if (r.method() === 'POST' && /\/comments(\?|$)/.test(r.url())) posts2.push(JSON.parse(r.postData())); });
  await p2.goto(`${base}/r/${v.slug}`);
  await waitForVideo(p2);
  await p2.waitForSelector('.comment');
  await p2.click('#body');
  await p2.keyboard.type('Entwurf bleibt');
  await p2.keyboard.press('Enter');
  check('nur Name gespeichert: Popup erscheint', await p2.isVisible('#who'));
  eq('Name ist vorausgefüllt', 'Altnutzer', await p2.inputValue('#who-name'));
  await p2.keyboard.press('Escape');
  check('Esc schließt das Popup', !(await p2.isVisible('#who')));
  eq('Entwurf bleibt im Textfeld', 'Entwurf bleibt', await p2.inputValue('#body'));
  eq('nichts gesendet', 0, posts2.length);
  await p2.click('#body');
  await p2.keyboard.press('Enter');
  check('zweiter Versuch: Popup erscheint wieder', await p2.isVisible('#who'));
  await p2.fill('#who-email', 'alt@example.com');
  await p2.click('#who-save');
  await p2.waitForFunction(() => document.querySelectorAll('.comment').length === 5);
  eq('Entwurf wird gesendet', 'Entwurf bleibt', posts2[0].body);
  eq('mit gespeichertem Namen', 'Altnutzer', posts2[0].author);
  await p2.click('#body');
  await p2.keyboard.type('Danach');
  await p2.keyboard.press('Enter');
  await p2.waitForFunction(() => document.querySelectorAll('.comment').length === 6);
  check('danach kein Popup mehr', !(await p2.isVisible('#who')));
  await ctx2.close();
});

test('Punkt 17: Handy-Layout', async ({ browser, admin, csrf }) => {
  const p = await createProject(admin, csrf, { title: 'e2e-handy-proj', download: 'both' });
  const quer = await createVideo(admin, csrf, { title: 'e2e-handy-quer', project_id: p.id });
  const hoch = await createVideo(admin, csrf, { title: 'e2e-handy-hoch', project_id: p.id }, { hoch: true });
  await addComment(admin, quer.slug, 'Anna', 2, 'bei zwei');
  const ctx = await newContext(browser, { viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => { localStorage.setItem('mgr_name', 'Handy'); localStorage.setItem('mgr_email', 'handy@example.com'); });
  const page = await ctx.newPage();
  const vis = (sel) => page.isVisible(sel);

  for (const [label, v] of [['16:9', quer], ['9:16', hoch]]) {
    await page.goto(`${base}/p/${p.slug}/${v.slug}`);
    await waitForVideo(page);
    check(`${label}: kein seitliches Scrollen`, (await page.evaluate(() => document.documentElement.scrollWidth)) <= 375);
    check(`${label}: Seite scrollt nicht`, (await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)));
    const stage = await page.locator('#stage').boundingBox();
    check(`${label}: Videofläche höchstens 42 % der Fensterhöhe (${stage.height.toFixed(0)} px)`, stage.height <= 800 * 0.42 + 1);
    const y = async (sel) => (await page.locator(sel).first().boundingBox()).y;
    const ys = [await y('#review-top'), await y('#stage'), await y('#bar'), await y('#side .filter'), await y('#comments'), await y('.composer')];
    check(`${label}: Reihenfolge Kopf, Video, Leiste, Filter, Liste, Textfeld`, ys.every((v2, i) => i === 0 || v2 > ys[i - 1]));
    const comp = await page.locator('.composer').boundingBox();
    check(`${label}: Textfeld liegt unten im Fenster`, comp.y + comp.height <= 800.5 && 800 - (comp.y + comp.height) < 2);
    eq(`${label}: Kommentarliste scrollt selbst`, 'auto', await page.evaluate(() => getComputedStyle(document.getElementById('comments')).overflowY));
    await shot(page, 'p17-handy-' + label.replace(':', 'x'));
  }

  // Kopfleiste: nur Videoname, Version, Download-Symbol, Burger.
  await page.goto(`${base}/p/${p.slug}/${quer.slug}`);
  await waitForVideo(page);
  eq('Kopf: Logo verborgen', false, await vis('.review-top__logo'));
  eq('Kopf: Zurück-Link verborgen', false, await vis('.review-top .review__back'));
  eq('Kopf: Datum verborgen', false, await vis('#version-date'));
  eq('Kopf: Spalten-Knopf verborgen', false, await vis('#side-toggle'));
  eq('Lautstärke-Regler verborgen', false, await vis('.pc__vol'));
  eq('Kopf: Videoname sichtbar', true, await vis('.review-top__title'));
  eq('Kopf: Version sichtbar', true, await vis('.review-top__vlabel'));
  eq('Kopf: Download sichtbar', true, await vis('#dl-toggle'));
  eq('Kopf: Burger sichtbar', true, await vis('#burger'));
  check('Download ist nur ein Symbol', (await page.locator('#dl-toggle').boundingBox()).width <= 56);
  eq('Download hat einen Namen für Screenreader', 'Download', await page.getAttribute('#dl-toggle', 'aria-label'));
  await page.tap('#burger');
  check('Menü: Zurück-Link ist sichtbar', await vis('#menu .review-menu__back'));
  eq('Menü: Zurück-Link zeigt auf das Projekt', `/p/${p.slug}`, await page.getAttribute('#menu .review-menu__back', 'href'));
  const menu = await page.locator('#menu').boundingBox();
  check('Menü passt ins Fenster', menu.x >= 0 && menu.x + menu.width <= 375 && menu.y + menu.height <= 800);
  await page.keyboard.press('Escape');

  // Touch-Ziele mindestens 44 px hoch.
  const klein = await page.evaluate(() => {
    const sel = '.review-top button, .review-top a.btn, .review-top select, .pc__btn, .pc__tc, .composer textarea, .composer .btn, .filter .linkbtn';
    return [...document.querySelectorAll(sel)]
      .filter((e) => e.offsetParent !== null)
      .map((e) => ({ n: (e.id || e.className || e.tagName).toString().split(' ')[0], h: Math.round(e.getBoundingClientRect().height * 10) / 10 }))
      .filter((r) => r.h < 43.5);
  });
  check(`Touch-Ziele mindestens 44 px hoch${klein.length ? ' (zu klein: ' + JSON.stringify(klein) + ')' : ''}`, klein.length === 0);
  check('Bedienzeile: Zeitfeld überdeckt keinen Knopf', await page.evaluate(() => {
    const tc = document.getElementById('tc').getBoundingClientRect();
    return [...document.querySelectorAll('.pc__row .pc__btn')].every((b) => {
      const r = b.getBoundingClientRect();
      return r.right <= tc.left + 0.5 || r.left >= tc.right - 0.5;
    });
  }));
  check('Regler auf Touch mindestens 28 px hoch', (await page.locator('.pc__seek').boundingBox()).height >= 28);
  await ctx.close();

  // Popup am Handy: passt ins Fenster, Felder mit Browser-Vorschlag.
  const ctx2 = await newContext(browser, { viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true });
  const p2 = await ctx2.newPage();
  await p2.goto(`${base}/p/${p.slug}/${quer.slug}`);
  await waitForVideo(p2);
  await p2.tap('#body');
  await p2.keyboard.type('Hallo vom Handy');
  await p2.keyboard.press('Enter');
  check('Popup erscheint am Handy', await p2.isVisible('#who'));
  const pop = await p2.locator('#who').boundingBox();
  check('Popup passt ins Fenster', pop.x >= 0 && pop.x + pop.width <= 375 && pop.y >= 0 && pop.y + pop.height <= 800);
  eq('Namensfeld: autocomplete name', 'name', await p2.getAttribute('#who-name', 'autocomplete'));
  eq('E-Mail-Feld: autocomplete email', 'email', await p2.getAttribute('#who-email', 'autocomplete'));
  eq('E-Mail-Feld: Typ email', 'email', await p2.getAttribute('#who-email', 'type'));
  await shot(p2, 'p17-handy-popup');
  await ctx2.close();
});

test('Punkt 18: Handy quer, zwei Spalten und das Textfeld im Fenster', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-quer-handy' });
  await addComment(admin, v.slug, 'Anna', 2, 'bei zwei');
  const ctx = await newContext(browser, { viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => { localStorage.setItem('mgr_name', 'Quer'); localStorage.setItem('mgr_email', 'quer@example.com'); });
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  await waitForVideo(page);
  await page.waitForSelector('.comment');
  const box = await page.locator('#body').boundingBox();
  check(`Textfeld liegt im Fenster (${Math.round(box.y)} bis ${Math.round(box.y + box.height)} von 375 px)`, box.y >= 0 && box.y + box.height <= 375.5);
  const stageQ = await page.locator('#stage').boundingBox();
  const sideQ = await page.locator('#side').boundingBox();
  check('Querformat: Spalte steht neben dem Video', sideQ.x >= stageQ.x + stageQ.width - 1);
  check('Querformat: Seite scrollt nicht', await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight));
  check('Kopfleiste bleibt oben', (await page.locator('#review-top').boundingBox()).y === 0);
  await page.tap('#body');
  await page.keyboard.type('quer');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.comment').length === 2);
  ok('Kommentar im Querformat gesendet');
  await shot(page, 'p18-handy-quer');
  await ctx.close();
});

test('Timecode: Anzeige und Eingabe stimmen mit der EDL überein', async ({ browser, admin, csrf }) => {
  for (const fps of [25, 23.976]) {
    const v = await createVideo(admin, csrf, { title: 'e2e-tc-' + fps }, { fps });
    const zeiten = [5.48, 7.0, 3.2];
    for (const t of zeiten) await addComment(admin, v.slug, 'Anna', t, 'tc ' + t);
    const edl = await (await admin.request.get(`${base}/admin/versions/${v.version_id}/edl`)).text();
    const ctx = await newContext(browser);
    const page = await ctx.newPage();
    await page.goto(`${base}/r/${v.slug}`);
    check(`${fps} fps: ReviewTime ist geladen`, await page.evaluate(() => !!window.ReviewTime));
    for (const t of zeiten) {
      const tc = await page.evaluate(([x, f]) => window.ReviewTime.format(x, f), [t, fps]);
      // Das Quell-In ist die fünfte Spalte. Das Marker-Ende in der Spalte danach darf nicht zählen.
      const inPunkte = edl.split('\n').filter((z) => /\bV\s+C\b/.test(z)).map((z) => z.trim().split(/\s+/)[4]);
      check(`${fps} fps: ${t} s ist ${tc}, wie in der EDL`, inPunkte.includes(tc));
      const zurueck = await page.evaluate(([s, f]) => window.ReviewTime.parse(s, f, 60), [tc, fps]);
      check(`${fps} fps: ${tc} zurück ergibt ${t} s`, zurueck !== null && Math.abs(zurueck - t) <= 0.5 / fps + 1e-9);
    }
    await ctx.close();
  }

  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  const v = await createVideo(admin, csrf, { title: 'e2e-tc-fest' });
  await page.goto(`${base}/r/${v.slug}`);
  const f = (...a) => page.evaluate(([x, y]) => window.ReviewTime.format(x, y), a);
  const p = (...a) => page.evaluate(([s, fp, d]) => window.ReviewTime.parse(s, fp, d), a);
  eq('format 0 s bei 25 fps', '01:00:00:00', await f(0, 25));
  eq('format 7 s bei 25 fps', '01:00:07:00', await f(7, 25));
  eq('format ohne Framerate', '0:07', await f(7, null));
  eq('format ohne Framerate über einer Stunde', '1:02:05', await f(3725, null));
  check('parse voller Timecode', Math.abs((await p('01:00:07:12', 25, 60)) - 7.48) < 1e-9);
  eq('parse Minuten und Sekunden', 31, await p('0:31', 25, 60));
  eq('parse Sekunden', 12, await p('12', 25, 60));
  eq('parse Frames ohne Framerate', null, await p('01:00:07:12', null, 60));
  eq('parse vor dem Start', null, await p('00:59:00:00', 25, 60));
  eq('parse hinter dem Ende', null, await p('99:00', 25, 60));
  eq('parse Frame-Teil zu groß', null, await p('01:00:07:25', 25, 60));
  eq('parse Unsinn', null, await p('abc', 25, 60));
  await ctx.close();
});

test('Nachprüfung: Popup bleibt in niedrigen Fenstern im Fenster', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-popup-niedrig' });
  const fenster = [
    { width: 667, height: 375, touch: true },
    { width: 844, height: 390, touch: true },
    { width: 568, height: 320, touch: true },
    { width: 1190, height: 400, touch: false },
    { width: 1190, height: 560, touch: false },
  ];
  for (const f of fenster) {
    const name = `${f.width} x ${f.height}`;
    const ctx = await newContext(browser, { viewport: { width: f.width, height: f.height }, hasTouch: f.touch, isMobile: f.touch });
    const page = await ctx.newPage();
    await page.goto(`${base}/r/${v.slug}`);
    await waitForVideo(page);
    await page.click('#body');
    await page.keyboard.type('Hallo');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#who:not([hidden])');
    const pruefe = async (zustand) => {
      const b = await page.locator('#who').boundingBox();
      check(`${name} ${zustand}: Popup liegt im Fenster`, b.x >= 0 && b.y >= 0 && b.x + b.width <= f.width + 0.5 && b.y + b.height <= f.height + 0.5);
      check(`${name} ${zustand}: Schließen-Knopf ist erreichbar`, await page.evaluate(() => {
        const r = document.getElementById('who-close').getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === document.getElementById('who-close');
      }));
    };
    await pruefe('ohne Fehler');
    if (f.width === 667) await shot(page, 'nach-popup-quer');
    await page.click('#who-save');
    await page.waitForSelector('#who-error:not([hidden])');
    await pruefe('mit Fehler');
    await page.locator('#who-save').scrollIntoViewIfNeeded();
    const s = await page.locator('#who-save').boundingBox();
    check(`${name}: Senden-Knopf erreichbar`, s.y >= 0 && s.y + s.height <= f.height + 0.5);
    await ctx.close();
  }
});

test('Nachprüfung: wiederhergestellter Entwurf zeigt die wahre Stelle', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-entwurf' });
  const ctx = await newContext(browser);
  await ctx.addInitScript(() => { localStorage.setItem('mgr_name', 'Eva'); localStorage.setItem('mgr_email', 'eva@example.com'); });
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  await waitForVideo(page);
  for (const text of ['maxlamm.de', 'Impressum', 'Datenschutz', 'AGB']) {
    eq(`Menü: ${text} öffnet einen neuen Tab`, '_blank', await page.locator('#menu a', { hasText: text }).getAttribute('target'));
  }
  await page.click('#body');
  await page.keyboard.type('entwurf');
  await page.goto(`${base}/assets/logo.png`);
  await page.goBack();
  await until(async () => (await page.inputValue('#body')) === 'entwurf');
  eq('Entwurf ist wieder da', 'entwurf', await page.inputValue('#body'));
  check('Chip ist eingefroren', await page.evaluate(() => document.getElementById('chip').classList.contains('is-frozen')));
  eq('Chip sagt Allgemein', 'Allgemein', await page.locator('#chip .timechip__t').textContent());
  await ctx.close();
});

test('Nachprüfung: Text aus der Sendezeit bleibt erhalten', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-sendezeit' });
  const ctx = await newContext(browser);
  await ctx.addInitScript(() => { localStorage.setItem('mgr_name', 'Eva'); localStorage.setItem('mgr_email', 'eva@example.com'); });
  const page = await ctx.newPage();
  await page.route('**/comments', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 800));
    await route.continue();
  });
  await page.goto(`${base}/r/${v.slug}`);
  await waitForVideo(page);
  await page.click('#body');
  await page.keyboard.type('erster');
  await page.keyboard.press('Enter');
  await page.keyboard.type(' zweiter');
  await page.waitForSelector('.comment');
  eq('Gesendet wurde nur der erste Text', 'erster', (await page.locator('.comment .comment__body').first().textContent()).trim());
  eq('Der Nachtrag bleibt im Feld', 'zweiter', await page.inputValue('#body'));
  check('Der Nachtrag hat eine eigene Stelle', await page.evaluate(() => document.getElementById('chip').classList.contains('is-frozen')));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.comment').length === 2);
  eq('Nach dem zweiten Senden ist das Feld leer', '', await page.inputValue('#body'));
  await ctx.close();
});

test('Nachprüfung: Touch-Ziele und Schriftgröße der Felder', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-touch-ziele' });
  await addComment(admin, v.slug, 'Anna', 2, Array(40).fill('Eine lange Zeile für den Mehr-Knopf.').join('\n'));
  const ctx = await newContext(browser, { storageState: await admin.storageState(), viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  await waitForVideo(page);
  await page.waitForSelector('.comment__more');
  const hoehe = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.offsetParent !== null)
    .map((e) => e.getBoundingClientRect().height), sel);
  const pruefe = async (sel) => {
    const h = await hoehe(sel);
    check(`${sel}: sichtbar und mindestens 44 px hoch (${h.join(', ')})`, h.length > 0 && h.every((x) => x >= 43.5));
  };
  await pruefe('.comment__more');
  await pruefe('.donebtn');
  await page.tap('#burger');
  await pruefe('.review-menu a');
  await pruefe('.review-menu__item');
  await page.keyboard.press('Escape');
  await page.tap('#body');
  await page.keyboard.type('x');
  await pruefe('#chip-x');
  await shot(page, 'nach-chip-handy');
  await page.evaluate(() => { localStorage.removeItem('mgr_name'); localStorage.removeItem('mgr_email'); });
  await page.keyboard.press('Enter');
  await page.waitForSelector('#who:not([hidden])');
  await pruefe('.who__close');
  for (const sel of ['#body', '#who-name', '#who-email', '#tc']) {
    const size = await page.evaluate((s) => parseFloat(getComputedStyle(document.querySelector(s)).fontSize), sel);
    check(`${sel}: mindestens 16 px, sonst zoomt iOS (${size})`, size >= 16);
  }
  check('Timecode passt ins Feld', await page.evaluate(() => { const t = document.getElementById('tc'); return t.scrollWidth <= t.clientWidth; }));
  await ctx.close();
});


test('Tastatur: Pfeile springen 1 s, Shift und Pfeil 1 Frame', async ({ browser, admin, csrf }) => {
  const zeit = (p) => p.evaluate(() => document.getElementById('player').currentTime);
  const setze = async (p, t) => {
    await p.evaluate((x) => { const v = document.getElementById('player'); v.pause(); v.currentTime = x; }, t);
    await until(async () => Math.abs((await zeit(p)) - t) < 0.001);
  };
  const nahe = (msg, want, got) => check(`${msg} (${got})`, Math.abs(got - want) < 0.001);

  const v25 = await createVideo(admin, csrf, { title: 'e2e-tasten-25' }, { fps: 25 });
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v25.slug}`);
  await waitForVideo(page);
  await setze(page, 3);
  await page.locator('#review-top').click({ position: { x: 300, y: 5 } }).catch(() => {});
  await page.keyboard.press('ArrowRight');
  nahe('Pfeil rechts: 1 s vor', 4, await zeit(page));
  await page.keyboard.press('ArrowLeft');
  nahe('Pfeil links: 1 s zurück', 3, await zeit(page));
  await page.keyboard.press('Shift+ArrowRight');
  nahe('Shift und Pfeil rechts: 1 Frame vor', 3.04, await zeit(page));
  await until(async () => (await page.inputValue('#tc')) === '01:00:03:01');
  eq('Timecode zeigt den nächsten Frame', '01:00:03:01', await page.inputValue('#tc'));
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  nahe('Shift und Pfeil links: 2 Frames zurück', 2.96, await zeit(page));

  // Abfolge bleibt auf dem Frame-Raster, auch von einer krummen Stelle aus.
  await setze(page, 3.013);
  await page.keyboard.press('Shift+ArrowRight');
  nahe('Von krummer Stelle auf den nächsten vollen Frame', 3.04, await zeit(page));

  // Am Anfang bleibt die Stelle bei 0.
  await setze(page, 0);
  await page.keyboard.press('Shift+ArrowLeft');
  nahe('Vor dem Start bleibt es bei 0', 0, await zeit(page));
  await page.keyboard.press('ArrowLeft');
  nahe('1 s vor dem Start bleibt es bei 0', 0, await zeit(page));

  // Einzelbild hält eine laufende Wiedergabe an, Sekundensprung nicht.
  await setze(page, 2);
  await page.evaluate(() => document.getElementById('player').play());
  await page.waitForFunction(() => !document.getElementById('player').paused);
  await page.keyboard.press('ArrowRight');
  check('Sekundensprung läuft weiter', await page.evaluate(() => !document.getElementById('player').paused));
  await page.keyboard.press('Shift+ArrowRight');
  check('Einzelbild pausiert', await page.evaluate(() => document.getElementById('player').paused));

  // Nach dem Spulen hat der Regler den Fokus. Die Pfeile gelten trotzdem.
  await setze(page, 3);
  await page.focus('.pc__seek');
  await page.keyboard.press('ArrowRight');
  nahe('Fokus auf dem Regler: 1 s vor', 4, await zeit(page));
  await page.keyboard.press('Shift+ArrowLeft');
  nahe('Fokus auf dem Regler: 1 Frame zurück', 3.96, await zeit(page));

  // In Textfeldern bleiben die Pfeile beim Feld.
  await setze(page, 3);
  await page.fill('#body', 'abc');
  await page.focus('#body');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  nahe('Textfeld: Video springt nicht', 3, await zeit(page));
  eq('Textfeld: Shift und Pfeil markiert', 'b', await page.evaluate(() => { const b = document.getElementById('body'); return b.value.slice(b.selectionStart, b.selectionEnd); }));
  await ctx.close();

  // 23,976: Das Raster folgt der echten Framerate, nicht der gerundeten Zählbasis.
  const v24 = await createVideo(admin, csrf, { title: 'e2e-tasten-23976' }, { fps: 23.976 });
  const ctx2 = await newContext(browser);
  const p2 = await ctx2.newPage();
  await p2.goto(`${base}/r/${v24.slug}`);
  await waitForVideo(p2);
  await setze(p2, 72 / 23.976);
  await p2.keyboard.press('Shift+ArrowRight');
  nahe('23,976: Frame 73', 73 / 23.976, await zeit(p2));
  await ctx2.close();

  // Ohne Framerate gilt ein Schritt von 1/25 s.
  const ohne = await createVideo(admin, csrf, { title: 'e2e-tasten-ohne' }, { fps: null });
  const ctx3 = await newContext(browser);
  const p3 = await ctx3.newPage();
  await p3.goto(`${base}/r/${ohne.slug}`);
  await waitForVideo(p3);
  await setze(p3, 3);
  check('Ohne Framerate: Anzeige M:SS', /^\d+:\d\d$/.test(await p3.inputValue('#tc')));
  await p3.keyboard.press('Shift+ArrowRight');
  nahe('Ohne Framerate: 1/25 s', 3.04, await zeit(p3));
  await ctx3.close();
});


test('Versions-Badge: gleiche Optik, Pfeil nur bei mehreren Versionen', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-badge' });
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  const eine = await page.locator('.review-top__vlabel').boundingBox();
  eq('eine Version: kein Pfeil', 0, await page.locator('.review-top__vlabel svg').count());

  await newVersion(admin, csrf, v.id);
  await newVersion(admin, csrf, v.id);
  await page.goto(`${base}/r/${v.slug}`);
  eq('mehrere Versionen: Badge nennt die aktuelle', 'v3', (await page.textContent('.review-top__vlabel')).trim());
  eq('mehrere Versionen: Pfeil im Badge', 1, await page.locator('.review-top__vlabel svg').count());
  const badge = await page.locator('.review-top__vlabel').boundingBox();
  eq('Badge ist so hoch wie ohne Pfeil', eine.height, badge.height);
  check(`Badge bleibt klein (${badge.width} px)`, badge.width <= 56);
  const feld = await page.locator('#version-select').boundingBox();
  check('Auswahl liegt genau über dem Badge', Math.abs(feld.x - badge.x) < 1 && Math.abs(feld.width - badge.width) < 1 && Math.abs(feld.height - badge.height) < 1);
  const texte = await page.locator('#version-select option').allTextContents();
  eq('Optionen nur mit Nummer', 'v3,v2,v1', texte.map((t) => t.trim()).join(','));
  check('Klick trifft die Auswahl', await page.evaluate(() => {
    const r = document.querySelector('.review-top__vlabel').getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).id === 'version-select';
  }));
  await page.selectOption('#version-select', '?v=1');
  await page.waitForURL(/\?v=1$/);
  eq('Alte Version: Badge folgt', 'v1', (await page.textContent('.review-top__vlabel')).trim());
  await shot(page, 'versions-badge');
  await ctx.close();

  // Touch: Das Ziel ist 44 px hoch, der sichtbare Badge bleibt klein.
  const ctx2 = await newContext(browser, { viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true });
  const p2 = await ctx2.newPage();
  await p2.goto(`${base}/r/${v.slug}`);
  const bt = await p2.locator('.review-top__vlabel').boundingBox();
  const ft = await p2.locator('#version-select').boundingBox();
  check(`Touch: Badge klein (${bt.height} px)`, bt.height < 30);
  check(`Touch: Ziel 44 px (${ft.height} px)`, ft.height >= 43.5);
  await ctx2.close();
});

test('Qualität: Auswahl der Stufen', async ({ browser, admin, csrf }) => {
  // Ein Clip mit nur einer Stufe zeigt kein Menü.
  const one = await createVideo(admin, csrf, { title: 'e2e-qualitaet-eins' });
  const ctx = await newContext(browser);
  let page = await ctx.newPage();
  await page.goto(`${base}/r/${one.slug}`);
  await waitForVideo(page);
  check('eine Stufe: kein Menü', !(await page.isVisible('.pc__quality')));
  await page.close();

  const v = await createVideo(admin, csrf, { title: 'e2e-qualitaet' }, { stufen: true });
  page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  await waitForVideo(page);
  await page.waitForSelector('.pc__quality', { state: 'visible' });
  ok('zwei Stufen: Menü da');
  eq('Knopf zeigt Auto', 'Auto', (await page.textContent('.pc__qualitybtn')).trim());
  await page.click('.pc__qualitybtn');
  check('Menü offen', await page.isVisible('.pc__qualitylist'));
  await shot(page, 'qualitaet-menue');
  eq('Einträge', 'auto,360,180',
    (await page.$$eval('.pc__qualityitem', (els) => els.map((e) => e.getAttribute('data-quality')))).join(','));
  check('Auto zeigt die laufende Stufe', /^Auto \(\d+p\)$/.test((await page.textContent('.pc__qualityitem[data-quality="auto"]')).trim()));
  const box = await page.locator('.pc__qualitylist').boundingBox();
  check('Menü bleibt im Fenster', box.x + box.width <= 1280);

  // Stufe wählen: hls.js schaltet um, Position bleibt.
  await page.evaluate(() => { document.getElementById('player').currentTime = 4; });
  await page.waitForFunction(() => document.getElementById('player').readyState >= 2);
  await page.click('.pc__qualityitem[data-quality="180"]');
  await page.waitForFunction(() => document.getElementById('player').videoHeight === 180, null, { timeout: 10000 });
  ok('180p läuft');
  eq('Knopf zeigt 180p', '180p', (await page.textContent('.pc__qualitybtn')).trim());
  check('Position bleibt', Math.abs((await page.evaluate(() => document.getElementById('player').currentTime)) - 4) < 0.5);
  check('Video bleibt pausiert', await page.evaluate(() => document.getElementById('player').paused));
  eq('Wahl gespeichert', '180', await page.evaluate(() => localStorage.getItem('mgr_quality')));

  // Neu laden: die Wahl gilt weiter.
  await page.reload();
  await waitForVideo(page);
  await page.waitForFunction(() => document.getElementById('player').videoHeight === 180, null, { timeout: 10000 });
  ok('nach Neuladen 180p');
  eq('Knopf nach Neuladen', '180p', (await page.textContent('.pc__qualitybtn')).trim());

  // Zurück auf Auto, per Tastatur.
  await page.click('.pc__qualitybtn');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  eq('Tastatur: Auto', 'Auto', (await page.textContent('.pc__qualitybtn')).trim());
  eq('Auto gespeichert', 'auto', await page.evaluate(() => localStorage.getItem('mgr_quality')));
  await page.waitForFunction(() => { const p = document.getElementById('player'); return p.readyState >= 2 && p.videoHeight > 0; }, null, { timeout: 10000 });
  ok('Auto spielt weiter');

  // Tempo-Menü und Qualitätsmenü schließen sich gegenseitig.
  await page.click('.pc__speedbtn');
  await page.click('.pc__qualitybtn');
  check('Tempo zu, Qualität offen', !(await page.isVisible('.pc__speedlist')) && (await page.isVisible('.pc__qualitylist')));
  await ctx.close();
});

/* ---------- Start ---------- */

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  // Jede Seite meldet CSP-Verstöße in die Konsole ("Refused to …").
  // Ein Verstoß macht den Lauf rot, auch wenn der Test selbst durchläuft.
  const cspViolations = [];
  const origNewContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const c = await origNewContext(...args);
    c.on('page', (p) => p.on('console', (m) => {
      if (/Content Security Policy/i.test(m.text())) cspViolations.push(p.url() + ': ' + m.text());
    }));
    return c;
  };
  const admin = await browser.newContext();
  const csrf = await login(admin);
  const only = process.env.E2E_ONLY || '';
  for (const t of tests) {
    if (only && !t.name.includes(only)) continue;
    console.log('\n# ' + t.name);
    resetRateLimit();
    try {
      await t.fn({ browser, admin, csrf });
    } catch (e) {
      fail(t.name + ': ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
    }
  }
  await browser.close();
  console.log('\n# CSP');
  if (cspViolations.length) [...new Set(cspViolations)].forEach((v) => fail('CSP-Verstoß: ' + v));
  else ok('keine CSP-Verstöße');
  console.log(`\n${passed} bestanden, ${failed} fehlgeschlagen`);
  process.exit(failed ? 1 : 0);
})();
