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

      <div class="markers" id="markers">
        <div class="markers__track"></div>
        <div class="bubble" id="bubble" hidden></div>
      </div>

      <div class="composer">
        <div class="composer__meta">
          <span class="timechip" id="chip" hidden></span>
          <span class="composer__as" id="as" hidden>als <strong id="as-name"></strong> · <button type="button" class="linkbtn" id="as-edit">ändern</button></span>
          <span class="composer__sent" id="sent" aria-live="polite"></span>
          <?php if ($project['download'] === 'both'): ?>
            <div class="dlmenu composer__dl">
              <button type="button" class="btn btn--quiet" id="dl-toggle" aria-haspopup="true" aria-expanded="false">Download ▾</button>
              <div class="dlmenu__list" id="dl-list" hidden>
                <a href="/api/review/<?= e($slug) ?>/download?file=mp4">MP4 (bis 1080p)</a>
                <a href="/api/review/<?= e($slug) ?>/download?file=original">Original</a>
              </div>
            </div>
          <?php elseif ($project['download'] !== 'off'): ?>
            <a class="btn btn--quiet composer__dl" href="/api/review/<?= e($slug) ?>/download">
              <?= $project['download'] === 'original' ? 'Original herunterladen' : 'Video herunterladen' ?>
            </a>
          <?php endif; ?>
        </div>
        <input id="author" placeholder="Dein Name" maxlength="60" autocomplete="name">
        <textarea id="body" rows="2" maxlength="2000"
          placeholder="Kommentar schreiben, Enter sendet"></textarea>
        <div class="composer__actions">
          <span class="error" id="form-error"></span>
          <button class="btn" id="send">Senden</button>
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
<script src="<?= e(asset_url('app.js')) ?>" defer></script>
