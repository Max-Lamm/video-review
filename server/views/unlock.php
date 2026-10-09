<?php
/** @var string $slug */
?>
<main class="narrow">
  <p class="section-label">Review</p>
  <h1>Passwort erforderlich</h1>
  <div class="card">
    <form class="form-grid" id="unlock-form" data-slug="<?= e($slug) ?>">
      <div>
        <label for="password">Passwort</label>
        <input id="password" type="password" autocomplete="current-password" required>
      </div>
      <span class="error" id="unlock-error"></span>
      <button class="btn" type="submit">Öffnen</button>
    </form>
  </div>
</main>
<script src="<?= e(asset_url('unlock.js')) ?>" defer></script>
