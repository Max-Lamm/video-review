/**
 * Umschalter Kacheln / Liste auf der Kunden-Projektseite.
 * Kacheln sind Standard. Die Wahl bleibt im Browser gespeichert.
 * Eigener Schlüssel, damit die Admin-Ansicht (Standard Liste) sie nicht überschreibt.
 */
(() => {
  const KEY = 'review-project-layout';
  const box = document.getElementById('layout');
  const tiles = document.getElementById('tiles');
  if (!box || !tiles) return;

  const read = () => { try { return localStorage.getItem(KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; } };
  const apply = (layout) => {
    tiles.classList.toggle('is-list', layout === 'list');
    for (const b of box.querySelectorAll('button')) {
      const on = b.dataset.layout === layout;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  };

  for (const b of box.querySelectorAll('button')) {
    b.addEventListener('click', () => {
      try { localStorage.setItem(KEY, b.dataset.layout); } catch { /* nur Komfort */ }
      apply(b.dataset.layout);
    });
  }
  apply(read());
  box.hidden = false;
})();
