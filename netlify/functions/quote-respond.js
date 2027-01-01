// Kit · Fase 2a · respuesta del CLIENTE a un presupuesto.
//
// POST /api/quote-respond {t: public_token, action: 'aceptar'|'rechazar', v?, nota?}
//   aceptar  → desde enviado / visto / rechazado (puede cambiar de idea)
//              `v` es la huella de lo que vio (QT.clientVersion): si el
//              autónomo lo ha cambiado, 409 {changed:true} y no se acepta
//   rechazar → desde enviado / visto («ahora no», con nota opcional)
//   Un presupuesto caducado no se acepta: 409 {expired:true}
// Avisa al autónomo por email (best-effort) con enlace a su editor.

const { siteUrlFor } = require('./lib/site-url');
const { createClient } = require('@supabase/supabase-js');
const { Resend } = require('resend');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');
const RQ = require('./lib/quote-requests');
const QT = require('./lib/quotes');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const TOKEN_RE = /^[a-f0-9]{48}$/;
const FROM = { aceptar: ['enviado', 'visto', 'rechazado'], rechazar: ['enviado', 'visto'] };

function editorUrl(card, quote, siteUrl) {
  const lang = card.idioma === 'ca' ? 'ca' : 'es';
  const tokenOk = card.edit_token && (!card.edit_token_expires_at || new Date(card.edit_token_expires_at) > new Date());
  const qs = `slug=${encodeURIComponent(card.slug)}${tokenOk ? `&token=${encodeURIComponent(card.edit_token)}` : ''}&id=${encodeURIComponent(quote.id)}`;
  return `${siteUrl}/${lang}/presupuestos?${qs}`;
}

function makeHandler(db, emailClient) {
  return async (event) => {
    if (!RQ.isQuoteActive()) return RQ.json(410, { error: 'No disponible' });
    if (event.httpMethod !== 'POST') return RQ.json(405, { error: 'Método no permitido' });
    const rl = checkRateLimit(event, { bucket: 'quote-respond', limit: 10, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);

    let body;
    try { body = JSON.parse(event.body || '{}'); } catch (_) { return RQ.json(400, { error: 'JSON inválido' }); }
    const { t, action } = body;
    if (!TOKEN_RE.test(String(t || '')) || !FROM[action]) return RQ.json(400, { error: 'Petición inválida' });

    const { data: quote } = await db.from('quotes').select('*').eq('public_token', t).maybeSingle();
    if (!quote) return RQ.json(404, { error: 'No encontrado' });
    // Una factura proforma informa: no se acepta ni se rechaza.
    if (QT.esNota(quote)) return RQ.json(409, { error: 'Una factura proforma no se acepta ni se rechaza' });
    if (!FROM[action].includes(quote.estado)) return RQ.json(409, { error: 'Este presupuesto ya no admite esa respuesta', estado: quote.estado });

    if (action === 'aceptar' && QT.isExpired(quote)) return RQ.json(409, { error: 'Este presupuesto ha caducado', expired: true });
    const changed = () => RQ.json(409, { error: 'El presupuesto ha cambiado desde que lo abriste', changed: true });
    if (action === 'aceptar' && body.v !== QT.clientVersion(quote)) return changed();

    const now = new Date().toISOString();
    const nota = action === 'rechazar' ? (String(body.nota || '').replace(/<[^>]*>/g, '').trim().slice(0, 500) || null) : null;
    const estado = action === 'aceptar' ? 'aceptado' : 'rechazado';
    // `updated_at`: si el autónomo guarda entre la lectura y este UPDATE, no cuadra.
    const { data: updated, error } = await db.from('quotes')
      .update({ estado, responded_at: now, respuesta_nota: nota, updated_at: now, viewed_at: quote.viewed_at || now })
      .eq('id', quote.id).eq('updated_at', quote.updated_at).in('estado', FROM[action]).select('*').maybeSingle();
    if (error) return RQ.json(500, { error: 'No se ha podido guardar' });
    if (!updated) return changed();

    if (emailClient) {
      try {
        const { data: card } = await db.from('cards')
          .select('slug, nombre, email, idioma, edit_token, edit_token_expires_at, deleted_at')
          .eq('slug', quote.card_slug).maybeSingle();
        if (card && card.email && !card.deleted_at) {
          const siteUrl = siteUrlFor(event);
          const fresh = await RQ.ensureEditToken(db, card);
          const { subject, html } = QT.buildResponseEmail({
            card, quote: updated, accepted: action === 'aceptar', nota, editUrl: editorUrl(fresh, updated, siteUrl),
          });
          await emailClient.emails.send({ from: 'PerfilaPro <hola@perfilapro.es>', to: card.email, subject, html });
        }
      } catch (err) {
        console.error('quote-respond: aviso al autónomo fallido:', err.message);
      }
    }
    return RQ.json(200, { ok: true, estado });
  };
}

exports.handler = makeHandler(supabase, resend);
exports.makeHandler = makeHandler;
exports.editorUrl = editorUrl;
