<?php
/** @var string $slug */
/** @var array $project */
?>
<main class="review">
  <div class="review__head">
    <p class="section-label">Review</p>
    <h1><?= e($project['title']) ?></h1>
  </div>

  <div class="layout">
    <div class="layout__main">
      <div class="player">
        <video id="player" controls playsinline preload="metadata" controlslist="nodownload"></video>
      </div>
      <p class="error" id="player-error" hidden>Das Video lässt sich gerade nicht laden. Bitte lade die Seite neu.</p>

      <div class="markers" id="markers"><div class="markers__track"></div></div>

      <div class="composer">
        <div class="composer__row">
          <button class="btn" id="add-at">Kommentar an aktueller Stelle</button>
          <button class="btn btn--quiet" id="add-general">Allgemeiner Kommentar</button>
          <?php if ($project['download'] !== 'off'): ?>
            <a class="btn btn--quiet composer__dl" href="/api/review/<?= e($slug) ?>/download">
              <?= $project['download'] === 'original' ? 'Original herunterladen' : 'Video herunterladen' ?>
            </a>
          <?php endif; ?>
        </div>

        <div class="composer__form" id="form" hidden>
          <div class="composer__row composer__row--tight">
            <span class="timechip" id="chip" hidden></span>
            <input id="author" placeholder="Dein Name" maxlength="60" autocomplete="name">
          </div>
          <textarea id="body" placeholder="Dein Feedback zu dieser Stelle …" maxlength="2000"></textarea>
          <div class="composer__actions">
            <span class="error" id="form-error"></span>
            <button class="btn btn--ghost" id="cancel">Abbrechen</button>
            <button class="btn" id="send">Kommentar senden</button>
          </div>
        </div>
      </div>
    </div>

    <aside class="layout__side">
      <div class="filter">
        <span id="count"></span>
        <button class="btn btn--ghost" id="toggle-done"></button>
      </div>
      <div class="comments" id="comments"></div>
    </aside>
  </div>
</main>

<script type="application/json" id="boot"><?= json_encode([
    'slug'     => $slug,
    'videoUrl' => $videoUrl,
    'videoTtl' => $videoTtl,
    'isAdmin'  => (bool)$isAdmin,
    'csrf'     => $csrf,
], JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
<script src="/assets/app.js" defer></script>
