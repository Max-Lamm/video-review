<?php
/** @var string $csrf */
/*
 * Gerüst des Admins, Aufbau wie transfer/server/views/admin.php. Den Inhalt
 * baut admin.js. Die Knöpfe und Container hier bleiben stehen, spätere
 * Teile (Upload, Dialoge, Papierkorb) hängen sich per Id daran.
 */
?>
<main class="fm" id="fm">
  <div class="fm__head">
    <nav class="crumbs" id="crumbs" aria-label="Pfad"></nav>
    <div class="fm__actions" id="actions">
      <button class="btn btn--ghost" id="btn-new-project" type="button">Neues Projekt</button>
      <button class="btn btn--ghost" id="btn-project-link" type="button" hidden>Projekt-Link kopieren</button>
      <button class="btn btn--ghost" id="btn-project-edit" type="button" hidden>Projekt bearbeiten</button>
      <button class="btn btn--ghost btn--danger" id="btn-empty-trash" type="button" hidden>Papierkorb leeren</button>
      <button class="btn" id="btn-upload" type="button">Video hochladen</button>
      <input type="file" id="pick-files" multiple accept="video/*,.mov,.mxf" hidden>
    </div>
  </div>

  <div class="selbar is-empty" id="selbar">
    <span class="selbar__count" id="sel-count"></span>
    <span class="selbar__actions" id="sel-actions"></span>
    <button class="linkbtn" id="sel-clear" type="button" hidden>Auswahl aufheben</button>
    <span class="layout" id="layout" role="group" aria-label="Ansicht">
      <button class="ibtn" type="button" data-layout="list" aria-label="Liste" data-tip="Liste"></button>
      <button class="ibtn" type="button" data-layout="grid" aria-label="Kacheln" data-tip="Kacheln"></button>
    </span>
  </div>

  <div id="list" aria-label="Reviews"><p class="hint">Lade …</p></div>
</main>

<aside class="queue" id="queue" hidden aria-live="polite">
  <div class="queue__head">
    <div>
      <strong id="q-title">Uploads</strong>
      <span class="queue__stat" id="q-stat"></span>
    </div>
    <div class="queue__btns">
      <button class="linkbtn" id="q-pause" type="button">Pause</button>
      <button class="linkbtn" id="q-clear" type="button">Fertige ausblenden</button>
      <button class="linkbtn" id="q-toggle" type="button" aria-label="Einklappen">–</button>
    </div>
  </div>
  <progress class="queue__bar" id="q-bar" max="1" value="0"></progress>
  <ol class="queue__list" id="q-list"></ol>
</aside>
<div class="drop" id="drop" hidden><p id="drop-text">Loslassen zum Hochladen</p></div>
<div class="toast" id="toast" role="status" hidden></div>
<dialog class="dlg" id="dlg"></dialog>

<script type="application/json" id="boot"><?= json_encode(['csrf' => $csrf], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
<script src="/assets/vendor/tus.min.js"></script>
<script type="module" src="<?= e(asset_url('admin.js')) ?>"></script>
