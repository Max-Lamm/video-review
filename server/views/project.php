<?php
/** @var array $project */
/** @var array $tiles */
/** @var string $updated */
$n = count($tiles);
?>
<main class="project">
  <div class="project__head">
    <div>
      <h1 class="page-title"><?= e($project['title']) ?></h1>
      <p class="muted"><?= $n ?> <?= $n === 1 ? 'Video' : 'Videos' ?> · zuletzt aktualisiert <?= e(date('d.m.Y', strtotime($updated))) ?></p>
    </div>
    <?php if ($n > 0): ?>
      <span class="layout" id="layout" role="group" aria-label="Ansicht" hidden>
        <button class="ibtn is-on" type="button" data-layout="grid" aria-label="Kacheln" data-tip="Kacheln"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/></svg></button>
        <button class="ibtn" type="button" data-layout="list" aria-label="Liste" data-tip="Liste"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg></button>
      </span>
    <?php endif; ?>
  </div>

  <?php if ($n === 0): ?>
    <p class="muted">In diesem Projekt liegen noch keine Videos.</p>
  <?php else: ?>
    <ul class="tiles" id="tiles">
      <?php foreach ($tiles as $t): ?>
        <li>
          <?php if ($t['ready']): ?>
            <a class="tile" href="/p/<?= e($project['slug']) ?>/<?= e($t['slug']) ?>">
          <?php else: ?>
            <div class="tile tile--wip">
          <?php endif; ?>
            <span class="tile__thumb">
              <?php if ($t['ready'] && $t['thumb']): ?><img src="<?= e($t['thumb']) ?>" alt="" loading="lazy"><?php endif; ?>
              <?php if (!$t['ready']): ?><span class="tile__wip">in Arbeit</span><?php endif; ?>
            </span>
            <span class="tile__text">
            <span class="tile__title"><?= e($t['title']) ?><?php if ($t['number'] >= 2): ?> <span class="tile__ver">v<?= (int)$t['number'] ?></span><?php endif; ?></span>
            <?php if ($t['ready']): ?>
              <span class="tile__meta"><?= (int)$t['comments'] ?> <?= $t['comments'] === 1 ? 'Kommentar' : 'Kommentare' ?></span>
            <?php endif; ?>
            </span>
          <?php if ($t['ready']): ?></a><?php else: ?></div><?php endif; ?>
        </li>
      <?php endforeach; ?>
    </ul>
  <?php endif; ?>
</main>
<?php if ($n > 0): ?><script src="<?= e(asset_url('project.js')) ?>" defer></script><?php endif; ?>
