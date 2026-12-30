const { createClient } = require('@supabase/supabase-js');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

function makeHandler(db) {
  return async (event) => {
    if (event.httpMethod !== 'GET') {
      return { statusCode: 405, body: 'Method Not Allowed' };
    }

    const rl = checkRateLimit(event, { bucket: 'export-data', limit: 10, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);

    const { slug, token } = event.queryStringParameters || {};

    if (!slug || !token) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Parámetros inválidos' }),
      };
    }

    // Permitimos export incluso de cards soft-deleted dentro del periodo de
    // gracia 30d (derecho de portabilidad GDPR vigente hasta la purga).
    const { data: card, error } = await db
      .from('cards')
      .select('*')
      .eq('slug', slug)
      .eq('edit_token', token)
      .single();

    if (error || !card) {
      return {
        statusCode: 401,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Enlace inválido o expirado' }),
      };
    }

    if (card.edit_token_expires_at && new Date(card.edit_token_expires_at) < new Date()) {
      return {
        statusCode: 401,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'El enlace ha expirado. Solicita uno nuevo.' }),
      };
    }

    const cardExport = { ...card };
    delete cardExport.edit_token;
    delete cardExport.edit_token_expires_at;

    const { data: visits } = await db
      .from('visits')
      .select('visited_at')
      .eq('slug', slug);

    // Las facturas se enlazan a la card por stripe_session_id (la tabla
    // `facturas` no tiene columna `slug`). Solo las cards de pago tienen
    // session id; las gratuitas/promo no generan factura.
    let facturas = [];
    if (card.stripe_session_id) {
      const { data } = await db
        .from('facturas')
        .select('numero_factura, fecha, total')
        .eq('stripe_session_id', card.stripe_session_id);
      facturas = data || [];
    }

    // Peticiones de presupuesto recibidas (migración 051). Sin las fotos:
    // son binarios en un bucket privado y caducan a los 60 días. Defensivo:
    // si la tabla aún no existe en un entorno, la exportación sigue igual.
    let peticiones = [];
    try {
      const { data } = await db
        .from('quote_requests')
        .select('nombre, telefono, direccion, texto, urgencia, estado, created_at')
        .eq('card_slug', slug);
      peticiones = data || [];
    } catch (_) { peticiones = []; }

    // Presupuestos del autónomo (migración 052). Defensivo igual que arriba.
    let presupuestos = [];
    try {
      const cols = 'numero, cliente_nombre, cliente_telefono, cliente_direccion, titulo, partidas, iva, notas, validez_dias, estado, sent_at, responded_at, respuesta_nota, created_at';
      // Con la 054, también la propuesta de factura; sin ella, sin.
      // Y con la 056, el tipo (presupuesto o nota de trabajo).
      let { data, error } = await db.from('quotes').select(cols + ', factura, tipo, fecha_trabajo').eq('card_slug', slug);
      if (error) ({ data, error } = await db.from('quotes').select(cols + ', factura').eq('card_slug', slug));
      if (error) ({ data } = await db.from('quotes').select(cols).eq('card_slug', slug));
      presupuestos = data || [];
    } catch (_) { presupuestos = []; }

    const payload = {
      exported_at: new Date().toISOString(),
      card:        cardExport,
      visits:      visits || [],
      facturas:    facturas,
      peticiones_presupuesto: peticiones,
      presupuestos,
    };

    return {
      statusCode: 200,
      headers: {
        'Content-Type':        'application/json',
        'Content-Disposition': `attachment; filename="perfilapro-export-${slug}.json"`,
      },
      body: JSON.stringify(payload, null, 2),
    };
  };
}

exports.handler = makeHandler(supabase);
exports.makeHandler = makeHandler;
