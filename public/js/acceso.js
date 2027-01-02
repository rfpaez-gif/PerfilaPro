// Entrar y seguir conectado (/api/acceso), y el icono en la pantalla del móvil.
// La sesión va en una cookie que esta página no puede leer: aquí solo se pide
// el enlace vigente.
(function () {
  'use strict';
  var aviso = null; // botón de instalar de Chrome, si lo ofrece
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); aviso = e; });

  function llamar(action, extra) {
    return fetch('/api/acceso', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ action: action }, extra || {})) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j._status = r.status; return j; }); });
  }
  var ua = navigator.userAgent || '';
  var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  window.ppAcceso = {
    llamar: llamar,
    // null si este aparato no tiene sesión.
    entrar: function () { return llamar('entrar').then(function (j) { return j._status === 200 && j.token ? j : null; }); },
    enApp: function () { return navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); },
    aparato: function () { return ios ? 'ios' : /Android/.test(ua) ? 'android' : 'otro'; },
    // true si Chrome ha enseñado su propia ventana de instalar.
    instalar: function () { if (!aviso) return false; aviso.prompt(); aviso = null; return true; },
  };
})();
