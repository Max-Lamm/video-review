<?php
/** @var string $videoTitle */
?>
<main class="narrow">
  <h1 class="page-title"><?= e($videoTitle) ?></h1>
  <div class="card">
    <p>Das Video wird verarbeitet. Die Seite lädt sich in 30 Sekunden selbst neu.</p>
  </div>
</main>
<script src="<?= e(asset_url('processing.js')) ?>" defer></script>
