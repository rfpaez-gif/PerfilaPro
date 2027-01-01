// Kit · Fase 2a · página del CLIENTE: /q/:public_token
//
// El cliente abre el enlace que le manda el autónomo por WhatsApp, ve el
// presupuesto (líneas, IVA, total, condiciones), lo descarga en PDF y
// responde: «Aceptar», «Tengo una duda» (WhatsApp al autónomo) o «Ahora
// no». La respuesta va a /api/quote-respond.
//
// La primera visita pasa el presupuesto de «enviado» a «visto» (salvo con
// ?p=1, la vista previa del propio autónomo). Borradores: 404.
//
// Las «facturas» (propuestas; tipo 'nota', migración 056) usan esta misma página con sus
// textos (NOTA) y sin aceptar ni rechazar.

const { createClient } = require('@supabase/supabase-js');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');
const RQ = require('./lib/quote-requests');
const QT = require('./lib/quotes');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const TOKEN_RE = /^[a-f0-9]{48}$/;
const esc = QT.escHtml;
// JSON dentro de <script>: sin '<' para que un nombre no pueda cerrar la etiqueta.
const jsStr = v => JSON.stringify(v).replace(/</g, '\\u003c');

const T = {
  es: {
    title: 'Presupuesto', para: 'Para', num: 'Nº', fecha: 'Fecha', valido: 'Válido hasta', base: 'Base imponible',
    iva: p => `IVA (${p} %)`, total: 'Total', notas: 'Condiciones', pdf: 'Descargar PDF',
    aceptar: 'Aceptar presupuesto', duda: 'Tengo una duda', ahoraNo: 'Ahora no',
    confirmAcc: t => `¿Aceptas el presupuesto de ${t}?`, si: 'Sí, lo acepto', cancelar: 'Cancelar',
    notaPh: 'Si quieres, cuéntale por qué (opcional)', enviarNo: 'Enviar respuesta',
    okAcc: (n) => `¡Hecho! ${n} ya sabe que lo aceptas y se pondrá en contacto contigo.`,
    okRec: (n) => `Gracias por responder. ${n} ya lo sabe.`,
    yaAcc: d => `Aceptaste este presupuesto el ${d}.`, yaRec: 'Respondiste «ahora no» a este presupuesto.',
    pensado: '¿Lo has pensado mejor? Puedes aceptarlo igualmente.',
    escribir: n => `Escribir a ${n}`,
    mini: n => `Ver la mini web de ${n} →`,
    previa: 'Vista previa. Así lo verá tu cliente.', previaAcc: 'Cuando se lo envíes, aquí tendrá el botón «Aceptar presupuesto».',
    ejemplo: 'Presupuesto de ejemplo', ejemploCta: 'Haz el tuyo →',
    waDuda: (n, num) => `Hola ${n}, tengo una duda sobre el presupuesto ${num}: `,
    err: 'No se ha podido enviar. Vuelve a probar.',
    anulado: (n) => `${n} ha anulado este presupuesto y ya no vale.`,
    caducado: (d, n) => `Este presupuesto caducó el ${d}. Si te sigue interesando, escribe a ${n} para que lo renueve.`,
    waCaducado: (n, num) => `Hola ${n}, me interesa el presupuesto ${num}, pero ha caducado. ¿Me lo puedes renovar? `,
    cambio: 'Este presupuesto ha cambiado desde que lo abriste. Míralo otra vez antes de aceptarlo.', recargar: 'Ver el presupuesto actualizado',
    pie: 'Propuesta de presupuesto, no es una factura. Hecho con PerfilaPro.',
    nf: 'Este presupuesto no existe o ya no está disponible.',
    units: { ud: 'ud', h: 'h', m: 'm', m2: 'm²', servicio: '' },
  },
  ca: {
    title: 'Pressupost', para: 'Per a', num: 'Núm.', fecha: 'Data', valido: 'Vàlid fins al', base: 'Base imposable',
    iva: p => `IVA (${p} %)`, total: 'Total', notas: 'Condicions', pdf: 'Descarregar PDF',
    aceptar: 'Acceptar el pressupost', duda: 'Tinc un dubte', ahoraNo: 'Ara no',
    confirmAcc: t => `Acceptes el pressupost de ${t}?`, si: 'Sí, l’accepto', cancelar: 'Cancel·lar',
    notaPh: 'Si vols, explica-li per què (opcional)', enviarNo: 'Enviar la resposta',
    okAcc: (n) => `Fet! ${n} ja sap que l’acceptes i es posarà en contacte amb tu.`,
    okRec: (n) => `Gràcies per respondre. ${n} ja ho sap.`,
    yaAcc: d => `Vas acceptar aquest pressupost el ${d}.`, yaRec: 'Vas respondre «ara no» a aquest pressupost.',
    pensado: 'Ho has pensat millor? Encara el pots acceptar.',
    escribir: n => `Escriure a ${n}`,
    mini: n => `Veure la miniweb de ${n} →`,
    previa: 'Vista prèvia. Així ho veurà el teu client.', previaAcc: 'Quan l’hi enviïs, aquí tindrà el botó «Acceptar el pressupost».',
    ejemplo: 'Pressupost d’exemple', ejemploCta: 'Fes el teu →',
    waDuda: (n, num) => `Hola ${n}, tinc un dubte sobre el pressupost ${num}: `,
    err: 'No s’ha pogut enviar. Torna-ho a provar.',
    anulado: (n) => `${n} ha anul·lat aquest pressupost i ja no val.`,
    caducado: (d, n) => `Aquest pressupost va caducar el ${d}. Si encara t’interessa, escriu a ${n} perquè el renovi.`,
    waCaducado: (n, num) => `Hola ${n}, m’interessa el pressupost ${num}, però ha caducat. Me’l pots renovar? `,
    cambio: 'Aquest pressupost ha canviat des que el vas obrir. Mira’l un altre cop abans d’acceptar-lo.', recargar: 'Veure el pressupost actualitzat',
    pie: 'Proposta de pressupost, no és una factura. Fet amb PerfilaPro.',
    nf: 'Aquest pressupost no existeix o ja no està disponible.',
    units: { ud: 'u', h: 'h', m: 'm', m2: 'm²', servicio: '' },
  },
};

// Lo que cambia cuando el documento es una factura proforma (tipo 'nota').
const NOTA = {
  es: {
    title: 'Factura proforma', fecha: 'Fecha del trabajo', anulado: (n) => `${n} ha anulado esta factura proforma y ya no vale.`, notas: 'Observaciones',
    waDuda: (n, num) => `Hola ${n}, tengo una duda sobre la factura proforma ${num}: `,
    pie: 'Factura proforma, sin validez fiscal. Si necesitas la factura oficial, pídesela al profesional. Hecho con PerfilaPro.', sinValidez: 'Sin validez fiscal',
  },
  ca: {
    title: 'Factura proforma', fecha: 'Data de la feina', anulado: (n) => `${n} ha anul·lat aquesta factura proforma i ja no val.`, notas: 'Observacions',
    waDuda: (n, num) => `Hola ${n}, tinc un dubte sobre la factura proforma ${num}: `,
    pie: 'Factura proforma, sense validesa fiscal. Si necessites la factura oficial, demana-la al professional. Fet amb PerfilaPro.', sinValidez: 'Sense validesa fiscal',
  },
};

const fmtDate = (d, lang) => new Date(d).toLocaleDateString(lang === 'ca' ? 'ca-ES' : 'es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });
const fmtNum = (n, lang) => new Intl.NumberFormat(lang === 'ca' ? 'ca-ES' : 'es-ES', { maximumFractionDigits: 2 }).format(n);

function html(status, body, lang) {
  return {
    statusCode: status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' },
    body: `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${body.title}</title><link rel="icon" type="image/svg+xml" href="/assets/favicon.svg"><link rel="stylesheet" href="/styles/fonts.css"><style>${CSS}</style></head><body>${body.html}</body></html>`,
  };
}

const CSS = `
*{box-sizing:border-box}body{margin:0;background:#FAF7F0;color:#0A1F44;font-family:'Inter',-apple-system,BlinkMacSystemFont,sans-serif;-webkit-font-smoothing:antialiased}
.w{max-width:560px;margin:0 auto;padding:20px 16px calc(80px + env(safe-area-inset-bottom))}
.card{background:#fff;border:1px solid #E5E7EB;border-radius:18px;padding:20px;box-shadow:0 10px 30px rgba(10,31,68,.06)}
.who{display:flex;gap:12px;align-items:center;margin-bottom:16px}
.av{width:48px;height:48px;border-radius:50%;background:#0A1F44;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:20px;overflow:hidden;flex-shrink:0}
.av img{width:100%;height:100%;object-fit:cover}
.who b{display:block;font-size:16px}.who span{color:#5B6478;font-size:14px}
.eb{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#00A865;margin:0 0 4px}
h1{font-family:'Source Serif 4',Georgia,serif;font-weight:600;font-size:1.6rem;line-height:1.2;margin:0 0 6px}
.meta{color:#5B6478;font-size:14px;margin:0 0 16px;display:flex;flex-wrap:wrap;gap:4px 12px}.meta__para{flex-basis:100%;color:#0A1F44}
.ln{display:flex;justify-content:space-between;gap:12px;padding:11px 0;border-top:1px solid #F0F1F3}
.ln:first-child{border-top:0}.ln .c{font-size:15px}.ln .q{display:block;color:#5B6478;font-size:14px;margin-top:2px;font-variant-numeric:tabular-nums}.ln .i{font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums}
.tt{border-top:2px solid #0A1F44;margin-top:6px;padding-top:10px}
.tt div{display:flex;justify-content:space-between;font-size:14.5px;color:#3A4358;padding:3px 0;font-variant-numeric:tabular-nums}
.tt .big{font-size:26px;font-weight:800;color:#0A1F44;padding-top:10px;margin-top:4px}
.nt{background:#F6F8FA;border-radius:12px;padding:12px 14px;font-size:14px;line-height:1.5;margin-top:16px;white-space:pre-line}
.nt b{display:block;font-size:12px;color:#5B6478;text-transform:uppercase;letter-spacing:.06em;margin-bottom:4px}
.act{margin-top:18px;display:grid;gap:10px}
.b{display:block;width:100%;text-align:center;border-radius:999px;padding:15px 18px;font-family:inherit;font-weight:700;font-size:16px;line-height:1.1;text-decoration:none;cursor:pointer;border:1.5px solid #E5E7EB;background:#fff;color:#0A1F44}
.b.g{background:#00C277;border-color:#00C277;color:#fff}.b.wa{background:#25D366;border-color:#25D366;color:#fff}.b.s{border:0;background:none;color:#6B7280;font-weight:600;padding:10px}
.ok{background:#E6F9F0;color:#065F46;border-radius:12px;padding:14px;font-size:15px;line-height:1.5;margin-top:16px}
.warn{background:#FEF2F2;color:#991B1B;border-radius:12px;padding:10px 12px;font-size:14px;margin-top:10px}
textarea{width:100%;border:1.5px solid #E5E7EB;border-radius:12px;padding:12px;font-family:inherit;font-size:15px;line-height:1.4;min-height:80px}
.pdf{display:inline-block;margin-top:14px;color:#00A865;font-weight:600;font-size:14px}
.ex{display:flex;justify-content:space-between;gap:12px;align-items:center;background:#0A1F44;color:#fff;border-radius:14px;padding:10px 10px 10px 16px;margin:0 0 14px;font-size:14px;line-height:1.3;font-weight:500;text-decoration:none}
.mini{display:block;margin-top:14px;padding:12px 14px;border:1px solid #E5E7EB;border-radius:12px;color:#0A1F44;font-weight:600;font-size:14.5px;text-decoration:none;text-align:center}
.pie{text-align:center;color:#9CA3AF;font-size:12px;margin-top:18px}
.ex span:first-child{flex:1;min-width:0}.ex span:last-child{white-space:nowrap;padding:8px 14px;border-radius:999px;background:#00C277;color:#0A1F44;font-weight:700}
[hidden]{display:none!important}`;

function renderQuote({ quote, card, lang, preview, example }) {
  const nota = QT.esNota(quote);
  const S = nota ? Object.assign({}, T[lang], NOTA[lang]) : T[lang];
  const t = QT.totals(quote);
  const created = (nota && quote.fecha_trabajo) || quote.sent_at || quote.created_at;
  const valid = QT.validUntil(quote);
  const expired = !preview && QT.isExpired(quote);
  const first = String(card.nombre || '').split(' ')[0] || card.nombre;
  const wa = String(card.whatsapp || '').replace(/\D/g, '');
  const waHref = wa ? `https://wa.me/${wa}?text=${encodeURIComponent((expired ? S.waCaducado : S.waDuda)(first, quote.numero))}` : '';
  const oficio = card.specialty_custom || card.tagline || '';
  const foto = /^https:\/\/|^\/images\/ejemplos\//.test(card.foto_url || '') ? card.foto_url : '';
  // La mini web del autónomo, a un toque (no las ocultas: public_card=false).
  const miniHref = card.slug && card.public_card !== false ? `/c/${encodeURIComponent(card.slug)}` : '';
  const eur = n => QT.fmtEur(n, lang);
  const lines = QT.clientLines(quote).map((p) => {
    const unit = S.units[p.unidad] != null ? S.units[p.unidad] : p.unidad;
    return `<div class="ln"><div><span class="c">${esc(p.concepto)}</span>${p.tipo === 'descuento' ? '' : `<span class="q">${fmtNum(p.cantidad, lang)}${unit ? ' ' + esc(unit) : ''} × ${eur(p.precio)}</span>`}</div><div class="i">${eur(QT.lineTotal(p))}</div></div>`;
  }).join('');

  const answered = quote.estado === 'aceptado' || quote.estado === 'rechazado';
  const canAccept = !nota && ['enviado', 'visto', 'rechazado'].includes(quote.estado) && !preview && !expired;
  const canReject = !nota && ['enviado', 'visto'].includes(quote.estado) && !preview && !expired;
  const aviso = preview && !example && ['borrador', 'enviado', 'visto'].includes(quote.estado)
    ? `<div class="ok" style="background:#F6F8FA;color:#374151">👁 ${esc(S.previa)}${nota ? '' : ' ' + esc(S.previaAcc)}</div>` : '';
  const state = quote.estado === 'anulado' ? `<div class="warn" style="margin-top:16px">${esc(S.anulado(first))}</div>`
    : quote.estado === 'aceptado'
    ? `<div class="ok">✅ ${esc(S.yaAcc(fmtDate(quote.responded_at || quote.updated_at, lang)))}</div>`
    : expired ? `<div class="warn" style="margin-top:16px">${esc(S.caducado(fmtDate(valid, lang), first))}</div>`
    : quote.estado === 'rechazado' ? `<div class="ok" style="background:#F6F8FA;color:#374151">${esc(S.yaRec)} ${esc(S.pensado)}</div>` : '';

  const body = `
<div class="w">${example ? `<a class="ex" href="/${lang}/#alta"><span>${esc(S.ejemplo)}</span><span>${esc(S.ejemploCta)}</span></a>` : ''}<div class="card">
  <div class="who"><div class="av">${foto ? `<img src="${esc(foto)}" alt="">` : esc((card.nombre || '?').charAt(0).toUpperCase())}</div><div><b>${esc(card.nombre)}</b><span>${esc([oficio, card.zona].filter(Boolean).join(' · '))}</span></div></div>
  <p class="eb">${S.title} ${esc(quote.numero)}</p>
  <h1>${esc(quote.titulo || S.title)}</h1>
  <p class="meta">${quote.cliente_nombre ? `<span class="meta__para">${S.para} <b>${esc(quote.cliente_nombre)}</b></span>` : ''}<span>${S.fecha}: ${fmtDate(created, lang)}</span>${nota ? `<span>${S.sinValidez}</span>` : `<span>${S.valido}: ${fmtDate(valid, lang)}</span>`}</p>
  <div>${lines}</div>
  <div class="tt"><div><span>${S.base}</span><span>${eur(t.base)}</span></div><div><span>${S.iva(t.iva_pct)}</span><span>${eur(t.iva)}</span></div><div class="big"><span>${S.total}</span><span>${eur(t.total)}</span></div></div>
  ${quote.notas ? `<div class="nt"><b>${S.notas}</b>${esc(quote.notas)}</div>` : ''}
  ${aviso}${state}
  <div id="done" class="ok" hidden></div>
  <div class="act" id="act">
    ${canAccept ? `<button class="b g" type="button" data-a="ask">${S.aceptar}</button>` : ''}
    ${waHref ? `<a class="b wa" href="${esc(waHref)}" target="_blank" rel="noopener">${answered || expired || quote.estado === 'anulado' ? esc(S.escribir(first)) : S.duda}</a>` : ''}
    ${canReject ? `<button class="b s" type="button" data-a="no">${S.ahoraNo}</button>` : ''}
  </div>
  <div class="act" id="confirm" hidden><p style="margin:0;font-weight:700;font-size:17px;text-align:center">${esc(S.confirmAcc(eur(t.total)))}</p><button class="b g" type="button" data-a="aceptar">${S.si}</button><button class="b s" type="button" data-a="back">${S.cancelar}</button></div>
  <div class="act" id="reject" hidden><textarea id="nota" maxlength="500" placeholder="${esc(S.notaPh)}"></textarea><button class="b" type="button" data-a="rechazar">${S.enviarNo}</button><button class="b s" type="button" data-a="back">${S.cancelar}</button></div>
  <div id="err" class="warn" hidden>${S.err}</div>
  <div class="act" id="changed" hidden><div class="warn">${S.cambio}</div><button class="b g" type="button" data-a="reload">${S.recargar}</button></div>
  <a class="pdf" href="/api/quote-pdf?t=${esc(quote.public_token)}${preview ? '&amp;p=1' : ''}" target="_blank" rel="noopener">📄 ${S.pdf}</a>
  ${miniHref ? `<a class="mini" href="${esc(miniHref)}" target="_blank" rel="noopener">${esc(S.mini(first))}</a>` : ''}
</div><p class="pie">${S.pie}</p></div>
<script>
(function(){var tok=${jsStr(quote.public_token)},ver=${jsStr(QT.clientVersion(quote))},okA=${jsStr(S.okAcc(first))},okR=${jsStr(S.okRec(first))};
function $(i){return document.getElementById(i)}
function show(id){['act','confirm','reject','changed'].forEach(function(x){$(x).hidden=x!==id});$('err').hidden=true}
function send(action,btn){btn.disabled=true;fetch('/api/quote-respond',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({t:tok,action:action,v:ver,nota:action==='rechazar'?$('nota').value:''})})
.then(function(r){if(r.status===409)return r.json().then(function(j){if(j.expired||j.estado)return location.reload();if(!j.changed)throw 0;show('changed')});if(!r.ok)throw 0;['act','confirm','reject'].forEach(function(x){$(x).hidden=true});var d=$('done');d.textContent=(action==='aceptar'?'✅ '+okA:okR);d.hidden=false;})
.catch(function(){btn.disabled=false;$('err').hidden=false})}
document.addEventListener('click',function(e){var b=e.target.closest('[data-a]');if(!b)return;var a=b.getAttribute('data-a');
if(a==='ask')show('confirm');else if(a==='no')show('reject');else if(a==='back')show('act');else if(a==='reload')location.reload();else send(a,b)});
})();
</script>`;
  return { title: `${S.title} ${quote.numero} · ${card.nombre}`, html: body };
}

function makeHandler(db) {
  return async (event) => {
    const q = event.queryStringParameters || {};
    const token = q.t || String(event.path || '').replace(/^.*\/q\//, '').replace(/\/$/, '');
    if (!RQ.isQuoteActive()) return html(410, { title: 'PerfilaPro', html: '<div class="w"><div class="card">No disponible.</div></div>' }, 'es');

    const rl = checkRateLimit(event, { bucket: 'quote-page', limit: 60, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);

    const notFound = (lang = 'es') => html(404, { title: 'PerfilaPro', html: `<div class="w"><div class="card">${T[lang].nf}</div></div>` }, lang);
    if (!TOKEN_RE.test(token)) return notFound();
    let preview = q.p === '1';
    const { data: found } = await db.from('quotes').select('*').eq('public_token', token).maybeSingle();
    const quote = found && QT.freshExample(found);
    // Un borrador solo se ve en la vista previa del autónomo (?p=1).
    if (!quote || (quote.estado === 'borrador' && !preview)) return notFound();
    const lang = quote.idioma === 'ca' ? 'ca' : 'es';
    const { data: card } = await db.from('cards').select('slug, nombre, tagline, specialty_custom, zona, whatsapp, foto_url, public_card, deleted_at').eq('slug', quote.card_slug).maybeSingle();
    if (!card || card.deleted_at) return notFound(lang);
    // Presupuestos de los perfiles de ejemplo (demo-*): siempre en vista
    // previa, sin botones de aceptar y sin marcar «visto».
    const example = String(card.slug || '').startsWith('demo-');
    if (example) preview = true;

    if (!preview && quote.estado === 'enviado') {
      const now = new Date().toISOString();
      await db.from('quotes').update({ estado: 'visto', viewed_at: now }).eq('id', quote.id).eq('estado', 'enviado');
      quote.estado = 'visto';
      quote.viewed_at = now;
    }
    return html(200, renderQuote({ quote, card, lang, preview, example }), lang);
  };
}

exports.handler = makeHandler(supabase);
exports.makeHandler = makeHandler;
exports.renderQuote = renderQuote;
