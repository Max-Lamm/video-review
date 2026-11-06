<?php
/** @var string $slug */
/** @var string $videoTitle */
/** @var array $version */
/** @var bool $isCurrent */
/** @var array $versions */
/** @var string $download */
/** @var ?string $backUrl */
/** @var ?string $backTitle */
/** @var bool $isAdmin */
?>
<main class="review">
  <div class="review__head">
    <h1 class="page-title"><?= e($videoTitle) ?></h1>
  </div>

  <?php if ($backUrl !== null): ?>
    <div class="review__bar">
      <a class="review__back" href="<?= e($backUrl) ?>">← <?= e($backTitle) ?></a>
    </div>
  <?php endif; ?>

  <div class="review-grid">
    <div class="review-grid__main">
      <div class="review__stand">
        <?php if (count($versions) > 1): ?>
          <select id="version-select" class="review__version" aria-label="Version">
            <?php foreach ($versions as $i => $v): ?>
              <option value="<?= $i === 0 ? '' : '?v=' . (int)$v['number'] ?>"<?= (int)$v['number'] === (int)$version['number'] ? ' selected' : '' ?>>
                Version v<?= (int)$v['number'] ?><?= $i === 0 ? ' (aktuell)' : '' ?>
              </option>
            <?php endforeach; ?>
          </select>
        <?php else: ?>
          <span class="review__vlabel">Version v<?= (int)$version['number'] ?></span>
        <?php endif; ?>
        <span class="review__date" id="version-date">hochgeladen am <?= e(date('d.m.Y', strtotime((string)$version['created_at']))) ?></span>
      </div>
      <div class="player">
        <video id="player" playsinline preload="metadata"<?php if ($posterUrl !== null): ?> poster="<?= e($posterUrl) ?>"<?php endif; ?> controlslist="nodownload" tabindex="-1"></video>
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
          <?php if ($download === 'both'): ?>
            <div class="dlmenu composer__dl">
              <button type="button" class="btn btn--quiet" id="dl-toggle" aria-haspopup="true" aria-expanded="false">Download ▾</button>
              <div class="dlmenu__list" id="dl-list" hidden>
                <a href="/api/review/<?= e($slug) ?>/download?file=mp4">MP4 (bis 1080p)</a>
                <a href="/api/review/<?= e($slug) ?>/download?file=original">Original</a>
              </div>
            </div>
          <?php elseif ($download !== 'off'): ?>
            <a class="btn btn--quiet composer__dl" href="/api/review/<?= e($slug) ?>/download">
              <?= $download === 'original' ? 'Original herunterladen' : 'Video herunterladen' ?>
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

    <aside class="review-grid__side">
      <div class="filter">
        <span id="count"></span>
        <?php if ($isAdmin && $version['fps'] !== null): ?>
          <?php /* Nur für den eingeloggten Betreiber, die Route prüft den Login selbst. Ohne fps antwortet sie mit 409. */ ?>
          <a class="btn btn--ghost" id="edl" href="/admin/versions/<?= (int)$version['id'] ?>/edl">EDL</a>
        <?php endif; ?>
        <button class="btn btn--ghost" id="toggle-done"></button>
      </div>
      <div class="comments" id="comments"></div>
    </aside>
  </div>
</main>

<script type="application/json" id="boot"><?= json_encode([
    'slug'     => $slug,
    'version'  => (int)$version['number'],
    'backUrl'  => $backUrl,
    'videoUrl' => $videoUrl,
    'videoTtl' => $videoTtl,
    'fps'      => $version['fps'] === null ? null : (float)$version['fps'],
    'isAdmin'  => (bool)$isAdmin,
    'csrf'     => $csrf,
], JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
<script src="<?= e(asset_url('timecode.js')) ?>" defer></script>
<script src="<?= e(asset_url('player.js')) ?>" defer></script>
<script src="<?= e(asset_url('app.js')) ?>" defer></script>
