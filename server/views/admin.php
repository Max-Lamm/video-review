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
        <label for="new-title">Titel — sieht der Kunde</label>
        <input id="new-title" placeholder="z. B. Imagefilm Müller GmbH – Schnitt v2" maxlength="200">
      </div>

      <div class="mode-switch">
        <label class="radio">
          <input type="radio" name="video-mode" value="upload" id="mode-upload" checked> Video hochladen
        </label>
        <label class="radio">
          <input type="radio" name="video-mode" value="url" id="mode-url"> Videolink einfügen
        </label>
      </div>

      <div id="upload-panel">
        <label for="new-file">Videodatei</label>
        <input type="file" id="new-file" accept="video/mp4,video/webm,video/quicktime,.m4v">
        <p class="hint">
          Wird stückweise direkt in den <code>video/</code>-Ordner auf dem Server hochgeladen.
          Bricht die Verbindung mittendrin ab, genügt ein erneuter Klick auf „Review anlegen" — die
          bereits übertragenen Stücke gehen nicht verloren.
        </p>
        <div class="upload-progress" id="upload-progress" hidden>
          <div class="upload-progress__bar"><div class="upload-progress__fill" id="upload-fill"></div></div>
          <div class="upload-progress__row">
            <span id="upload-status"></span>
            <button type="button" class="btn btn--ghost" id="upload-cancel">Abbrechen</button>
          </div>
        </div>
      </div>

      <div id="url-panel" hidden>
        <label for="new-video">Videolink</label>
        <input id="new-video" placeholder="/video/abc123…/schnitt-v2.mp4">
        <p class="hint">
          Serverpfad wie <code>/video/&lt;ordner&gt;/film.mp4</code> nach einem rsync-Upload,
          oder eine vollständige <code>https://</code>-Adresse für Videos außerhalb — z. B. eine
          Bunny-Pull-Zone.
        </p>
      </div>

      <label class="check">
        <input type="checkbox" id="new-dl"> Kunde darf das Video herunterladen
      </label>
      <div class="composer__actions">
        <span class="error" id="new-error"></span>
        <button class="btn" id="create">Review anlegen</button>
      </div>
    </div>
  </section>

  <section class="card">
    <div id="projects"><p class="muted">Lade …</p></div>
  </section>
</main>

<script type="application/json" id="boot"><?= json_encode(['csrf' => $csrf], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
<script type="module" src="/assets/admin.js"></script>
