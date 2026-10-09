<main class="narrow">
  <p class="section-label">Intern</p>
  <h1>Admin-Login</h1>
  <div class="card">
    <form class="form-grid" id="login-form">
      <div>
        <label for="password">Passwort</label>
        <input id="password" type="password" autocomplete="current-password" required>
      </div>
      <span class="error" id="login-error"></span>
      <button class="btn" type="submit">Einloggen</button>
    </form>
  </div>
</main>
<script src="<?= e(asset_url('login.js')) ?>" defer></script>
