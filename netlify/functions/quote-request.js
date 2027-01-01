// «Pedir presupuesto con fotos» · endpoint PÚBLICO (Fase 1 del Kit).
//
// GET  /api/quote-request?slug=...   → datos mínimos del autónomo para
//      pintar el formulario (nombre, oficio, zona, servicios, foto) o 404 si
//      esa mini web no acepta peticiones. Los demo-* lo abren como ejemplo:
//      la página no envía y el POST les responde 404.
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
const { founderEmails } = require('./lib/founder');
const { CONTACT_EMAIL } = require('./lib/kit');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

// Topes por día (hora de España), contados en la base (migración 061): no
// dependen de la IP. Al pasar el de correos, la petición se guarda igual y el
// autónomo la ve en su editor. 50 = la mitad del cupo diario de Resend, para
// que siempre queden correos para altas y enlaces de acceso.
const MAX_PETICIONES_DIA = 20;
const MAX_CORREOS_DIA = 50;

const CARD_FIELDS = 'slug, nombre, tagline, zona, servicios, foto_url, idioma, email, status, deleted_at, public_card, card_kind, organization_id, edit_token, edit_token_expires_at';

function makeHandler(db, emailClient, { track = capture, newId = () => crypto.randomUUID() } = {}) {
  async function loadCard(slug, { ejemplos = false } = {}) {
    const { data } = await db.from('cards').select(CARD_FIELDS).eq('slug', slug).is('deleted_at', null).maybeSingle();
    return data && (Q.cardAcceptsQuotes(data) || (ejemplos && Q.isExampleCard(data))) ? data : null;
  }

  // Número que toca hoy, o 0 si ya se ha llegado. Si la base falla, se deja pasar.
  async function contar(clave, max) {
    try {
      const { data, error } = await db.rpc('contar', { p_clave: clave, p_max: max });
      if (error) throw new Error(error.message);
      return data;
    } catch (err) { console.error('quote-request: contador:', err.message); return null; }
  }

  return async (event) => {
    if (!Q.isQuoteActive()) return Q.json(410, { error: 'No disponible' });

    if (event.httpMethod === 'GET') {
      const slug = String((event.queryStringParameters || {}).slug || '').toLowerCase().trim();
      if (!/^[a-z0-9-]{1,80}$/.test(slug)) return Q.json(400, { error: 'Parámetros inválidos' });
      // Los ejemplos abren el formulario, pero el POST de abajo no los acepta.
      const card = await loadCard(slug, { ejemplos: true });
      if (!card) return Q.json(404, { error: 'Este profesional no recibe peticiones por aquí.' });
      return Q.json(200, {
        slug: card.slug,
        nombre: card.nombre,
        oficio: card.tagline || '',
        zona: card.zona || '',
        servicios: Q.serviceNames(card),
        ejemplo: Q.isExampleCard(card),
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

    if (await contar(`peticion:${slug}`, MAX_PETICIONES_DIA) === 0) {
      return Q.json(429, { error: req.idioma === 'ca'
        ? 'Aquest professional ja ha rebut moltes peticions avui. Truca-li o torna-ho a provar demà.'
        : 'Este profesional ya ha recibido muchas peticiones hoy. Llámale o vuelve a probar mañana.' });
    }

    req.texto = Q.textWithService(card, req.servicio, req.texto);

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
    const correo = emailClient ? await contar('correo-peticiones', MAX_CORREOS_DIA) : 0;
    if (correo !== 0) {
      try {
        const siteUrl = siteUrlFor(event);
        const { subject, html } = Q.buildQuoteNotifyEmail({ card, req: row, editUrl: Q.editUrlFor(await Q.ensureEditToken(db, card), siteUrl) });
        await emailClient.emails.send({ from: 'PerfilaPro <hola@perfilapro.es>', to: card.email, subject, html });
      } catch (err) {
        console.error('quote-request: email al autónomo fallido:', err.message);
      }
    }
    // El último del día avisa al founder, una sola vez.
    if (correo === MAX_CORREOS_DIA) {
      const to = founderEmails();
      await emailClient.emails.send({
        from: 'PerfilaPro <hola@perfilapro.es>', to: to.length ? to : [CONTACT_EMAIL],
        subject: `Hoy ya han salido ${MAX_CORREOS_DIA} avisos de peticiones`,
        html: `<p>Se ha llegado al máximo de ${MAX_CORREOS_DIA} correos de hoy por peticiones de presupuesto.</p><p>Las siguientes se guardan y el autónomo las ve en su editor, pero sin correo hasta mañana. Mira si es uso normal o alguien abusando.</p>`,
      }).catch(err => console.error('quote-request: aviso al founder:', err.message));
    }

    Promise.resolve().then(() => track(slug, 'quote_request_created', { fotos: paths.length, urgencia: req.urgencia, idioma: req.idioma })).catch(() => {});

    return Q.json(200, { ok: true });
  };
}

exports.handler = makeHandler(supabase, resend);
exports.makeHandler = makeHandler;
exports.MAX_PETICIONES_DIA = MAX_PETICIONES_DIA;
exports.MAX_CORREOS_DIA = MAX_CORREOS_DIA;
