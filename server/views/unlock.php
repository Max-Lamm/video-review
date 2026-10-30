<?php
/** @var string $slug */
?>
<main class="login">
  <form id="unlock-form" class="login__card" data-slug="<?= e($slug) ?>">
    <p class="section-label">Review</p>
    <h1>Passwort erforderlich</h1>
    <label for="password">Passwort</label>
    <input id="password" type="password" autocomplete="current-password" autofocus required>
    <button class="btn" type="submit">Öffnen</button>
    <p class="msg" id="unlock-error" role="alert"></p>
  </form>
</main>
<script src="<?= e(asset_url('unlock.js')) ?>" defer></script>
