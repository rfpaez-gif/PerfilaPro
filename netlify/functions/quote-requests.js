// «Peticiones de presupuesto» · endpoint del AUTÓNOMO (Fase 1 del Kit).
//
// GET  /api/quote-requests?slug=&token=   → sus peticiones de los últimos
//      60 días (no descartadas), con URLs firmadas de 1 h para las fotos.
//      Las que estaban «nueva» pasan a «vista».
// POST /api/quote-requests {slug, token, id, action}
//      action: 'respondida' | 'nueva' | 'descartada'. Al descartar, las
//      fotos se borran en el momento (minimización).
//
// Auth: slug + edit_token, mismo mecanismo y caducidad que edit-card.
// Gate: QUOTE_REQUESTS_ACTIVE=1 (410 si no).

const { createClient } = require('@supabase/supabase-js');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');
const Q = require('./lib/quote-requests');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const SIGNED_TTL = 60 * 60;
const ACTIONS = ['respondida', 'nueva', 'descartada'];

function makeHandler(db) {
  async function auth(slug, token) {
    if (!slug || !token) return { status: 400, error: 'Parámetros inválidos' };
    const { data: card, error } = await db
      .from('cards')
      .select('slug, nombre, edit_token_expires_at')
      .eq('slug', slug)
      .eq('edit_token', token)
      .in('status', ['active', 'free'])
      .is('deleted_at', null)
      .single();
    if (error || !card) return { status: 401, error: 'Enlace inválido o expirado' };
    if (card.edit_token_expires_at && new Date(card.edit_token_expires_at) < new Date()) {
      return { status: 401, error: 'El enlace de edición ha expirado. Solicita uno nuevo.' };
    }
    return { card };
  }

  return async (event) => {
    if (!Q.isQuoteActive()) return Q.json(410, { error: 'No disponible' });

    const rl = checkRateLimit(event, { bucket: 'quote-requests', limit: 120, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);

    if (event.httpMethod === 'GET') {
      const { slug, token } = event.queryStringParameters || {};
      const a = await auth(slug, token);
      if (a.error) return Q.json(a.status, { error: a.error });

      const { data: rows, error } = await db
        .from('quote_requests')
        .select('id, nombre, telefono, direccion, texto, urgencia, fotos, idioma, estado, created_at')
        .eq('card_slug', slug)
        .neq('estado', 'descartada')
        .gte('created_at', Q.retentionCutoff())
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) return Q.json(500, { error: 'No se han podido cargar las peticiones' });

      const list = rows || [];
      const paths = list.flatMap(r => Array.isArray(r.fotos) ? r.fotos : []);
      const signed = {};
      if (paths.length) {
        const { data: urls } = await db.storage.from(Q.BUCKET).createSignedUrls(paths, SIGNED_TTL);
        (urls || []).forEach(u => { if (u && u.path && u.signedUrl) signed[u.path] = u.signedUrl; });
      }

      const nuevas = list.filter(r => r.estado === 'nueva').map(r => r.id);
      if (nuevas.length) {
        await db.from('quote_requests').update({ estado: 'vista', updated_at: new Date().toISOString() }).in('id', nuevas).eq('card_slug', slug);
      }

      // Presupuesto ya hecho para cada petición (Fase 2a · migración 052).
      // Defensivo: sin la tabla quotes, la lista sale igual que antes.
      const quoteByReq = {};
      if (list.length) {
        try {
          const { data: qs } = await db.from('quotes').select('id, request_id, estado').eq('card_slug', slug).in('request_id', list.map(r => r.id)).neq('estado', 'anulado');
          (qs || []).forEach(x => { if (x.request_id && !quoteByReq[x.request_id]) quoteByReq[x.request_id] = x; });
        } catch (_) { /* sin presupuestos */ }
      }

      return Q.json(200, {
        retention_days: Q.RETENTION_DAYS,
        requests: list.map(r => ({
          id: r.id,
          nombre: r.nombre,
          telefono: r.telefono,
          direccion: r.direccion,
          texto: r.texto,
          urgencia: r.urgencia,
          idioma: r.idioma,
          estado: r.estado,
          nueva: r.estado === 'nueva',
          created_at: r.created_at,
          fotos: (Array.isArray(r.fotos) ? r.fotos : []).map(p => signed[p]).filter(Boolean),
          wa_text: Q.waReplyText({ cliente: r.nombre, autonomo: a.card.nombre, idioma: r.idioma }),
          quote_id: quoteByReq[r.id] ? quoteByReq[r.id].id : null,
          quote_estado: quoteByReq[r.id] ? quoteByReq[r.id].estado : null,
        })),
      });
    }

    if (event.httpMethod !== 'POST') return Q.json(405, { error: 'Method Not Allowed' });

    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return Q.json(400, { error: 'JSON inválido' }); }
    const { slug, token, id, action } = body;
    const a = await auth(slug, token);
    if (a.error) return Q.json(a.status, { error: a.error });
    if (!id || !ACTIONS.includes(action)) return Q.json(400, { error: 'Acción no válida' });

    const { data: reqRow } = await db.from('quote_requests').select('id, fotos').eq('id', id).eq('card_slug', slug).maybeSingle();
    if (!reqRow) return Q.json(404, { error: 'Petición no encontrada' });

    const patch = { estado: action, updated_at: new Date().toISOString() };
    if (action === 'descartada') {
      const paths = Array.isArray(reqRow.fotos) ? reqRow.fotos : [];
      if (paths.length) {
        const { error: rmErr } = await db.storage.from(Q.BUCKET).remove(paths);
        if (rmErr) console.error('quote-requests: no se pudieron borrar las fotos:', rmErr.message);
        else patch.fotos = [];
      }
    }
    const { error: upErr } = await db.from('quote_requests').update(patch).eq('id', id).eq('card_slug', slug);
    if (upErr) return Q.json(500, { error: 'No se ha podido guardar' });
    return Q.json(200, { ok: true, estado: action });
  };
}

exports.handler = makeHandler(supabase);
exports.makeHandler = makeHandler;
