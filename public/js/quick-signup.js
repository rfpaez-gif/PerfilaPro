// Alta exprés en la portada (es/ca). El botón «Haz tu primer presupuesto»
// despliega el formulario de dos pasos; al terminar, la mini web ya está
// creada (en segundo plano) y se entra directo al primer presupuesto
// (/presupuestos?nuevo=primero). Usa el mismo endpoint que /alta
// (/api/register-free), así que hereda las auto-activaciones gratuitas
// (WEB_FUNNEL_FREE_ACTIVE / DEMO_FUNNEL_FREE_ACTIVE) sin tocar el backend.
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
      busy: 'Preparando tu presupuesto…', cta: 'Hacer mi presupuesto →', title: 'Haz tu primer presupuesto',
      f: { busy: 'Preparando tu factura…', cta: 'Preparar mi factura →', title: 'Prepara tu primera factura' }, none: 'Usar «{q}» tal cual',
    },
    ca: {
      name: 'El teu nom', job: 'El teu ofici', slug: 'el-teu-nom',
      eNombre: 'Escriu el teu nom.', eOficio: 'Digues-nos a què et dediques.',
      eWa: 'Posa un mòbil espanyol de 9 xifres (comença per 6 o 7).', eCp: 'El codi postal té 5 números.',
      eEmail: "Revisa l'email: t'hi arriba l'enllaç per editar-la.", eNet: "No l'hem pogut crear. Torna-ho a provar.",
      busy: 'Preparant el teu pressupost…', cta: 'Fer el meu pressupost →', title: 'Fes el teu primer pressupost',
      f: { busy: 'Preparant la teva factura…', cta: 'Preparar la meva factura →', title: 'Prepara la teva primera factura' }, none: 'Fer servir «{q}» tal qual',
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

  // Qué viene a hacer: presupuesto (por defecto) o factura (trabajo ya hecho).
  var doc = 'presupuesto';
  function td(k) { return doc === 'factura' ? T.f[k] : T[k]; }
  function setDoc(d) {
    doc = d === 'factura' ? 'factura' : 'presupuesto';
    var t = form.querySelector('[data-qs-title]'); if (t) t.textContent = td('title');
    form.querySelector('[type=submit]').textContent = td('cta');
  }

  // ── Botón «Haz tu primer presupuesto»: despliega el formulario
  var start = document.querySelector('[data-qs-start]');
  function openForm(focus) {
    if (form.hasAttribute('hidden')) {
      form.hidden = false;
      if (start) start.hidden = true;
      ev('quick_signup_opened', { doc: doc });
    }
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (focus !== false) setTimeout(function () { (form.querySelector('[data-qs-step]:not([hidden]) input') || nombre).focus({ preventScroll: true }); }, 450);
  }

  // ── En el móvil, el botón de la cabecera solo aparece al bajar
  var hero = document.getElementById('portada');
  function onScroll() { document.body.classList.toggle('is-scrolled', window.scrollY > (hero ? hero.offsetHeight * 0.6 : 300)); }
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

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
  oficio.addEventListener('input', function () { picked = null; markChip(); paint(); search(); });

  // Los cuatro oficios a un toque; se puede escribir otro.
  var chips = form.querySelectorAll('[data-qs-oficio]');
  function markChip() { chips.forEach(function (c) { c.classList.toggle('is-on', c.textContent.trim().toLowerCase() === oficio.value.trim().toLowerCase()); }); }
  chips.forEach(function (c) {
    c.addEventListener('click', function () { oficio.value = c.textContent.trim(); picked = null; hideList(); markChip(); paint(); });
  });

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
    btn.disabled = true; btn.textContent = td('busy');
    ev('signup_submit_started', { sector: payload.sector, origen: 'landing' });

    fetch('/api/register-free', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (r) {
        if (!r.ok) { btn.disabled = false; btn.textContent = td('cta'); return showErr(r.j.error || T.eNet); }
        var j = r.j;
        if (typeof window.ppIdentify === 'function') window.ppIdentify(j.slug, { plan: j.demo_activated ? 'pro' : 'free', sector: payload.sector });
        if (j.demo_activated) ev(via ? 'signup_completed_demo_funnel' : 'signup_completed_web_funnel', { via: via, sector: payload.sector, origen: 'landing' });
        else ev('signup_completed_free', { sector: payload.sector, origen: 'landing' });
        // Siguiente paso visible: el primer presupuesto (la mini web ya está creada).
        location.href = firstQuoteUrl(j.edit_url) || j.edit_url;
      })
      .catch(function () { btn.disabled = false; btn.textContent = td('cta'); showErr(T.eNet); });
  });

  // /es/editar?slug=&token= → /es/presupuestos?slug=&token=&nuevo=primero
  function firstQuoteUrl(editUrl) {
    try {
      var u = new URL(editUrl, location.origin);
      u.pathname = u.pathname.replace(/\/editar(\.html)?$/, '/presupuestos');
      u.searchParams.set('nuevo', 'primero');
      if (doc === 'factura') u.searchParams.set('doc', 'factura');
      return u.pathname.indexOf('/presupuestos') >= 0 ? u.toString() : null;
    } catch (_) { return null; }
  }

  // Todos los botones «Haz tu primer presupuesto» (href="#alta") despliegan
  // el formulario de la portada.
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[href="#alta"]'); if (!a) return;
    e.preventDefault();
    setDoc(a.getAttribute('data-qs-doc'));
    openForm();
  });
  if (location.hash === '#alta') openForm(false);
})();
