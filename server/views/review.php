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
<main class="review" id="review">
  <header class="review-top" id="review-top">
    <img class="review-top__logo" src="/assets/logo.png" width="22" height="22" alt="maxlamm">

    <div class="review-top__crumbs">
      <?php if ($backUrl !== null): ?>
        <a class="review__back" href="<?= e($backUrl) ?>">← <?= e($backTitle) ?></a>
        <span class="review-top__sep" aria-hidden="true">/</span>
      <?php endif; ?>
      <h1 class="review-top__title"><?= e($videoTitle) ?></h1>
      <?php if (count($versions) > 1): ?>
        <?php /* Die native Auswahl liegt unsichtbar über dem Badge. So bleiben iPhone-Auswahl und Tastatur erhalten. */ ?>
        <span class="review-top__vpick">
          <span class="review-top__vlabel">v<?= (int)$version['number'] ?><svg width="10" height="7" viewBox="0 0 10 7" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M1 1.2l4 4 4-4"/></svg></span>
          <select id="version-select" class="review-top__vselect" aria-label="Version">
            <?php foreach ($versions as $i => $v): ?>
              <option value="<?= $i === 0 ? '' : '?v=' . (int)$v['number'] ?>"<?= (int)$v['number'] === (int)$version['number'] ? ' selected' : '' ?>>v<?= (int)$v['number'] ?></option>
            <?php endforeach; ?>
          </select>
        </span>
      <?php else: ?>
        <span class="review-top__vlabel">v<?= (int)$version['number'] ?></span>
      <?php endif; ?>
      <span class="review-top__date" id="version-date">hochgeladen am <?= e(date('d.m.Y', strtotime((string)$version['created_at']))) ?></span>
    </div>

    <div class="review-top__tools">
      <?php if ($download === 'both'): ?>
        <div class="dlmenu">
          <button type="button" class="btn btn--quiet btn--small review-top__dl" id="dl-toggle" aria-label="Download" aria-haspopup="true" aria-expanded="false"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg><span class="review-top__dltext">Download ▾</span></button>
          <div class="dlmenu__list" id="dl-list" hidden>
            <a href="/api/review/<?= e($slug) ?>/download?file=mp4">MP4 (bis 1080p)</a>
            <a href="/api/review/<?= e($slug) ?>/download?file=original">Original</a>
          </div>
        </div>
      <?php elseif ($download !== 'off'): ?>
        <?php $dlText = $download === 'original' ? 'Original herunterladen' : 'Video herunterladen'; ?>
        <a class="btn btn--quiet btn--small review-top__dl" href="/api/review/<?= e($slug) ?>/download" aria-label="<?= e($dlText) ?>"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg><span class="review-top__dltext"><?= e($dlText) ?></span></a>
      <?php endif; ?>
      <button type="button" class="review-top__icon is-on" id="side-toggle" aria-pressed="true" aria-label="Kommentare ausblenden" title="Kommentare ein- oder ausblenden">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg>
      </button>
      <div class="review-top__menuwrap">
        <button type="button" class="review-top__icon" id="burger" aria-haspopup="true" aria-expanded="false" aria-label="Menü" title="Menü">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
        </button>
        <div class="review-menu" id="menu" hidden>
          <p class="review-menu__who" id="menu-who"></p>
          <button type="button" class="review-menu__item" id="menu-edit">Name und E-Mail ändern</button>
          <hr class="review-menu__sep">
          <?php if ($backUrl !== null): ?>
            <a class="review-menu__back" href="<?= e($backUrl) ?>">← <?= e($backTitle) ?></a>
          <?php endif; ?>
          <a href="https://maxlamm.de" target="_blank" rel="noopener">maxlamm.de</a>
          <a href="https://maxlamm.de/impressum/" target="_blank" rel="noopener">Impressum</a>
          <a href="https://maxlamm.de/datenschutz/" target="_blank" rel="noopener">Datenschutz</a>
          <a href="https://maxlamm.de/agb/" target="_blank" rel="noopener">AGB</a>
        </div>
      </div>
    </div>
  </header>

  <div class="review-work">
    <section class="review-main">
      <div class="stage" id="stage">
        <div class="player">
          <video id="player" playsinline preload="metadata"<?php if ($posterUrl !== null): ?> poster="<?= e($posterUrl) ?>"<?php endif; ?> controlslist="nodownload" tabindex="-1"></video>
        </div>
        <p class="error" id="player-error" hidden>Das Video lässt sich gerade nicht laden. Bitte lade die Seite neu.</p>
      </div>

      <div class="player-bar" id="bar">
        <div class="markers" id="markers">
          <div class="bubble" id="bubble" hidden></div>
        </div>
      </div>
    </section>

    <aside class="review-side" id="side">
      <div class="filter">
        <span id="count"></span>
        <?php if ($isAdmin && $version['fps'] !== null): ?>
          <?php /* Nur für den eingeloggten Betreiber, die Route prüft den Login selbst. Ohne fps antwortet sie mit 409. */ ?>
          <a class="btn btn--ghost btn--small" id="edl" href="/admin/versions/<?= (int)$version['id'] ?>/edl">EDL</a>
        <?php endif; ?>
        <button type="button" class="linkbtn" id="toggle-done"></button>
      </div>
      <div class="comments" id="comments"></div>

      <div class="composer">
        <div class="who" id="who" role="dialog" aria-labelledby="who-title" hidden>
          <button type="button" class="who__close" id="who-close" aria-label="Schließen" title="Schließen">×</button>
          <h2 class="who__title" id="who-title">Wie heißt du?</h2>
          <p class="who__hint">Der Name steht an deinen Kommentaren. Die E-Mail sieht nur Max. <a href="https://maxlamm.de/datenschutz/" target="_blank" rel="noopener">Datenschutz</a></p>
          <input id="who-name" type="text" placeholder="Dein Name" maxlength="60" autocomplete="name" aria-label="Dein Name">
          <input id="who-email" type="email" placeholder="Deine E-Mail" maxlength="254" autocomplete="email" aria-label="Deine E-Mail">
          <p class="error who__error" id="who-error" hidden></p>
          <button type="button" class="btn who__save" id="who-save">Senden</button>
        </div>
        <textarea id="body" rows="2" maxlength="2000"
          placeholder="Kommentar schreiben, Enter sendet"></textarea>
        <p class="error composer__err" id="form-error"></p>
        <div class="composer__row">
          <span class="timechip" id="chip" hidden></span>
          <span class="composer__as" id="as" hidden>als <strong id="as-name"></strong></span>
          <span class="composer__sent" id="sent" aria-live="polite"></span>
          <button class="btn" id="send">Senden</button>
        </div>
      </div>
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
    'startTc'  => (string)($version['start_tc'] ?? '01:00:00:00'),
    'isAdmin'  => (bool)$isAdmin,
    'csrf'     => $csrf,
], JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT) ?></script>
<script src="<?= e(asset_url('timecode.js')) ?>" defer></script>
<script src="<?= e(asset_url('player.js')) ?>" defer></script>
<script src="<?= e(asset_url('app.js')) ?>" defer></script>
