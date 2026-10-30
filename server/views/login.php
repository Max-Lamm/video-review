<main class="login">
  <form id="login-form" class="login__card">
    <p class="section-label">Intern</p>
    <h1>Review</h1>
    <label for="password">Passwort</label>
    <input id="password" type="password" autocomplete="current-password" autofocus required>
    <button class="btn" type="submit">Anmelden</button>
    <p class="msg" id="login-error" role="alert"></p>
  </form>
</main>
<script src="<?= e(asset_url('login.js')) ?>" defer></script>
