// Kit del Autónomo · Fase 2a · presupuestos · endpoint del AUTÓNOMO.
//
// POST /api/quotes {slug, token, action, ...}
//   list                          → sus presupuestos (resumen)
//   get      {id}                 → uno completo, con totales y enlace público
//   create   {request_id?, ai?}   → nuevo borrador; desde una petición copia el
//                                    cliente y, con ai:true, pide a la IA las
//                                    líneas a partir de sus fotos y su texto
//            {cliente?, trabajo?, fotos?, ai?}
//                                  → sin petición: lo empieza el autónomo con
//                                    los datos del cliente, el trabajo y hasta
//                                    4 fotos (no se guardan: solo van a la IA)
//            {tipo:'nota', ...}   → «Factura» (migración 056): trabajo
//                                    ya hecho, sin aceptación del cliente
//   update   {id, patch}          → guarda cambios (no en aceptados ni en
//                                    notas con factura proforma)
//   sent     {id}                 → lo marca enviado y la petición, respondida
//   delete   {id}                 → solo borradores
//   void     {id, desde}          → anula uno enviado; conserva su número
//   invoice  {id, fiscal, factura} → factura proforma de un presupuesto
//                                    aceptado o una nota enviada (Fase 2b, migración 054): guarda
//                                    los datos fiscales y el PDF sale de
//                                    quote-pdf con doc=factura
//   materials {foto}              → lee la foto de un albarán y devuelve sus
//                                    artículos (no guarda nada, lib/materials)
//   registry                      → registro de trabajos: proformas y
//                                    presupuestos aceptados, con su estado
//   registry_mark {ids, estado, numero?} → por_facturar | gestoria | facturada
//
// Acceso (migración 053, lib/kit): los 5 primeros documentos (presupuestos y
// notas, en total) son gratis;
// después, create devuelve 402 si la tarjeta no tiene el Kit. Lo ya creado
// se puede seguir editando y enviando.
//
// Auth: slug + edit_token (mismo mecanismo que edit-card).
// Gate: QUOTE_REQUESTS_ACTIVE=1 (el Kit entero). IA: ANTHROPIC_API_KEY.

const { createClient } = require('@supabase/supabase-js');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');
const RQ = require('./lib/quote-requests');
const { siteUrlFor } = require('./lib/site-url');
const QT = require('./lib/quotes');
const AI = require('./lib/quote-ai');
const KIT = require('./lib/kit');
const IP = require('./lib/invoice-proposal');
const LIM = require('./lib/ai-limit');
const REG = require('./lib/registry');
const MAT = require('./lib/materials');
const { Resend } = require('resend');
const { normalizeSpanishPhone } = require('./lib/phone-utils');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const CARD_FIELDS_053 = 'slug, nombre, foto_url, tagline, specialty_custom, zona, idioma, whatsapp, edit_token_expires_at, kit_until, kit_source, kit_free_used';
const CARD_FIELDS_054 = CARD_FIELDS_053 + ', datos_fiscales';
const CARD_FIELDS = CARD_FIELDS_054 + ', kit_stripe_customer_id';
const CARD_FIELDS_LEGACY = 'slug, nombre, foto_url, tagline, specialty_custom, zona, idioma, whatsapp, edit_token_expires_at';
const QUOTE_FIELDS_052 = 'id, card_slug, request_id, numero, public_token, cliente_nombre, cliente_telefono, cliente_direccion, titulo, partidas, iva, notas, validez_dias, estado, ia, idioma, sent_at, viewed_at, responded_at, respuesta_nota, created_at, updated_at';
const QUOTE_FIELDS_054 = QUOTE_FIELDS_052 + ', factura';
const QUOTE_FIELDS = QUOTE_FIELDS_054 + ', tipo, fecha_trabajo';
const QUOTE_FIELDS_059 = QUOTE_FIELDS + ', anulado_at, estado_previo';
const NO_059 = /anulado_at|estado_previo/;
const NO_056 = /\btipo|fecha_trabajo/;

function shapeAt(siteUrl, q, card) {
  const url = QT.publicUrl(siteUrl, q.public_token);
  return Object.assign({}, q, {
    tipo: QT.esNota(q) ? 'nota' : 'presupuesto',
    partidas: Array.isArray(q.partidas) ? q.partidas : [],
    totales: QT.totals(q),
    public_url: url,
    caducado: QT.isExpired(q),
    valido_hasta: QT.validUntil(q),
    anulable: QT.canVoid(q),
    wa_text: QT.waSendText({ card, quote: q, url }),
  });
}

function kitInfo(card, lang) {
  const plans = KIT.planList();
  return Object.assign(KIT.kitStatus(card), {
    price: KIT.PRICE[lang] || KIT.PRICE.es, contact: KIT.CONTACT_EMAIL, nombre: card.nombre || '',
    plans, online: plans.some(p => p.online),
    // Si paga por Stripe, puede gestionar la suscripción desde el portal.
    manage: !!card.kit_stripe_customer_id,
  });
}

const OWN_ERR = {
  foto: { es: 'Alguna foto no se puede leer. Prueba con otra (JPG o PNG).', ca: 'Alguna foto no es pot llegir. Prova amb una altra (JPG o PNG).' },
  fotos: { es: `Puedes añadir como máximo ${RQ.MAX_FOTOS} fotos.`, ca: `Pots afegir com a màxim ${RQ.MAX_FOTOS} fotos.` },
};

// Datos de un presupuesto que empieza el autónomo: cliente (todo opcional,
// se puede rellenar después), descripción del trabajo y fotos para la IA.
function parseOwnStart(body) {
  const clean = (v, max) => String(v == null ? '' : v).replace(/<[^>]*>/g, '').trim().slice(0, max);
  const c = body.cliente && typeof body.cliente === 'object' ? body.cliente : {};
  const telRaw = clean(c.telefono, 20);
  const tel = telRaw ? normalizeSpanishPhone(telRaw) : null;
  const cliente = {
    cliente_nombre: clean(c.nombre, 80) || null,
    cliente_telefono: telRaw ? (tel && tel.ok ? tel.e164 : telRaw) : null,
    cliente_direccion: clean(c.direccion, 160) || null,
  };
  const trabajo = clean(body.trabajo, 3000) || null;
  const raw = Array.isArray(body.fotos) ? body.fotos : [];
  if (raw.length > RQ.MAX_FOTOS) return { error: OWN_ERR.fotos };
  const fotos = [];
  for (const f of raw) {
    const b64 = f && typeof f.base64 === 'string' ? f.base64.replace(/^data:[^,]+,/, '') : '';
    const buf = Buffer.from(b64, 'base64');
    const mime = buf.length && buf.length <= RQ.MAX_FOTO_BYTES ? RQ.sniffImage(buf) : null;
    if (!mime) return { error: OWN_ERR.foto };
    fotos.push({ type: 'image', source: { type: 'base64', media_type: mime, data: buf.toString('base64') } });
  }
  return { cliente, trabajo, fotos };
}

function makeHandler(db, deps = {}) {
  const draft = deps.draft || AI.draftFromRequest;
  const loadImages = deps.loadImages || AI.loadImages;
  const readDelivery = deps.readDelivery || MAT.readDelivery;
  // Con IA: clave puesta y sin apagar desde el panel.
  const aiOn = async () => AI.isAiConfigured() && !(await LIM.apagada(db));
  // Toda llamada a la IA pasa por aquí: permiso, límite y gasto (lib/ai-limit).
  const conIa = ({ slug, tipo, fotos, lang, configurada }, run) => (configurada
    ? LIM.conPermiso({ db, emailClient: deps.emailClient, slug, tipo, fotos, lang, modelo: AI.aiModel() }, run) : run());
  // Si la 056 (notas) o la 054 aún no están aplicadas, se sigue funcionando sin sus
  // columnas (solo las notas o la factura proforma quedan fuera).
  let quoteFields = QUOTE_FIELDS_059;
  async function withQF(run) {
    let r = await run(quoteFields);
    // De la más nueva a la más vieja: cada paso quita las columnas que faltan.
    for (const [falta, cols] of [[NO_059, QUOTE_FIELDS], [NO_056, QUOTE_FIELDS_054], [/factura/, QUOTE_FIELDS_052]]) {
      if (r && r.error && falta.test(r.error.message || '') && cols.length < quoteFields.length) {
        quoteFields = cols;
        r = await run(cols);
      }
    }
    return r;
  }

  async function auth(slug, token) {
    if (!slug || !token) return { status: 400, error: 'Parámetros inválidos' };
    const q = (fields) => db.from('cards').select(fields).eq('slug', slug).eq('edit_token', token)
      .in('status', ['active', 'free']).is('deleted_at', null).single();
    let { data: card, error } = await q(CARD_FIELDS);
    // Si la 055, la 054 o la 053 aún no están aplicadas, no dejamos a nadie fuera:
    // sin datos fiscales no hay factura proforma, y sin columnas del
    // Kit todos tienen la cuota gratis entera.
    if (error && /kit_stripe/.test(error.message || '')) ({ data: card, error } = await q(CARD_FIELDS_054));
    if (error && /datos_fiscales/.test(error.message || '')) ({ data: card, error } = await q(CARD_FIELDS_053));
    if (error && /kit_/.test(error.message || '')) ({ data: card, error } = await q(CARD_FIELDS_LEGACY));
    if (error || !card) return { status: 401, error: 'Enlace inválido o expirado' };
    if (card.edit_token_expires_at && new Date(card.edit_token_expires_at) < new Date()) {
      return { status: 401, error: 'El enlace de edición ha expirado. Solicita uno nuevo.' };
    }
    return { card };
  }

  async function loadQuote(slug, id) {
    if (!id || typeof id !== 'string') return null;
    const { data } = await withQF(f => db.from('quotes').select(f).eq('id', id).eq('card_slug', slug).maybeSingle());
    return data || null;
  }

  async function insertQuote(row, slug) {
    // Si otro se crea a la vez y se lleva el número, se pide el siguiente.
    for (let i = 0; i < 8; i++) {
      row.numero = await QT.nextNumero(db, slug, new Date(), row.tipo);
      // Un presupuesto nuevo no tiene factura proforma: se pide sin ella.
      const { data, error } = await db.from('quotes').insert(row).select(row.tipo === 'nota' ? QUOTE_FIELDS_052 + ', tipo, fecha_trabajo' : QUOTE_FIELDS_052).single();
      if (!error) return { data };
      // Otra pestaña ya ha contestado esta petición: no es un choque de número.
      if (/quotes_request_unico_idx/.test(error.message || '')) return { repetida: true };
      if (!/duplicate|unique/i.test(error.message || '')) return { error };
    }
    return { error: { message: 'numero' } };
  }

  // Suma o resta 1 a los gratis usados solo si nadie los ha tocado entretanto:
  // así dos altas a la vez no pueden gastar el mismo hueco.
  async function addFreeUsed(card, n) {
    for (let i = 0; i < 8; i++) {
      const used = Number(card.kit_free_used) || 0;
      if (n > 0 && used >= KIT.FREE_QUOTES) return 'full';
      const { data, error } = await db.from('cards').update({ kit_free_used: Math.max(0, used + n) })
        .eq('slug', card.slug).eq('kit_free_used', used).select('kit_free_used').maybeSingle();
      if (error) return 'error';
      if (data) { card.kit_free_used = data.kit_free_used; return 'ok'; }
      const { data: now } = await db.from('cards').select('kit_free_used').eq('slug', card.slug).maybeSingle();
      if (!now) return 'error';
      card.kit_free_used = now.kit_free_used;
    }
    return 'error';
  }

  const liveForRequest = (slug, requestId) => withQF(f => db.from('quotes').select(f)
    .eq('card_slug', slug).eq('request_id', requestId).neq('estado', 'anulado').order('created_at', { ascending: false }).limit(1).maybeSingle());

  return async (event) => {
    if (!RQ.isQuoteActive()) return RQ.json(410, { error: 'No disponible' });
    if (event.httpMethod !== 'POST') return RQ.json(405, { error: 'Método no permitido' });

    const rl = checkRateLimit(event, { bucket: 'quotes', limit: 300, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);

    let body;
    try { body = JSON.parse(event.body || '{}'); } catch (_) { return RQ.json(400, { error: 'JSON inválido' }); }
    const a = await auth(body.slug, body.token);
    if (a.error) return RQ.json(a.status, { error: a.error });
    const { card } = a;
    const slug = card.slug;
    const lang = card.idioma === 'ca' ? 'ca' : 'es';
    const shape = (q, c) => shapeAt(siteUrlFor(event), q, c);

    const anulado = () => RQ.json(409, { error: lang === 'ca' ? 'Aquest document està anul·lat. Fes-ne un de nou.' : 'Este documento está anulado. Haz uno nuevo.' });

    switch (body.action) {
      case 'list': {
        const cols = 'id, request_id, numero, cliente_nombre, titulo, partidas, iva, validez_dias, estado, created_at, sent_at, responded_at';
        const run = (f) => db.from('quotes').select(f)
          .eq('card_slug', slug).order('created_at', { ascending: false }).limit(100);
        let { data, error } = await run(cols + ', tipo, factura, estado_previo');
        if (error && NO_059.test(error.message || '')) ({ data, error } = await run(cols + ', tipo, factura'));
        if (error && NO_056.test(error.message || '')) ({ data, error } = await run(cols));
        if (error) return RQ.json(500, { error: 'No se han podido cargar los presupuestos' });
        return RQ.json(200, {
          ai: await aiOn(),
          kit: kitInfo(card, lang),
          nombre: card.nombre, foto_url: card.foto_url || null,
          quotes: (data || []).map(q => ({
            id: q.id, tipo: QT.esNota(q) ? 'nota' : 'presupuesto', request_id: q.request_id, numero: q.numero, cliente_nombre: q.cliente_nombre, titulo: q.titulo,
            registro: QT.registroEstado(q),
            estado: q.estado, caducado: QT.isExpired(q), created_at: q.created_at, sent_at: q.sent_at, responded_at: q.responded_at,
            total: QT.totals(q).total, lineas: Array.isArray(q.partidas) ? q.partidas.length : 0,
          })),
        });
      }

      case 'get': {
        const q = await loadQuote(slug, body.id);
        if (!q) return RQ.json(404, { error: 'Presupuesto no encontrado' });
        return RQ.json(200, { ai: await aiOn(), kit: kitInfo(card, lang), fiscal: card.datos_fiscales || null, quote: shape(q, card) });
      }

      case 'create': {
        // Una petición siempre se contesta con un presupuesto.
        const nota = body.tipo === 'nota' && !body.request_id;
        const row = {
          card_slug: slug,
          public_token: QT.newPublicToken(),
          idioma: lang,
          partidas: [],
          notas: nota ? null : QT.STR[lang].notaDefecto,
        };
        if (nota) Object.assign(row, { tipo: 'nota', fecha_trabajo: QT.todayMadrid() });
        let ai = { ok: false, reason: 'skip' };
        const configurada = AI.isAiConfigured() || !!deps.draft;
        const pideIa = (fotos, datos) => {
          const rlAi = checkRateLimit(event, { bucket: 'quote-ai', limit: 15, windowMs: 10 * 60 * 1000 });
          if (rlAi.limited) return { ok: false, reason: 'limit', texto: LIM.texto('otro', lang) };
          return conIa({ slug, tipo: 'borrador', fotos, lang, configurada }, async () => draft(Object.assign({
            oficio: card.specialty_custom || card.tagline, zona: card.zona, idioma: row.idioma,
          }, await datos())));
        };
        const kit = KIT.kitStatus(card);
        const gate = () => (kit.can_create ? null : RQ.json(402, { error: 'kit_required', kit: kitInfo(card, lang) }));
        if (!body.request_id) {
          const g = gate(); if (g) return g;
          // Presupuesto que empieza el autónomo, sin petición previa.
          const own = parseOwnStart(body);
          if (own.error) return RQ.json(400, { error: own.error[lang] });
          Object.assign(row, own.cliente);
          if (own.trabajo) row.titulo = own.trabajo.slice(0, 120);
          if (body.ai === true && (own.trabajo || own.fotos.length)) {
            ai = await pideIa(own.fotos.length, () => ({ origen: 'dictado', images: own.fotos, texto: own.trabajo, tipo: nota ? 'nota' : 'presupuesto' }));
            if (ai.ok) {
              row.partidas = ai.partidas;
              row.titulo = ai.titulo || row.titulo || null;
              if (ai.iva !== undefined) row.iva = ai.iva;
              // Lo escrito en el formulario manda sobre lo dictado.
              Object.entries(ai.cliente || {}).forEach(([k, v]) => { if (v && !row[k]) row[k] = v; });
              row.ia = { model: ai.model, dudas: ai.dudas, ms: ai.ms };
            }
          }
        }
        if (body.request_id) {
          // Si ya hay un presupuesto de esa petición, se abre ese (doble toque).
          const { data: existing } = await liveForRequest(slug, body.request_id);
          if (existing) return RQ.json(200, { ai: await aiOn(), kit: kitInfo(card, lang), quote: shape(existing, card), reused: true });

          const g = gate(); if (g) return g;
          const { data: req } = await db.from('quote_requests')
            .select('id, nombre, telefono, direccion, texto, urgencia, fotos, idioma')
            .eq('id', body.request_id).eq('card_slug', slug).maybeSingle();
          if (!req) return RQ.json(404, { error: 'Petición no encontrada' });
          Object.assign(row, {
            request_id: req.id,
            cliente_nombre: req.nombre || null,
            cliente_telefono: req.telefono || null,
            cliente_direccion: req.direccion || null,
            idioma: req.idioma === 'ca' ? 'ca' : 'es',
          });
          if (body.ai === true) {
            const fotos = (req.fotos || []).slice(0, RQ.MAX_FOTOS);
            ai = await pideIa(fotos.length, async () => ({
              origen: 'cliente', images: configurada ? await loadImages(db, RQ.BUCKET, fotos) : [],
              texto: req.texto, urgencia: req.urgencia, direccion: req.direccion,
            }));
            if (ai.ok) {
              row.partidas = ai.partidas;
              row.titulo = ai.titulo || null;
              row.ia = { model: ai.model, dudas: ai.dudas, ms: ai.ms };
            }
          }
        }
        // Sin Kit, se reserva uno de los gratis antes de guardar; si no se llega
        // a guardar, se devuelve. Borrar después un presupuesto no lo devuelve.
        const counts = !kit.active && card.kit_free_used !== undefined;
        if (counts) {
          const r = await addFreeUsed(card, 1);
          if (r === 'full') return RQ.json(402, { error: 'kit_required', kit: kitInfo(card, lang) });
          if (r !== 'ok') return RQ.json(500, { error: 'No se ha podido crear el presupuesto' });
        }
        const { data, error, repetida } = await insertQuote(row, slug);
        if ((error || repetida) && counts) await addFreeUsed(card, -1);
        if (repetida) {
          const { data: existing } = await liveForRequest(slug, row.request_id);
          if (!existing) return RQ.json(500, { error: 'No se ha podido crear el presupuesto' });
          return RQ.json(200, { ai: await aiOn(), kit: kitInfo(card, lang), quote: shape(existing, card), reused: true });
        }
        if (error && nota && NO_056.test(error.message || '')) return RQ.json(503, { error: lang === 'ca' ? 'La factura encara no està disponible.' : 'La factura aún no está disponible.' });
        if (error) return RQ.json(500, { error: 'No se ha podido crear el presupuesto' });
        return RQ.json(200, { ai: await aiOn(), ai_result: ai.ok ? 'ok' : ai.reason, ai_texto: ai.texto, kit: kitInfo(card, lang), quote: shape(data, card) });
      }

      case 'update': {
        const q = await loadQuote(slug, body.id);
        if (!q) return RQ.json(404, { error: 'Presupuesto no encontrado' });
        if (q.estado === 'anulado') return anulado();
        if (QT.isLocked(q) && QT.esNota(q)) return RQ.json(409, { error: lang === 'ca' ? 'Aquesta proforma ja té les dades per a la gestoria i no es pot canviar. Fes-ne una de nova.' : 'Esta proforma ya tiene los datos para la gestoría y no se puede cambiar. Haz una nueva.' });
        if (QT.isLocked(q)) return RQ.json(409, { error: 'Este presupuesto ya está aceptado y no se puede cambiar. Haz uno nuevo.' });
        const patch = QT.sanitizePatch(body.patch);
        if (!QT.esNota(q)) delete patch.fecha_trabajo;
        patch.updated_at = new Date().toISOString();
        // El cliente puede aceptar justo entre la lectura y el UPDATE.
        const { data, error } = await withQF(f => db.from('quotes').update(patch).eq('id', q.id).eq('card_slug', slug).in('estado', ['borrador', 'enviado', 'visto', 'rechazado']).select(f).maybeSingle());
        if (error) return RQ.json(500, { error: 'No se ha podido guardar' });
        if (!data) return RQ.json(409, { error: 'Tu cliente acaba de aceptar este presupuesto y ya no se puede cambiar. Recarga la página.' });
        return RQ.json(200, { quote: shape(data, card) });
      }

      case 'sent': {
        const q = await loadQuote(slug, body.id);
        if (!q) return RQ.json(404, { error: 'Presupuesto no encontrado' });
        if (q.estado === 'anulado') return anulado();
        if (!(q.partidas || []).length) return RQ.json(400, { error: 'Añade al menos una línea antes de enviarlo.' });
        const now = new Date().toISOString();
        // Al reenviar uno caducado, la validez vuelve a contar desde hoy.
        const patch = { sent_at: q.sent_at && !QT.isExpired(q) ? q.sent_at : now, updated_at: now };
        // Si dijo «ahora no» y se le manda otra vez (con otro precio, por
        // ejemplo), vuelve a estar pendiente de respuesta.
        if (['borrador', 'rechazado'].includes(q.estado)) patch.estado = 'enviado';
        // Mismo estado que se ha leído: si el cliente acepta a la vez, no se pisa.
        const { data, error } = await withQF(f => db.from('quotes').update(patch).eq('id', q.id).eq('card_slug', slug).eq('estado', q.estado).select(f).maybeSingle());
        if (!error && !data) return RQ.json(409, { error: lang === 'ca' ? 'El client acaba de respondre. Recarrega la pàgina.' : 'El cliente acaba de responder. Recarga la página.' });
        if (error || !data) return RQ.json(500, { error: 'No se ha podido marcar como enviado' });
        if (q.request_id) {
          await db.from('quote_requests').update({ estado: 'respondida', updated_at: now })
            .eq('id', q.request_id).eq('card_slug', slug).in('estado', ['nueva', 'vista']);
        }
        return RQ.json(200, { quote: shape(data, card) });
      }

      case 'materials': {
        // Una foto por llamada: el editor las manda de una en una.
        const foto = parseOwnStart({ fotos: [body.foto] });
        if (foto.error) return RQ.json(400, { error: foto.error[lang] });
        const rlMat = checkRateLimit(event, { bucket: 'quote-materials', limit: 30, windowMs: 10 * 60 * 1000 });
        if (rlMat.limited) return rateLimitResponse(rlMat.retryAfter);
        const { uso, sin_coste: _s, texto, ...r } = await conIa({ slug, tipo: 'foto', fotos: 1, lang, configurada: AI.isAiConfigured() || !!deps.readDelivery },
          () => readDelivery({ image: foto.fotos[0], idioma: lang }));
        return RQ.json(200, texto ? { ok: false, reason: r.reason, error: texto } : r);
      }

      case 'registry': {
        const { data, error } = await withQF(f => db.from('quotes').select(f).eq('card_slug', slug).order('created_at', { ascending: false }).limit(REG.MAX_ROWS));
        if (error) return RQ.json(500, { error: 'No se ha podido cargar el registro' });
        return RQ.json(200, { rows: REG.buildRows(data || []) });
      }

      case 'registry_mark': {
        const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter(i => typeof i === 'string' && i))].slice(0, 200) : [];
        if (!ids.length || !QT.REGISTRO.includes(body.estado)) return RQ.json(400, { error: 'Parámetros inválidos' });
        const { data, error } = await withQF(f => db.from('quotes').select(f).eq('card_slug', slug).in('id', ids));
        if (error) return RQ.json(500, { error: 'No se ha podido guardar' });
        const rows = (data || []).filter(QT.canInvoice);
        if (rows.length !== ids.length) return RQ.json(409, { error: lang === 'ca' ? 'Alguna feina encara no es pot passar a la gestoria. Envia-la primer al client.' : 'Algún trabajo aún no se puede pasar a la gestoría. Envíalo primero al cliente.' });
        const now = new Date();
        const results = await Promise.all(rows.map(q => db.from('quotes')
          .update({ factura: QT.setRegistroEstado(q, body.estado, body.numero, now), updated_at: now.toISOString() })
          .eq('id', q.id).eq('card_slug', slug)));
        if (results.some(r => r && r.error)) return RQ.json(500, { error: 'No se ha podido guardar' });
        return RQ.json(200, { ok: true });
      }

      case 'delete': {
        const q = await loadQuote(slug, body.id);
        if (!q) return RQ.json(404, { error: 'Presupuesto no encontrado' });
        // El cliente ya puede tenerlo, y su número no se puede repetir.
        const enviado = () => RQ.json(409, { error: lang === 'ca' ? 'Ja s’ha enviat i no es pot esborrar. El pots anul·lar.' : 'Ya se ha enviado y no se puede borrar. Puedes anularlo.' });
        if (q.estado !== 'borrador') return enviado();
        const { data: gone, error } = await db.from('quotes').delete().eq('id', q.id).eq('card_slug', slug).eq('estado', 'borrador').select('id');
        if (error) return RQ.json(500, { error: 'No se ha podido borrar' });
        if (!(gone || []).length) return enviado();
        return RQ.json(200, { ok: true });
      }

      case 'void': {
        const q = await loadQuote(slug, body.id);
        if (!q) return RQ.json(404, { error: 'Presupuesto no encontrado' });
        if (q.estado === 'anulado') return RQ.json(200, { quote: shape(q, card) });
        if (!QT.canVoid(q)) return RQ.json(409, { error: q.estado === 'borrador'
          ? (lang === 'ca' ? 'Encara no s’ha enviat: el pots esborrar.' : 'Aún no se ha enviado: puedes borrarlo.')
          : (lang === 'ca' ? 'Aquesta feina ja és a la gestoria i no es pot anul·lar. Torna-la a «Per facturar» abans.' : 'Este trabajo ya está en la gestoría y no se puede anular. Vuelve a ponerlo «Por facturar» antes.') });
        const respondido = () => RQ.json(409, { error: lang === 'ca' ? 'El client acaba de respondre. Recarrega la pàgina.' : 'El cliente acaba de responder. Recarga la página.' });
        // Pestaña vieja: no se anula un trabajo aceptado sin saber que lo está.
        if (q.estado === 'aceptado' && body.desde !== 'aceptado') return respondido();
        const now = new Date().toISOString();
        // Mismo estado que se ha leído: si el cliente responde a la vez, no se pisa.
        const { data, error } = await withQF(f => db.from('quotes').update({ estado: 'anulado', estado_previo: q.estado, anulado_at: now, updated_at: now })
          .eq('id', q.id).eq('card_slug', slug).eq('estado', q.estado).select(f).maybeSingle());
        if (error) return RQ.json(500, { error: 'No se ha podido anular' });
        if (!data) return respondido();
        return RQ.json(200, { quote: shape(data, card) });
      }

      case 'invoice': {
        const q = await loadQuote(slug, body.id);
        if (!q) return RQ.json(404, { error: 'Presupuesto no encontrado' });
        if (QT.esNota(q) && !QT.canInvoice(q)) return RQ.json(409, { error: lang === 'ca' ? 'Envia primer la proforma al client.' : 'Envía primero la proforma al cliente.' });
        if (!QT.canInvoice(q)) return RQ.json(409, { error: lang === 'ca' ? 'La factura proforma es prepara des d’un pressupost acceptat.' : 'La factura proforma se prepara desde un presupuesto aceptado.' });
        if (!(q.partidas || []).length) return RQ.json(400, { error: lang === 'ca' ? 'No hi ha cap línia.' : 'No hay ninguna línea.' });
        const f = IP.sanitizeFiscal(body.fiscal);
        if (f.error) return RQ.json(400, { error: IP.ERRORS[lang][f.error], field: f.error });
        const fa = IP.sanitizeFactura(body.factura);
        if (fa.error) return RQ.json(400, { error: IP.ERRORS[lang][fa.error], field: fa.error });
        // El emisor va también dentro: el PDF sale de aquí aunque luego cambie.
        const factura = Object.assign({}, q.factura || {}, fa.factura, { emisor: f.fiscal, generated_at: new Date().toISOString() });
        const { error } = await db.from('quotes').update({ factura }).eq('id', q.id).eq('card_slug', slug);
        if (error) {
          if (/factura/.test(error.message || '')) return RQ.json(503, { error: lang === 'ca' ? 'La factura proforma encara no està disponible.' : 'La factura proforma aún no está disponible.' });
          return RQ.json(500, { error: 'No se ha podido guardar' });
        }
        // Se recuerdan sus datos fiscales para la próxima. Best-effort: si
        // falla, la proforma ya está guardada y el PDF sale igual.
        await db.from('cards').update({ datos_fiscales: f.fiscal }).eq('slug', slug).then(() => {}, () => {});
        return RQ.json(200, { fiscal: f.fiscal, factura, totales: IP.invoiceTotals(q, factura.irpf) });
      }

      default:
        return RQ.json(400, { error: 'Acción desconocida' });
    }
  };
}

exports.handler = makeHandler(supabase, { emailClient: process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null });
exports.makeHandler = makeHandler;
exports.parseOwnStart = parseOwnStart;
