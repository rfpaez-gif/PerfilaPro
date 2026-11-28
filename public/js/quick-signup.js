// Alta exprés en la landing (es/ca): dos pasos dentro del hero y la mini web
// creada sin salir de la página. Usa el mismo endpoint que /alta
// (/api/register-free), así que hereda las auto-activaciones gratuitas
// (WEB_FUNNEL_FREE_ACTIVE / DEMO_FUNNEL_FREE_ACTIVE) sin tocar el backend.
// La foto y los servicios se añaden después, desde el editor.
(function () {
  'use strict';
  var form = document.querySelector('[data-qs]');
  if (!form) return;

  var L = (document.documentElement.lang || 'es').slice(0, 2) === 'ca' ? 'ca' : 'es';
  var T = {
    es: {
      name: 'Tu nombre', job: 'Tu oficio', slug: 'tu-nombre',
      eNombre: 'Escribe tu nombre.', eOficio: 'Dinos a qué te dedicas.',
      eWa: 'Pon un móvil español de 9 dígitos (empieza por 6 o 7).', eCp: 'El código postal tiene 5 números.',
      eEmail: 'Revisa el email: ahí te llega el enlace para editarla.', eNet: 'No hemos podido crearla. Vuelve a probar.',
      busy: 'Creando tu mini web…', cta: 'Crear mi mini web gratis', none: 'Usar «{q}» tal cual',
    },
    ca: {
      name: 'El teu nom', job: 'El teu ofici', slug: 'el-teu-nom',
      eNombre: 'Escriu el teu nom.', eOficio: 'Digues-nos a què et dediques.',
      eWa: 'Posa un mòbil espanyol de 9 xifres (comença per 6 o 7).', eCp: 'El codi postal té 5 números.',
      eEmail: "Revisa l'email: t'hi arriba l'enllaç per editar-la.", eNet: "No l'hem pogut crear. Torna-ho a provar.",
      busy: 'Creant la teva mini web…', cta: 'Crear la meva mini web gratis', none: 'Fer servir «{q}» tal qual',
    },
  }[L];

  function $(sel, root) { return (root || form).querySelector(sel); }
  function all(sel) { return document.querySelectorAll(sel); }
  function ev(name, props) { if (typeof window.ppEvent === 'function') window.ppEvent(name, props || {}); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toSlug(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').substring(0, 40);
  }

  var nombre = $('#qsNombre'), oficio = $('#qsOficio'), list = $('#qsList');
  var wa = $('#qsWa'), cp = $('#qsCp'), email = $('#qsEmail'), err = $('.pp-qs__err');
  var picked = null;           // ocupación elegida del catálogo SEPE {code, name, sector_slug}
  var touched = false;

  // ── Vista previa en vivo: la tarjeta grande (escritorio) y la mini del formulario
  function paint() {
    var n = nombre.value.trim(), j = oficio.value.trim();
    var slug = toSlug(n) || T.slug;
    if ((n || j) && !touched) {
      touched = true;
      all('[data-qs-hide-on-type]').forEach(function (el) { el.style.display = 'none'; });
      all('[data-qs-avatar]').forEach(function (el) { el.innerHTML = '<span data-qs-initial></span>'; });
      ev('quick_signup_started');
    }
    all('[data-qs-name]').forEach(function (el) { el.textContent = n || T.name; });
    all('[data-qs-job]').forEach(function (el) { el.textContent = j || T.job; });
    all('[data-qs-initial]').forEach(function (el) { el.textContent = (n.charAt(0) || '?').toUpperCase(); });
    all('[data-qs-slug]').forEach(function (el) { el.textContent = slug; });
    var pv = $('.pp-qs__pv'); if (pv) pv.classList.toggle('is-empty', !n);
  }
  nombre.addEventListener('input', paint);
  oficio.addEventListener('input', function () { picked = null; paint(); search(); });

  // ── Autocompletado de oficio (catálogo SEPE, mismo endpoint que /alta)
  var timer = null, ctrl = null, active = -1, results = [];
  function hideList() { list.hidden = true; list.innerHTML = ''; active = -1; }
  function label(r) { return (L === 'ca' && r.name_ca) ? r.name_ca : r.name; }
  function renderList(q) {
    var html = results.map(function (r, i) {
      return '<li class="pp-qs__opt" role="option" data-i="' + i + '">' + esc(label(r)) + '</li>';
    }).join('');
    html += '<li class="pp-qs__opt" role="option" data-i="-1" style="color:var(--color-gris-500)">' + esc(T.none.replace('{q}', q)) + '</li>';
    list.innerHTML = html; list.hidden = false; active = -1;
  }
  function search() {
    var q = oficio.value.trim();
    clearTimeout(timer);
    if (q.length < 2) { hideList(); return; }
    timer = setTimeout(function () {
      if (ctrl && ctrl.abort) ctrl.abort();
      ctrl = window.AbortController ? new AbortController() : null;
      fetch('/api/ocupaciones-search?q=' + encodeURIComponent(q) + '&limit=6&lang=' + L, ctrl ? { signal: ctrl.signal } : {})
        .then(function (r) { return r.ok ? r.json() : { results: [] }; })
        .then(function (j) { if (oficio.value.trim() !== q) return; results = (j.results || []).slice(0, 6); renderList(q); })
        .catch(function () {});
    }, 220);
  }
  function choose(i) {
    if (i >= 0 && results[i]) { picked = results[i]; oficio.value = label(results[i]); }
    hideList(); paint();
  }
  list.addEventListener('mousedown', function (e) {
    var li = e.target.closest('.pp-qs__opt'); if (!li) return;
    e.preventDefault(); choose(parseInt(li.dataset.i, 10));
  });
  oficio.addEventListener('keydown', function (e) {
    if (list.hidden) { if (e.key === 'Enter') { e.preventDefault(); next(); } return; }
    var opts = list.querySelectorAll('.pp-qs__opt');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
      opts.forEach(function (o, i) { o.classList.toggle('is-active', i === active); });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (active >= 0) choose(parseInt(opts[active].dataset.i, 10)); else { hideList(); next(); }
    } else if (e.key === 'Escape') hideList();
  });
  oficio.addEventListener('blur', function () { setTimeout(hideList, 150); });
  nombre.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); oficio.focus(); } });

  // ── Pasos
  function showErr(msg, field) {
    err.textContent = msg; err.hidden = false;
    if (field) field.focus();
  }
  function clearErr() { err.hidden = true; }
  function step(n) {
    form.querySelectorAll('[data-qs-step]').forEach(function (s) { s.hidden = s.getAttribute('data-qs-step') !== String(n); });
    clearErr();
    ev('signup_step_view', { step: 'quick-' + n });
  }
  function next() {
    if (nombre.value.trim().length < 2) return showErr(T.eNombre, nombre);
    if (!oficio.value.trim()) return showErr(T.eOficio, oficio);
    step(2);
    setTimeout(function () { wa.focus(); }, 30);
  }
  $('[data-qs-next]').addEventListener('click', next);
  $('[data-qs-back]').addEventListener('click', function () { step(1); });

  // Teclados y formatos amables: solo cifras en WhatsApp y CP
  cp.addEventListener('input', function () { cp.value = cp.value.replace(/\D/g, '').slice(0, 5); });

  function waDigits(v) {
    var d = String(v).replace(/\D/g, '');
    if (d.length === 11 && d.indexOf('34') === 0) d = d.slice(2);
    if (d.length === 13 && d.indexOf('0034') === 0) d = d.slice(4);
    return d;
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (form.querySelector('[data-qs-step="1"]').hidden === false) return next();
    var d = waDigits(wa.value);
    if (!/^[67]\d{8}$/.test(d)) return showErr(T.eWa, wa);
    var c = parseInt(cp.value, 10);
    if (!/^\d{5}$/.test(cp.value) || c < 1000 || c > 52999) return showErr(T.eCp, cp);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) return showErr(T.eEmail, email);
    clearErr();

    var via = null;
    try { var v = new URLSearchParams(location.search).get('via'); if (v && v.indexOf('demo-') === 0) via = v.substring(0, 40); } catch (_) {}
    var job = oficio.value.trim().substring(0, 100);
    var payload = {
      nombre: nombre.value.trim(),
      sector: picked && picked.sector_slug ? picked.sector_slug : 'otro',
      ocupacion_code: picked ? picked.code : null,
      desc: job,
      servicios: [],
      cp: cp.value,
      whatsapp: d,
      email: email.value.trim(),
      idioma: L,
      via: via,
    };
    var btn = form.querySelector('[type=submit]');
    btn.disabled = true; btn.textContent = T.busy;
    ev('signup_submit_started', { sector: payload.sector, origen: 'landing' });

    fetch('/api/register-free', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (r) {
        if (!r.ok) { btn.disabled = false; btn.textContent = T.cta; return showErr(r.j.error || T.eNet); }
        var j = r.j;
        if (typeof window.ppIdentify === 'function') window.ppIdentify(j.slug, { plan: j.demo_activated ? 'pro' : 'free', sector: payload.sector });
        if (j.demo_activated && j.edit_url) {
          ev(via ? 'signup_completed_demo_funnel' : 'signup_completed_web_funnel', { via: via, sector: payload.sector, origen: 'landing' });
          location.href = j.edit_url;
          return;
        }
        ev('signup_completed_free', { sector: payload.sector, origen: 'landing' });
        form.querySelectorAll('[data-qs-step]').forEach(function (s) { s.hidden = true; });
        var done = $('.pp-qs__done');
        $('[data-qs-done-url]', done).textContent = (j.card_url || '').replace(/^https?:\/\//, '');
        $('[data-qs-done-url]', done).href = j.card_url;
        $('[data-qs-done-view]', done).href = j.card_url;
        $('[data-qs-done-edit]', done).href = j.edit_url;
        done.hidden = false;
        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
        form.querySelectorAll('[data-qs-hide-on-done]').forEach(function (el) { el.hidden = true; });
      })
      .catch(function () { btn.disabled = false; btn.textContent = T.cta; showErr(T.eNet); });
  });

  // Los CTA de la página que apuntan a #alta enfocan el primer campo
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[href="#alta"]'); if (!a) return;
    e.preventDefault();
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(function () { (form.querySelector('[data-qs-step]:not([hidden]) input') || nombre).focus({ preventScroll: true }); }, 450);
  });
})();
