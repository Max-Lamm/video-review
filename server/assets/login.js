(function () {
  "use strict";

  var form = document.getElementById("login-form");
  var errEl = document.getElementById("login-error");

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    errEl.textContent = "";
    var btn = form.querySelector("button[type=submit]");
    btn.disabled = true;

    fetch("/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        password: document.getElementById("password").value,
        code: document.getElementById("code") ? document.getElementById("code").value : ""
      })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) throw new Error(data.error || ("Fehler " + r.status));
        return data;
      });
    }).then(function () {
      // Neu laden statt clientseitig umschalten: die Admin-Seite wird
      // serverseitig gerendert und bringt ihr CSRF-Token selbst mit.
      window.location.href = "/admin";
    }).catch(function (e) {
      errEl.textContent = e.message;
      btn.disabled = false;
    });
  });
})();
