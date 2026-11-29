// Landing · selector «Oficios / Servicios». Cambia el titular, la tarjeta de
// ejemplo, los pasos del Kit y la maqueta de la mini web (clases m-of / m-sv
// en kit-landing.css). ?modo=servicios abre directamente en Servicios, para
// campañas. Sin JS se ve Oficios.
(function () {
  'use strict';
  function set(mode, track) {
    document.body.dataset.mode = mode;
    document.querySelectorAll('[data-mode-btn]').forEach(function (b) {
      var on = b.dataset.modeBtn === mode;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (track && typeof window.ppEvent === 'function') window.ppEvent('landing_mode', { mode: mode });
  }
  function init() {
    var q = new URLSearchParams(location.search).get('modo');
    set(q === 'servicios' ? 'servicios' : 'oficios', false);
    document.querySelectorAll('[data-mode-btn]').forEach(function (b) {
      b.addEventListener('click', function () { set(b.dataset.modeBtn, true); });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
