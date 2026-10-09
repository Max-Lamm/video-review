<?php
/** @var string $csrf */
?>
<main class="admin">
  <div class="admin__head">
    <div>
      <p class="section-label">Intern</p>
      <h1>Reviews</h1>
    </div>
    <button class="btn btn--ghost" id="logout">Abmelden</button>
  </div>

  <section class="card">
    <h2>Neues Review anlegen</h2>
    <div class="form-grid">
      <div>
        <label for="new-title">Titel (sieht der Kunde)</label>
        <input id="new-title" placeholder="z. B. Imagefilm Müller GmbH, Schnitt v2" maxlength="200">
      </div>

      <div>
        <label for="new-file">Videodatei</label>
        <input type="file" id="new-file" accept="video/*,.mov,.mxf">
        <p class="hint">
          Der Browser lädt direkt zu Bunny hoch, nicht über diesen Server. Bricht die Verbindung ab,
          steht das Review in der Liste unten auf „Upload offen". Dort dieselbe Datei erneut wählen,
          dann geht der Upload an der alten Stelle weiter.
        </p>
      </div>

      <div>
        <label for="new-dl">Download für den Kunden</label>
        <select id="new-dl">
          <option value="off">Kein Download</option>
          <option value="mp4">Ansichtskopie (MP4, bis 1080p)</option>
          <option value="original">Originaldatei</option>
          <option value="both">Beides (Kunde wählt)</option>
        </select>
      </div>

      <div>
        <label for="new-pw">Passwort (optional)</label>
        <input id="new-pw" type="text" autocomplete="off" maxlength="200" placeholder="leer lassen für kein Passwort">
      </div>

      <div class="upload-progress" id="upload-progress" hidden>
        <div class="upload-progress__bar"><div class="upload-progress__fill" id="upload-fill"></div></div>
        <div class="upload-progress__row">
          <span id="upload-status"></span>
          <button type="button" class="btn btn--ghost" id="upload-cancel">Abbrechen</button>
        </div>
      </div>

      <div class="composer__actions">
        <span class="error" id="new-error"></span>
        <button class="btn" id="create">Review anlegen</button>
      </div>
    </div>
  </section>

  <section class="card">
    <div id="projects"><p class="muted">Lade …</p></div>
  </section>
  <dialog id="edit" class="dialog">
    <form id="edit-form" class="form-grid">
      <h2>Review bearbeiten</h2>
      <div>
        <label for="edit-title">Titel (sieht der Kunde)</label>
        <input id="edit-title" maxlength="200">
      </div>
      <div>
        <label for="edit-dl">Download für den Kunden</label>
        <select id="edit-dl">
          <option value="off">Kein Download</option>
          <option value="mp4">Ansichtskopie (MP4, bis 1080p)</option>
          <option value="original">Originaldatei</option>
          <option value="both">Beides (Kunde wählt)</option>
        </select>
      </div>
      <div>
        <label for="edit-tc">Start-Timecode der Resolve-Timeline</label>
        <input id="edit-tc" maxlength="11" placeholder="01:00:00:00">
        <p class="hint">Die EDL setzt die Marker ab diesem Timecode.</p>
      </div>
      <div id="edit-fps-row">
        <label for="edit-fps">Framerate</label>
        <input id="edit-fps" inputmode="decimal" placeholder="z. B. 25 oder 23.976">
        <p class="hint">Bunny hat keine Framerate geliefert. Ohne sie gibt es keine EDL. Der Wert ist danach fest.</p>
      </div>
      <div>
        <label for="edit-pw-action">Passwort</label>
        <select id="edit-pw-action">
          <option value="keep">Behalten</option>
          <option value="set">Neu setzen</option>
          <option value="remove">Entfernen</option>
        </select>
        <input id="edit-pw" type="text" autocomplete="off" maxlength="200" placeholder="neues Passwort" hidden>
        <p class="hint">Neu setzen und Entfernen melden alle Kunden ab, die das alte Passwort eingegeben haben.</p>
      </div>
      <div class="composer__actions">
        <span class="error" id="edit-error"></span>
        <button type="button" class="btn btn--ghost" id="edit-cancel">Abbrechen</button>
        <button type="submit" class="btn" id="edit-save">Speichern</button>
      </div>
    </form>
  </dialog>
</main>

<script type="application/json" id="boot"><?= json_encode(['csrf' => $csrf], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
<script src="/assets/vendor/tus.min.js"></script>
<script type="module" src="/assets/admin.js"></script>
