<main class="login">
  <form id="login-form" class="login__card">
    <p class="section-label">Intern</p>
    <h1>Review</h1>
    <label for="password">Passwort</label>
    <input id="password" type="password" autocomplete="current-password" autofocus required>
<?php if (totp_enabled()): ?>
    <label for="code">Code aus der Authenticator-App</label>
    <input id="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required>
<?php endif; ?>
    <button class="btn" type="submit">Anmelden</button>
    <p class="msg" id="login-error" role="alert"></p>
  </form>
</main>
<script src="<?= e(asset_url('login.js')) ?>" defer></script>
