/*
 * Browser-Test der Kunden- und Admin-Ansicht gegen den Fake-Bunny (Aufruf
 * über tests/e2e.sh). Die Testdaten entstehen über die Admin-API, die
 * HLS-Anfragen an das Bunny-CDN fängt page.route() ab und liefert den
 * Testclip aus dem Temp-Verzeichnis.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const [base, fake, hlsDir, hlsHochDir] = process.argv.slice(2);
let failed = 0;
let passed = 0;
const ok = (msg) => { passed++; console.log('ok   ' + msg); };
const fail = (msg) => { failed++; console.log('FAIL ' + msg); };
const check = (msg, cond) => (cond ? ok(msg) : fail(msg));
const eq = (msg, want, got) => (want === got ? ok(msg) : fail(`${msg} (erwartet ${JSON.stringify(want)}, bekommen ${JSON.stringify(got)})`));

// Bunny-GUIDs, die den Hochkant-Clip bekommen.
const hochGuids = new Set();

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

async function addComment(ctx, slug, author, t, body) {
  const r = await api(ctx, null, 'POST', `/api/review/${slug}/comments`, { author, t, body });
  if (r.status !== 201 && r.status !== 200) throw new Error('Kommentar: ' + r.status);
  return r.body;
}

/* ---------- Browser ---------- */

async function newContext(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...opts });
  await ctx.route('https://vz-fake.b-cdn.net/**', (route) => {
    const u = new URL(route.request().url());
    const name = path.basename(u.pathname);
    const dir = [...hochGuids].some((g) => u.pathname.includes(g)) ? hlsHochDir : hlsDir;
    const file = path.join(dir, name);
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
  await page.fill('#author', 'Kunde Eins');
  await page.click('#body');
  await page.keyboard.type('Schnitt zu früh');
  check('Video pausiert beim Tippen', await page.evaluate(() => document.getElementById('player').paused));
  check('Zeitchip sichtbar', await page.isVisible('#chip'));
  await page.keyboard.press('Enter');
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
  check('Zeitchip zeigt Timecode', /bei \d+:\d\d/.test(await page.textContent('#chip')));

  // Kürzel und Leertaste bleiben beim Browser.
  await page.fill('#body', '');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Meta+a');
  await page.keyboard.press('Space');
  eq('Kürzel und Leertaste schreiben nichts', '', await page.inputValue('#body'));

  // Im Namensfeld bleibt das Zeichen dort.
  await page.click('#author');
  await page.keyboard.type('Max');
  eq('Namensfeld behält Eingabe', 'Max', await page.inputValue('#author'));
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

test('Punkte 3 und 4: Versionsauswahl mittig, Datum sichtbar', async ({ browser, admin, csrf }) => {
  const v = await createVideo(admin, csrf, { title: 'e2e-versionen' });
  const today = new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  await page.goto(`${base}/r/${v.slug}`);
  eq('eine Version: kein Auswahlfeld', 0, await page.locator('#version-select').count());
  eq('eine Version: Datum', `hochgeladen am ${today}`, (await page.textContent('#version-date')).trim());

  await newVersion(admin, csrf, v.id);
  await page.goto(`${base}/r/${v.slug}`);
  const sel = await page.locator('#version-select').boundingBox();
  const player = await page.locator('.player').boundingBox();
  const mid = (b) => b.x + b.width / 2;
  check('Auswahl steht über dem Video', sel.y + sel.height <= player.y);
  check('Auswahl mittig zum Video', Math.abs(mid(sel) - mid(player)) < sel.width / 2 + 120);
  const stand = await page.locator('.review__stand').boundingBox();
  check('Auswahl und Datum zusammen mittig', Math.abs(mid(stand) - mid(player)) < 2);
  await page.selectOption('#version-select', '?v=1');
  await page.waitForURL(/\?v=1$/);
  eq('Version 1 gewählt', '?v=1', await page.inputValue('#version-select'));
  check('Datum auch bei alter Version', (await page.textContent('#version-date')).includes(today));

  await page.setViewportSize({ width: 375, height: 800 });
  const h = (await page.locator('.review__stand').boundingBox()).height;
  check('Handy: eine Zeile', h < 50);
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
  const chip = await page.textContent('#chip');
  const m = chip.match(/(\d+):(\d\d)/);
  check(`Spulen: Zeitchip nahe 0:06 (${chip.trim()})`, m && Math.abs(Number(m[1]) * 60 + Number(m[2]) - 6) <= 2);

  // Leiste blendet während der Wiedergabe aus.
  await page.fill('#body', '');
  await page.evaluate(() => { document.activeElement.blur(); const p = document.getElementById('player'); p.playbackRate = 1; p.currentTime = 0; return p.play(); });
  await page.mouse.move(5, 5);
  await page.waitForFunction(() => document.querySelector('.player').classList.contains('pc-idle'), null, { timeout: 5000 });
  ok('Leiste blendet aus');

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

test('Punkt 12: Entwurf Hochkant-Layout', async ({ browser, admin, csrf }) => {
  const quer = await createVideo(admin, csrf, { title: 'e2e-quer' });
  const hoch = await createVideo(admin, csrf, { title: 'e2e-hoch' }, { hoch: true });
  await addComment(admin, hoch.slug, 'Anna', 2, 'Hochkant-Kommentar');
  const ctx = await newContext(browser);
  const page = await ctx.newPage();

  await page.goto(`${base}/r/${quer.slug}`);
  await waitForVideo(page);
  check('16:9: kein Hochkant', !(await page.evaluate(() => document.querySelector('.review').classList.contains('is-portrait'))));
  const qp = await page.locator('.player').boundingBox();
  const qm = await page.locator('.review-grid__main').boundingBox();
  check('16:9: Player füllt die Spalte', Math.abs(qp.width - qm.width) < 1);
  check('16:9: Seitenverhältnis 16:9', Math.abs(qp.height - qp.width * 0.5625) < 1.5);

  await page.goto(`${base}/r/${hoch.slug}`);
  await waitForVideo(page);
  await page.waitForFunction(() => document.querySelector('.review').classList.contains('is-portrait'));
  ok('9:16 erkannt');
  const hp = await page.locator('.player').boundingBox();
  check('9:16: Seitenverhältnis', Math.abs(hp.width / hp.height - 0.5625) < 0.02);
  check('9:16: passt ins Fenster', hp.y + hp.height <= 900);
  const side = await page.locator('.review-grid__side').boundingBox();
  check('9:16: Kommentare rechts daneben', side.x >= hp.x + hp.width);
  check('9:16: Kommentare mindestens 340 px', side.width >= 340);
  check('9:16: Kommentarspalte höchstens 460 px', side.width <= 460.5);
  const comp = await page.locator('.composer').boundingBox();
  check('9:16: Kommentarfeld rechts', comp.x >= hp.x + hp.width);
  check('9:16: Kommentarfeld sichtbar', comp.y + comp.height <= 900);
  check('9:16: Kommentarfeld über der Liste', comp.y < (await page.locator('#comments').boundingBox()).y);
  await page.keyboard.type('x');
  eq('9:16: Tippen landet im Feld', 'x', await page.inputValue('#body'));
  await page.fill('#body', '');
  await shot(page, 'p12-hoch-desktop');

  await page.setViewportSize({ width: 375, height: 800 });
  const mp = await page.locator('.player').boundingBox();
  check('Handy: Video höchstens 65 % hoch', mp.height <= 800 * 0.65 + 1);
  check('Handy: mittig', Math.abs((mp.x + mp.width / 2) - 375 / 2) < 20);
  check('Handy: kein seitliches Scrollen', (await page.evaluate(() => document.documentElement.scrollWidth)) <= 375);
  const mc = await page.locator('.composer').boundingBox();
  check('Handy: Kommentarfeld unter dem Video', mc.y >= mp.y + mp.height);
  check('Handy: Kommentarfeld über der Liste', mc.y < (await page.locator('#comments').boundingBox()).y);
  await page.waitForTimeout(300);
  await shot(page, 'p12-hoch-handy');
  await ctx.close();

  // Wie auf dem iPhone: Das Video lädt vor dem Start keine Metadaten. Das
  // Layout kommt dann allein aus dem Posterbild.
  const ctx2 = await newContext(browser);
  const page2 = await ctx2.newPage();
  await page2.route('https://vz-fake.b-cdn.net/**/*.m3u8', (route) => route.abort());
  await page2.goto(`${base}/r/${hoch.slug}`);
  await page2.waitForFunction(() => document.querySelector('.review').classList.contains('is-portrait'));
  eq('ohne Metadaten: keine Videobreite', 0, await page2.evaluate(() => document.getElementById('player').videoWidth));
  ok('9:16 aus dem Poster erkannt');
  await ctx2.close();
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
      check(`${fps} fps: ${t} s ist ${tc}, wie in der EDL`, edl.includes(' ' + tc + ' '));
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

/* ---------- Start ---------- */

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  const admin = await browser.newContext();
  const csrf = await login(admin);
  const only = process.env.E2E_ONLY || '';
  for (const t of tests) {
    if (only && !t.name.includes(only)) continue;
    console.log('\n# ' + t.name);
    try {
      await t.fn({ browser, admin, csrf });
    } catch (e) {
      fail(t.name + ': ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
    }
  }
  await browser.close();
  console.log(`\n${passed} bestanden, ${failed} fehlgeschlagen`);
  process.exit(failed ? 1 : 0);
})();
