<?php
/** @var array $project */
/** @var array $tiles */
/** @var string $updated */
$n = count($tiles);
?>
<main class="review">
  <div class="review__head">
    <h1 class="page-title"><?= e($project['title']) ?></h1>
    <p class="muted"><?= $n ?> <?= $n === 1 ? 'Video' : 'Videos' ?> · zuletzt aktualisiert <?= e(date('d.m.Y', strtotime($updated))) ?></p>
  </div>

  <?php if ($n === 0): ?>
    <p class="muted">In diesem Projekt liegen noch keine Videos.</p>
  <?php else: ?>
    <ul class="tiles">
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
            <span class="tile__title"><?= e($t['title']) ?><?php if ($t['number'] >= 2): ?> <span class="tile__ver">v<?= (int)$t['number'] ?></span><?php endif; ?></span>
            <?php if ($t['ready']): ?>
              <span class="tile__meta"><?= (int)$t['comments'] ?> <?= $t['comments'] === 1 ? 'Kommentar' : 'Kommentare' ?></span>
            <?php endif; ?>
          <?php if ($t['ready']): ?></a><?php else: ?></div><?php endif; ?>
        </li>
      <?php endforeach; ?>
    </ul>
  <?php endif; ?>
</main>
