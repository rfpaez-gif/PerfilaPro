// Kit del Autónomo · Fase 2a · presupuestos · endpoint del AUTÓNOMO.
//
// POST /api/quotes {slug, token, action, ...}
//   list                          → sus presupuestos (resumen)
//   get      {id}                 → uno completo, con totales y enlace público
//   create   {request_id?, ai?}   → nuevo borrador; desde una petición copia el
//                                    cliente y, con ai:true, pide a la IA las
//                                    líneas a partir de sus fotos y su texto
//   update   {id, patch}          → guarda cambios (no en aceptados)
//   sent     {id}                 → lo marca enviado y la petición, respondida
//   delete   {id}
//
// Acceso (migración 053, lib/kit): los 5 primeros presupuestos son gratis;
// después, create devuelve 402 si la tarjeta no tiene el Kit. Lo ya creado
// se puede seguir editando y enviando.
//
// Auth: slug + edit_token (mismo mecanismo que edit-card).
// Gate: QUOTE_REQUESTS_ACTIVE=1 (el Kit entero). IA: ANTHROPIC_API_KEY.

const { createClient } = require('@supabase/supabase-js');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');
const RQ = require('./lib/quote-requests');
const QT = require('./lib/quotes');
const AI = require('./lib/quote-ai');
const KIT = require('./lib/kit');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const CARD_FIELDS = 'slug, nombre, tagline, specialty_custom, zona, idioma, whatsapp, edit_token_expires_at, kit_until, kit_source, kit_free_used';
const CARD_FIELDS_LEGACY = 'slug, nombre, tagline, specialty_custom, zona, idioma, whatsapp, edit_token_expires_at';
const QUOTE_FIELDS = 'id, card_slug, request_id, numero, public_token, cliente_nombre, cliente_telefono, cliente_direccion, titulo, partidas, iva, notas, validez_dias, estado, ia, idioma, sent_at, viewed_at, responded_at, respuesta_nota, created_at, updated_at';
const LOCKED = ['aceptado'];

const siteUrl = () => process.env.SITE_URL || process.env.URL || 'https://perfilapro.es';

function shape(q, card) {
  const url = QT.publicUrl(siteUrl(), q.public_token);
  return Object.assign({}, q, {
    partidas: Array.isArray(q.partidas) ? q.partidas : [],
    totales: QT.totals(q),
    public_url: url,
    wa_text: QT.waSendText({ card, quote: q, url }),
  });
}

function kitInfo(card, lang) {
  return Object.assign(KIT.kitStatus(card), { price: KIT.PRICE[lang] || KIT.PRICE.es, contact: KIT.CONTACT_EMAIL, nombre: card.nombre || '' });
}

function makeHandler(db, deps = {}) {
  const draft = deps.draft || AI.draftFromRequest;
  const loadImages = deps.loadImages || AI.loadImages;

  async function auth(slug, token) {
    if (!slug || !token) return { status: 400, error: 'Parámetros inválidos' };
    const q = (fields) => db.from('cards').select(fields).eq('slug', slug).eq('edit_token', token)
      .in('status', ['active', 'free']).is('deleted_at', null).single();
    let { data: card, error } = await q(CARD_FIELDS);
    // Si la 053 aún no está aplicada, no dejamos a nadie fuera: sin columnas
    // del Kit, todos tienen la cuota gratis entera.
    if (error && /kit_/.test(error.message || '')) ({ data: card, error } = await q(CARD_FIELDS_LEGACY));
    if (error || !card) return { status: 401, error: 'Enlace inválido o expirado' };
    if (card.edit_token_expires_at && new Date(card.edit_token_expires_at) < new Date()) {
      return { status: 401, error: 'El enlace de edición ha expirado. Solicita uno nuevo.' };
    }
    return { card };
  }

  async function loadQuote(slug, id) {
    if (!id || typeof id !== 'string') return null;
    const { data } = await db.from('quotes').select(QUOTE_FIELDS).eq('id', id).eq('card_slug', slug).maybeSingle();
    return data || null;
  }

  async function insertQuote(row, slug) {
    for (let i = 0; i < 2; i++) {
      row.numero = await QT.nextNumero(db, slug);
      const { data, error } = await db.from('quotes').insert(row).select(QUOTE_FIELDS).single();
      if (!error) return { data };
      if (!/duplicate|unique/i.test(error.message || '')) return { error };
    }
    return { error: { message: 'numero' } };
  }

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

    switch (body.action) {
      case 'list': {
        const { data, error } = await db.from('quotes')
          .select('id, request_id, numero, cliente_nombre, titulo, partidas, iva, estado, created_at, sent_at, responded_at')
          .eq('card_slug', slug).order('created_at', { ascending: false }).limit(100);
        if (error) return RQ.json(500, { error: 'No se han podido cargar los presupuestos' });
        return RQ.json(200, {
          ai: AI.isAiConfigured(),
          kit: kitInfo(card, lang),
          quotes: (data || []).map(q => ({
            id: q.id, request_id: q.request_id, numero: q.numero, cliente_nombre: q.cliente_nombre, titulo: q.titulo,
            estado: q.estado, created_at: q.created_at, sent_at: q.sent_at, responded_at: q.responded_at,
            total: QT.totals(q).total, lineas: Array.isArray(q.partidas) ? q.partidas.length : 0,
          })),
        });
      }

      case 'get': {
        const q = await loadQuote(slug, body.id);
        if (!q) return RQ.json(404, { error: 'Presupuesto no encontrado' });
        return RQ.json(200, { ai: AI.isAiConfigured(), kit: kitInfo(card, lang), quote: shape(q, card) });
      }

      case 'create': {
        const row = {
          card_slug: slug,
          public_token: QT.newPublicToken(),
          idioma: lang,
          partidas: [],
          notas: QT.STR[lang].notaDefecto,
        };
        let ai = { ok: false, reason: 'skip' };
        const kit = KIT.kitStatus(card);
        const gate = () => (kit.can_create ? null : RQ.json(402, { error: 'kit_required', kit: kitInfo(card, lang) }));
        if (!body.request_id) { const g = gate(); if (g) return g; }
        if (body.request_id) {
          // Si ya hay un presupuesto de esa petición, se abre ese (doble toque).
          const { data: existing } = await db.from('quotes').select(QUOTE_FIELDS)
            .eq('card_slug', slug).eq('request_id', body.request_id).order('created_at', { ascending: false }).limit(1).maybeSingle();
          if (existing) return RQ.json(200, { ai: AI.isAiConfigured(), kit: kitInfo(card, lang), quote: shape(existing, card), reused: true });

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
            const rlAi = checkRateLimit(event, { bucket: 'quote-ai', limit: 15, windowMs: 10 * 60 * 1000 });
            if (!rlAi.limited) {
              const images = AI.isAiConfigured() || deps.draft ? await loadImages(db, RQ.BUCKET, req.fotos) : [];
              ai = await draft({
                images, texto: req.texto, urgencia: req.urgencia, direccion: req.direccion,
                oficio: card.specialty_custom || card.tagline, zona: card.zona, idioma: row.idioma,
              });
            } else {
              ai = { ok: false, reason: 'limit' };
            }
            if (ai.ok) {
              row.partidas = ai.partidas;
              row.titulo = ai.titulo || null;
              row.ia = { model: ai.model, dudas: ai.dudas, ms: ai.ms };
            }
          }
        }
        const { data, error } = await insertQuote(row, slug);
        if (error) return RQ.json(500, { error: 'No se ha podido crear el presupuesto' });
        // Sin Kit, gasta uno de los gratis. Solo sube: borrar no lo devuelve.
        if (!kit.active) {
          card.kit_free_used = (Number(card.kit_free_used) || 0) + 1;
          await db.from('cards').update({ kit_free_used: card.kit_free_used }).eq('slug', slug);
        }
        return RQ.json(200, { ai: AI.isAiConfigured(), ai_result: ai.ok ? 'ok' : ai.reason, kit: kitInfo(card, lang), quote: shape(data, card) });
      }

      case 'update': {
        const q = await loadQuote(slug, body.id);
        if (!q) return RQ.json(404, { error: 'Presupuesto no encontrado' });
        if (LOCKED.includes(q.estado)) return RQ.json(409, { error: 'Este presupuesto ya está aceptado y no se puede cambiar. Haz uno nuevo.' });
        const patch = QT.sanitizePatch(body.patch);
        patch.updated_at = new Date().toISOString();
        const { data, error } = await db.from('quotes').update(patch).eq('id', q.id).eq('card_slug', slug).select(QUOTE_FIELDS).single();
        if (error || !data) return RQ.json(500, { error: 'No se ha podido guardar' });
        return RQ.json(200, { quote: shape(data, card) });
      }

      case 'sent': {
        const q = await loadQuote(slug, body.id);
        if (!q) return RQ.json(404, { error: 'Presupuesto no encontrado' });
        if (!(q.partidas || []).length) return RQ.json(400, { error: 'Añade al menos una línea antes de enviarlo.' });
        const now = new Date().toISOString();
        const patch = { sent_at: q.sent_at || now, updated_at: now };
        if (q.estado === 'borrador') patch.estado = 'enviado';
        const { data, error } = await db.from('quotes').update(patch).eq('id', q.id).eq('card_slug', slug).select(QUOTE_FIELDS).single();
        if (error || !data) return RQ.json(500, { error: 'No se ha podido marcar como enviado' });
        if (q.request_id) {
          await db.from('quote_requests').update({ estado: 'respondida', updated_at: now })
            .eq('id', q.request_id).eq('card_slug', slug).in('estado', ['nueva', 'vista']);
        }
        return RQ.json(200, { quote: shape(data, card) });
      }

      case 'delete': {
        const q = await loadQuote(slug, body.id);
        if (!q) return RQ.json(404, { error: 'Presupuesto no encontrado' });
        const { error } = await db.from('quotes').delete().eq('id', q.id).eq('card_slug', slug);
        if (error) return RQ.json(500, { error: 'No se ha podido borrar' });
        return RQ.json(200, { ok: true });
      }

      default:
        return RQ.json(400, { error: 'Acción desconocida' });
    }
  };
}

exports.handler = makeHandler(supabase);
exports.makeHandler = makeHandler;
