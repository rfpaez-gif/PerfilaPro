// Kit · Fase 2a · PDF «Propuesta de presupuesto».
//
// GET /api/quote-pdf?t=<public_token>            → el cliente (enlace /q/:token; con &p=1, vista previa de un borrador)
// GET /api/quote-pdf?slug=&token=&id=            → el autónomo, desde el editor
// GET /api/quote-pdf?slug=&token=&id=&doc=factura → factura proforma
//      (Fase 2b, migración 054): solo el autónomo, solo de un presupuesto
//      aceptado o una «factura» enviada, y con la propuesta ya preparada (quotes action 'invoice')
//
// private, no-store: lleva datos del cliente final.

const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');
const RQ = require('./lib/quote-requests');
const { siteUrlFor } = require('./lib/site-url');
const QT = require('./lib/quotes');
const { buildQuotePDF, buildInvoiceProposalPDF } = require('./lib/quote-pdf');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const CARD_FIELDS = 'slug, nombre, tagline, specialty_custom, zona, whatsapp, idioma, status, deleted_at, edit_token, edit_token_expires_at, public_card';
const FONTS_DIR = path.join(__dirname, 'lib/fonts');
const TOKEN_RE = /^[a-f0-9]{48}$/;

function makeHandler(db, deps = {}) {
  const build = deps.buildQuotePDF || buildQuotePDF;
  const buildInvoice = deps.buildInvoiceProposalPDF || buildInvoiceProposalPDF;
  return async (event) => {
    if (!RQ.isQuoteActive()) return RQ.json(410, { error: 'No disponible' });
    if (event.httpMethod !== 'GET') return RQ.json(405, { error: 'Método no permitido' });
    const rl = checkRateLimit(event, { bucket: 'quote-pdf', limit: 30, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);

    const p = event.queryStringParameters || {};
    const isInvoice = p.doc === 'factura';
    if (isInvoice && p.t) return RQ.json(404, { error: 'No encontrado' });
    let quote = null;
    let card = null;

    if (p.t) {
      if (!TOKEN_RE.test(p.t)) return RQ.json(404, { error: 'No encontrado' });
      const { data } = await db.from('quotes').select('*').eq('public_token', p.t).maybeSingle();
      // Borrador: solo desde la vista previa del autónomo (p=1), igual que /q/:token.
      if (!data || (data.estado === 'borrador' && p.p !== '1')) return RQ.json(404, { error: 'No encontrado' });
      quote = data;
      const { data: c } = await db.from('cards').select(CARD_FIELDS).eq('slug', quote.card_slug).maybeSingle();
      if (!c || c.deleted_at) return RQ.json(404, { error: 'No encontrado' });
      card = c;
    } else {
      if (!p.slug || !p.token || !p.id) return RQ.json(400, { error: 'Parámetros inválidos' });
      const { data: c } = await db.from('cards').select(CARD_FIELDS).eq('slug', p.slug).eq('edit_token', p.token).is('deleted_at', null).maybeSingle();
      if (!c || (c.edit_token_expires_at && new Date(c.edit_token_expires_at) < new Date())) return RQ.json(401, { error: 'Enlace inválido o expirado' });
      card = c;
      const { data } = await db.from('quotes').select('*').eq('id', p.id).eq('card_slug', c.slug).maybeSingle();
      if (!data) return RQ.json(404, { error: 'No encontrado' });
      quote = data;
    }

    if (isInvoice) {
      if (!QT.canInvoice(quote) || !quote.factura || !quote.factura.emisor) return RQ.json(404, { error: 'No encontrado' });
      const pdf = await buildInvoice({ quote, card, fiscal: quote.factura.emisor, factura: quote.factura, fontsDir: FONTS_DIR });
      return {
        statusCode: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `inline; filename="factura-proforma-${QT.esNota(quote) ? 'gestoria-' : ''}${quote.numero}.pdf"`,
          'Cache-Control': 'private, no-store',
          'X-Robots-Tag': 'noindex',
        },
        body: pdf.toString('base64'),
        isBase64Encoded: true,
      };
    }

    const pdf = await build({ quote: QT.freshExample(quote), card, siteUrl: siteUrlFor(event), fontsDir: FONTS_DIR });
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${QT.esNota(quote) ? 'factura-proforma' : 'presupuesto'}-${quote.numero}.pdf"`,
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex',
      },
      body: pdf.toString('base64'),
      isBase64Encoded: true,
    };
  };
}

exports.handler = makeHandler(supabase);
exports.makeHandler = makeHandler;
