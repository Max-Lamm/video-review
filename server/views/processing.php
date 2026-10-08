<?php
/** @var array $project */
?>
<main class="narrow">
  <p class="section-label">Review</p>
  <h1><?= e($project['title']) ?></h1>
  <div class="card">
    <p>Das Video wird verarbeitet. Die Seite lädt sich in 30 Sekunden selbst neu.</p>
  </div>
</main>
<script>setTimeout(function () { window.location.reload(); }, 30000);</script>
