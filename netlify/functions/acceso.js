'use strict';

// POST /api/acceso { action, … } · entrar y seguir conectado (lib/acceso).
//   codigo    {email, idioma}         manda un código. Siempre responde igual.
//   verificar {email, codigo, slug?}  abre sesión en este aparato. Con varios
//                                     perfiles en el mismo email, pide elegir.
//   recordar  {slug, token}           abre sesión a quien ya ha entrado con su enlace.
//   entrar    (cookie)                devuelve el edit_token vigente.
//   otros     (cookie)                cierra los demás aparatos.
//   salir     (cookie)                cierra este.
// Al cerrar se cambia el edit_token: los enlaces viejos dejan de valer y los
// aparatos que siguen conectados piden el nuevo solos.

const { createClient } = require('@supabase/supabase-js');
const { Resend } = require('resend');
const crypto = require('crypto');
const A = require('./lib/acceso');
const { ensureEditToken, json } = require('./lib/quote-requests');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');
const { siteUrlFor } = require('./lib/site-url');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const COLS = 'slug, nombre, email, idioma, foto_url, edit_token, edit_token_expires_at';
// Solo autónomos propios: ni clubes, ni equipos, ni ejemplos.
const propias = q => q.eq('card_kind', 'autonomo').is('organization_id', null).in('status', ['active', 'free']).is('deleted_at', null).not('slug', 'like', 'demo-%');

function makeHandler(db, emailClient = null) {
  const falla = (que, error) => { console.error(`acceso: ${que}:`, error && error.message); return json(500, { error: 'error' }); };

  async function perfiles(email) {
    const { data, error } = await propias(db.from('cards').select(COLS).ilike('email', email.replace(/_/g, '\\_'))).order('created_at', { ascending: false }).limit(20);
    if (error) throw error;
    return (data || []).filter(c => String(c.email || '').trim().toLowerCase() === email);
  }
  async function contar(clave, max) {
    const { data, error } = await db.rpc('contar', { p_clave: clave, p_max: max });
    if (error) throw error;
    return data > 0;
  }
  // Entrega el edit_token vigente y, si hace falta, la cookie.
  async function dentro(card, cookie) {
    const c = await ensureEditToken(db, card);
    return json(200, { ok: true, slug: c.slug, token: c.edit_token, nombre: c.nombre, foto_url: c.foto_url || null, idioma: c.idioma === 'ca' ? 'ca' : 'es' },
      cookie ? { 'Set-Cookie': A.ponerCookie(cookie) } : {});
  }
  async function abrir(event, card) {
    // La sesión que hubiera en este aparato se sustituye.
    const vieja = A.leerCookie(event);
    if (vieja) await db.from('card_sessions').delete().eq('huella', A.sha(vieja));
    const valor = crypto.randomBytes(32).toString('hex');
    const { error } = await db.from('card_sessions').insert({ huella: A.sha(valor), card_slug: card.slug, caduca: new Date(Date.now() + A.SESION_MS).toISOString() });
    if (error) return falla('abrir', error);
    return dentro(card, valor);
  }
  async function sesion(event) {
    const valor = A.leerCookie(event);
    if (!valor) return null;
    const { data: s, error } = await db.from('card_sessions').select('huella, card_slug, vista, caduca').eq('huella', A.sha(valor)).maybeSingle();
    if (error) throw error;
    if (!s || new Date(s.caduca) <= new Date()) return null;
    const { data: card, error: e2 } = await propias(db.from('cards').select(COLS).eq('slug', s.card_slug)).maybeSingle();
    if (e2) throw e2;
    return card ? { valor, s, card } : null;
  }

  async function run(event, body) {
    const ca = body.idioma === 'ca';

    if (body.action === 'codigo') {
      const email = A.emailLimpio(body.email);
      if (!email) return json(400, { error: 'email' });
      const ok = json(200, { ok: true });
      const cards = await perfiles(email);
      if (!cards.length || !emailClient) return ok;
      if (!await contar('codigo:' + A.claveDe(email), A.MAX_CODIGOS_DIA) || !await contar('codigos', A.MAX_CORREOS_DIA)) return ok;
      const codigo = A.nuevoCodigo();
      const ahora = Date.now();
      const { error } = await db.from('login_codes').upsert({ clave: A.claveDe(email), huella: A.huellaCodigo(email, codigo), intentos: 0, creado: new Date(ahora).toISOString(), caduca: new Date(ahora + A.CODIGO_MS).toISOString() }, { onConflict: 'clave' });
      if (error) return falla('guardar código', error);
      try {
        const r = await emailClient.emails.send({ from: 'PerfilaPro <hola@perfilapro.es>', to: cards[0].email.trim(), ...A.correoCodigo({ codigo, idioma: ca ? 'ca' : 'es', siteUrl: siteUrlFor(event) }) });
        if (r && r.error) throw new Error(r.error.message);
      } catch (err) { console.error('acceso: correo:', err.message); }
      return ok;
    }

    if (body.action === 'verificar') {
      const email = A.emailLimpio(body.email);
      const codigo = String(body.codigo || '').replace(/\D/g, '');
      if (!email || codigo.length !== 6) return json(401, { error: 'codigo' });
      const cards = await perfiles(email);
      const card = cards.length === 1 ? cards[0] : cards.find(c => c.slug === body.slug);
      const { data: bueno, error } = await db.rpc('acceso_codigo', { p_clave: A.claveDe(email), p_huella: A.huellaCodigo(email, codigo), p_max: A.MAX_INTENTOS, p_gastar: !!card });
      if (error) return falla('comprobar código', error);
      if (bueno !== true || !cards.length) return json(401, { error: 'codigo' });
      if (!card) return json(200, { ok: true, perfiles: cards.map(c => ({ slug: c.slug, nombre: c.nombre })) });
      return abrir(event, card);
    }

    if (body.action === 'recordar') {
      if (typeof body.slug !== 'string' || typeof body.token !== 'string' || !/^[0-9a-f]{64}$/.test(body.token)) return json(401, { error: 'sesion' });
      const { data: card, error } = await propias(db.from('cards').select(COLS).eq('slug', body.slug).eq('edit_token', body.token)).maybeSingle();
      if (error) return falla('recordar', error);
      if (!card || (card.edit_token_expires_at && new Date(card.edit_token_expires_at) < new Date())) return json(401, { error: 'sesion' });
      return abrir(event, card);
    }

    if (!['entrar', 'otros', 'salir'].includes(body.action)) return json(400, { error: 'accion' });
    const yo = await sesion(event);
    if (!yo) return json(401, { error: 'sesion' }, A.leerCookie(event) ? { 'Set-Cookie': A.ponerCookie(null) } : {});

    if (body.action === 'entrar') {
      // Mientras se use, no caduca. Se apunta una vez al día como mucho.
      if (Date.now() - new Date(yo.s.vista).getTime() < 864e5) return dentro(yo.card);
      const { error } = await db.from('card_sessions').update({ vista: new Date().toISOString(), caduca: new Date(Date.now() + A.SESION_MS).toISOString() }).eq('huella', yo.s.huella);
      return dentro(yo.card, error ? null : yo.valor);
    }

    const base = db.from('card_sessions').delete();
    const { error } = await (body.action === 'salir' ? base.eq('huella', yo.s.huella) : base.eq('card_slug', yo.card.slug).neq('huella', yo.s.huella));
    if (error) return falla(body.action, error);
    const nuevo = { edit_token: crypto.randomBytes(32).toString('hex'), edit_token_expires_at: new Date(Date.now() + 7 * 864e5).toISOString() };
    const { error: e2 } = await db.from('cards').update(nuevo).eq('slug', yo.card.slug);
    if (e2) return falla('cambiar enlace', e2);
    if (body.action === 'salir') return json(200, { ok: true }, { 'Set-Cookie': A.ponerCookie(null) });
    return dentro(Object.assign({}, yo.card, nuevo));
  }

  return async (event) => {
    if (event.httpMethod !== 'POST') return json(405, { error: 'metodo' });
    let body;
    try { body = JSON.parse(event.body || '{}') || {}; } catch { return json(400, { error: 'json' }); }
    const estricta = body.action === 'codigo' || body.action === 'verificar';
    const rl = checkRateLimit(event, { bucket: estricta ? 'acceso-codigo' : 'acceso', limit: estricta ? 20 : 200, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);
    try { return await run(event, body); } catch (err) { return falla(body.action, err); }
  };
}

exports.handler = makeHandler(supabase, resend);
exports.makeHandler = makeHandler;
