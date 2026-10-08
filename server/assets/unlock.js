(function () {
  "use strict";

  var form = document.getElementById("unlock-form");
  var errEl = document.getElementById("unlock-error");
  var slug = form.getAttribute("data-slug");

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    errEl.textContent = "";
    var btn = form.querySelector("button[type=submit]");
    btn.disabled = true;

    fetch("/api/review/" + slug + "/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ password: document.getElementById("password").value })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (!r.ok) throw new Error(data.error || ("Fehler " + r.status));
        return data;
      });
    }).then(function () {
      // Neu laden: der Server rendert jetzt die Review-Seite samt signierter Video-URL.
      window.location.reload();
    }).catch(function (e) {
      errEl.textContent = e.message;
      btn.disabled = false;
    });
  });
})();
