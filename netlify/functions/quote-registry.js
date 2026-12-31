// Kit del Autónomo · registro de trabajos en Excel, para la gestoría.
//
// GET /api/quote-registry?slug=&token=[&ids=a,b,c]
//
// Una fila por trabajo (lib/registry) con el enlace a su PDF. Sin `ids`,
// todos los enviados; las proformas en borrador no salen. Auth: slug +
// edit_token, como quote-pdf. private, no-store: lleva datos del cliente.

const { siteUrlFor } = require('./lib/site-url');
const { createClient } = require('@supabase/supabase-js');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');
const RQ = require('./lib/quote-requests');
const QT = require('./lib/quotes');
const REG = require('./lib/registry');
const { buildXlsx } = require('./lib/xlsx-mini');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

function makeHandler(db) {
  return async (event) => {
    if (!RQ.isQuoteActive()) return RQ.json(410, { error: 'No disponible' });
    if (event.httpMethod !== 'GET') return RQ.json(405, { error: 'Método no permitido' });
    const rl = checkRateLimit(event, { bucket: 'quote-registry', limit: 30, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);

    const p = event.queryStringParameters || {};
    if (!p.slug || !p.token) return RQ.json(400, { error: 'Parámetros inválidos' });
    const { data: card } = await db.from('cards').select('slug, nombre, idioma, datos_fiscales, edit_token_expires_at')
      .eq('slug', p.slug).eq('edit_token', p.token).in('status', ['active', 'free']).is('deleted_at', null).maybeSingle();
    if (!card || (card.edit_token_expires_at && new Date(card.edit_token_expires_at) < new Date())) return RQ.json(401, { error: 'Enlace inválido o expirado' });

    const { data, error } = await db.from('quotes').select('*').eq('card_slug', card.slug).order('created_at', { ascending: false }).limit(REG.MAX_ROWS);
    if (error) return RQ.json(500, { error: 'No se ha podido cargar el registro' });
    const ids = p.ids ? new Set(String(p.ids).split(',')) : null;
    const rows = REG.buildRows(data || []).filter(r => r.estado !== 'borrador' && (!ids || ids.has(r.id)));
    if (!rows.length) return RQ.json(404, { error: 'No hay trabajos que descargar' });

    const siteUrl = siteUrlFor(event);
    const sheet = REG.buildSheet({ rows, card, siteUrl, lang: card.idioma });
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${sheet.file}-${QT.todayMadrid()}.xlsx"`,
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex',
      },
      body: buildXlsx(sheet).toString('base64'),
      isBase64Encoded: true,
    };
  };
}

exports.handler = makeHandler(supabase);
exports.makeHandler = makeHandler;
