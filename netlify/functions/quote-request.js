// «Pedir presupuesto con fotos» · endpoint PÚBLICO (Fase 1 del Kit).
//
// GET  /api/quote-request?slug=...   → datos mínimos del autónomo para
//      pintar el formulario (nombre, oficio, zona, foto) o 404 si esa
//      mini web no acepta peticiones.
// POST /api/quote-request             → crea la petición: sube las fotos
//      al bucket privado QuoteRequests, inserta la fila y avisa al
//      autónomo por email. Honeypot `website` + rate limit por IP.
//
// Gate: QUOTE_REQUESTS_ACTIVE=1. Sin él, 410 y el botón no se pinta.

const crypto = require('crypto');
const { siteUrlFor } = require('./lib/site-url');
const { createClient } = require('@supabase/supabase-js');
const { Resend } = require('resend');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');
const Q = require('./lib/quote-requests');
const { capture } = require('./lib/posthog-server');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const CARD_FIELDS = 'slug, nombre, tagline, zona, foto_url, idioma, email, status, deleted_at, public_card, card_kind, organization_id, edit_token, edit_token_expires_at';

function makeHandler(db, emailClient, { track = capture, newId = () => crypto.randomUUID() } = {}) {
  async function loadCard(slug) {
    const { data } = await db.from('cards').select(CARD_FIELDS).eq('slug', slug).is('deleted_at', null).maybeSingle();
    return data && Q.cardAcceptsQuotes(data) ? data : null;
  }

  return async (event) => {
    if (!Q.isQuoteActive()) return Q.json(410, { error: 'No disponible' });

    if (event.httpMethod === 'GET') {
      const slug = String((event.queryStringParameters || {}).slug || '').toLowerCase().trim();
      if (!/^[a-z0-9-]{1,80}$/.test(slug)) return Q.json(400, { error: 'Parámetros inválidos' });
      const card = await loadCard(slug);
      if (!card) return Q.json(404, { error: 'Este profesional no recibe peticiones por aquí.' });
      return Q.json(200, {
        slug: card.slug,
        nombre: card.nombre,
        oficio: card.tagline || '',
        zona: card.zona || '',
        foto_url: card.foto_url || null,
        idioma: card.idioma === 'ca' ? 'ca' : 'es',
        max_fotos: Q.MAX_FOTOS,
      });
    }

    if (event.httpMethod !== 'POST') return Q.json(405, { error: 'Method Not Allowed' });

    const rl = checkRateLimit(event, { bucket: 'quote-request', limit: 5, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);

    let body;
    try { body = JSON.parse(event.body || '{}'); } catch { return Q.json(400, { error: 'JSON inválido' }); }

    const slug = String(body.slug || '').toLowerCase().trim();
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) return Q.json(400, { error: 'Parámetros inválidos' });

    const v = Q.validateQuoteRequest(body);
    // Honeypot relleno: respondemos como si todo fuera bien y no guardamos nada.
    if (v.spam) return Q.json(200, { ok: true });
    if (v.error) return Q.json(400, { error: v.error });
    const req = v.value;

    const card = await loadCard(slug);
    if (!card) return Q.json(404, { error: 'Este profesional no recibe peticiones por aquí.' });

    const id = newId();
    const paths = [];
    for (let n = 0; n < req.fotos.length; n++) {
      const f = req.fotos[n];
      const path = Q.fotoPath(slug, id, n, f.ext);
      const { error } = await db.storage.from(Q.BUCKET).upload(path, f.buffer, { contentType: f.contentType, upsert: false });
      if (error) {
        console.error('quote-request: subida de foto fallida:', error.message);
        if (paths.length) await db.storage.from(Q.BUCKET).remove(paths).catch(() => {});
        return Q.json(500, { error: req.idioma === 'ca' ? 'No s’han pogut pujar les fotos. Torna-ho a provar.' : 'No se han podido subir las fotos. Vuelve a probar.' });
      }
      paths.push(path);
    }

    const row = {
      id,
      card_slug: slug,
      nombre: req.nombre,
      telefono: req.telefono,
      direccion: req.direccion,
      texto: req.texto,
      urgencia: req.urgencia,
      fotos: paths,
      idioma: req.idioma,
      estado: 'nueva',
      info_ack_at: new Date().toISOString(),
    };
    const { error: insErr } = await db.from('quote_requests').insert(row);
    if (insErr) {
      console.error('quote-request: insert fallido:', insErr.message);
      if (paths.length) await db.storage.from(Q.BUCKET).remove(paths).catch(() => {});
      return Q.json(500, { error: req.idioma === 'ca' ? 'No s’ha pogut enviar. Torna-ho a provar.' : 'No se ha podido enviar. Vuelve a probar.' });
    }

    // Aviso al autónomo: best-effort. Si falla, la petición ya está en su
    // editor; no hacemos fallar el envío del cliente por un email.
    if (emailClient) {
      try {
        const siteUrl = siteUrlFor(event);
        const { subject, html } = Q.buildQuoteNotifyEmail({ card, req: row, editUrl: Q.editUrlFor(await Q.ensureEditToken(db, card), siteUrl) });
        await emailClient.emails.send({ from: 'PerfilaPro <hola@perfilapro.es>', to: card.email, subject, html });
      } catch (err) {
        console.error('quote-request: email al autónomo fallido:', err.message);
      }
    }

    Promise.resolve().then(() => track(slug, 'quote_request_created', { fotos: paths.length, urgencia: req.urgencia, idioma: req.idioma })).catch(() => {});

    return Q.json(200, { ok: true });
  };
}

exports.handler = makeHandler(supabase, resend);
exports.makeHandler = makeHandler;
