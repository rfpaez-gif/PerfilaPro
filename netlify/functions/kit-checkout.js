'use strict';

// Kit del Autónomo · cobro por Stripe (migración 055).
//
// POST /api/kit-checkout { slug, token, plan }   plan: mensual | trimestral | anual
//   → { url } del Checkout de Stripe (suscripción)
// POST /api/kit-portal   { slug, token }
//   → { url } del portal de Stripe para cambiar de plan, ver facturas o cancelar
//
// Auth: slug + edit_token (mismo mecanismo que edit-card y quotes). Solo
// autónomos propios (no B2B ni cantera). El Kit lo activa el webhook
// (lib/kit-webhook) al confirmarse el pago, no este endpoint.
//
// Precios: STRIPE_PRICE_KIT_MONTHLY / _QUARTERLY / _ANNUAL (Prices
// recurrentes con IVA incluido). Sin la variable del plan pedido → 503 y el
// editor ofrece el email de siempre.

const stripeLib = require('stripe');
const { createClient } = require('@supabase/supabase-js');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');
const { isAutonomo } = require('./lib/card-kind');
const KIT = require('./lib/kit');

const defaultDb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const defaultStripe = process.env.STRIPE_SECRET_KEY ? stripeLib(process.env.STRIPE_SECRET_KEY) : null;

const json = (statusCode, payload) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(payload) });
const siteUrl = () => process.env.URL || process.env.SITE_URL || 'https://perfilapro.es';

const ERR = {
  es: { auth: 'Enlace inválido o expirado', kind: 'El Kit del Autónomo es para autónomos con mini web propia.', plan: 'Plan no válido', off: 'El pago online aún no está disponible. Escríbenos y te lo activamos.', active: 'Ya tienes el Kit con suscripción. Puedes cambiar de plan desde «Gestionar mi suscripción».', stripe: 'No se ha podido abrir el pago. Vuelve a probar.', noCustomer: 'No tienes una suscripción que gestionar.' },
  ca: { auth: 'Enllaç no vàlid o caducat', kind: 'El Kit de l’Autònom és per a autònoms amb miniweb pròpia.', plan: 'Pla no vàlid', off: 'El pagament en línia encara no està disponible. Escriu-nos i te l’activem.', active: 'Ja tens el Kit amb subscripció. Pots canviar de pla des de «Gestionar la meva subscripció».', stripe: 'No s’ha pogut obrir el pagament. Torna-ho a provar.', noCustomer: 'No tens cap subscripció per gestionar.' },
};

async function authCard(db, slug, token) {
  if (!slug || !token) return null;
  const base = 'slug, nombre, email, idioma, status, card_kind, organization_id, edit_token_expires_at, kit_until, kit_source';
  const q = (cols) => db.from('cards').select(cols).eq('slug', slug).eq('edit_token', token).is('deleted_at', null).maybeSingle();
  let { data, error } = await q(base + ', kit_stripe_customer_id, kit_stripe_subscription_id');
  // Sin la migración 055 aún aplicada, se sigue autenticando (sin ids de Stripe).
  if (error && /kit_stripe/.test(error.message || '')) ({ data } = await q(base));
  if (!data) return null;
  if (data.edit_token_expires_at && new Date(data.edit_token_expires_at) < new Date()) return null;
  return data;
}

function parse(event) {
  try { return JSON.parse(event.body || '{}'); } catch (_) { return null; }
}

function makeCheckoutHandler(stripe, db) {
  return async (event) => {
    if (event.httpMethod !== 'POST') return json(405, { error: 'Método no permitido' });
    const rl = checkRateLimit(event, { bucket: 'kit-checkout', limit: 10, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);
    const body = parse(event);
    if (!body) return json(400, { error: 'JSON inválido' });

    const card = await authCard(db, String(body.slug || '').trim(), String(body.token || '').trim());
    if (!card) return json(401, { error: ERR.es.auth });
    const lang = card.idioma === 'ca' ? 'ca' : 'es';
    const E = ERR[lang];
    if (!isAutonomo(card) || card.organization_id || !['active', 'free'].includes(card.status)) return json(409, { error: E.kind });
    if (!KIT.PLANS[body.plan]) return json(400, { error: E.plan });

    const priceId = KIT.priceIdFor(body.plan);
    if (!stripe || !priceId) return json(503, { error: E.off });

    // Con una suscripción viva no se abre otra: se cambia de plan en el portal.
    const kit = KIT.kitStatus(card);
    if (kit.active && card.kit_source === 'stripe' && card.kit_stripe_subscription_id) return json(409, { error: E.active, manage: true });

    const back = `${siteUrl()}/${lang}/presupuestos?slug=${encodeURIComponent(card.slug)}&token=${encodeURIComponent(body.token)}`;
    const metadata = { kind: KIT.KIND, slug: card.slug, plan: body.plan };
    const params = {
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      metadata,
      subscription_data: { metadata },
      client_reference_id: card.slug,
      allow_promotion_codes: true,
      locale: lang,
      success_url: `${back}&kit=ok`,
      cancel_url: back,
    };
    if (card.kit_stripe_customer_id) params.customer = card.kit_stripe_customer_id;
    else if (card.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(card.email)) params.customer_email = card.email;

    try {
      const session = await stripe.checkout.sessions.create(params);
      return json(200, { url: session.url });
    } catch (err) {
      console.error('kit-checkout: Stripe error:', err.message);
      return json(502, { error: E.stripe });
    }
  };
}

function makePortalHandler(stripe, db) {
  return async (event) => {
    if (event.httpMethod !== 'POST') return json(405, { error: 'Método no permitido' });
    const rl = checkRateLimit(event, { bucket: 'kit-portal', limit: 10, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);
    const body = parse(event);
    if (!body) return json(400, { error: 'JSON inválido' });

    const card = await authCard(db, String(body.slug || '').trim(), String(body.token || '').trim());
    if (!card) return json(401, { error: ERR.es.auth });
    const lang = card.idioma === 'ca' ? 'ca' : 'es';
    if (!card.kit_stripe_customer_id) return json(409, { error: ERR[lang].noCustomer });
    if (!stripe) return json(503, { error: ERR[lang].off });

    try {
      const portal = await stripe.billingPortal.sessions.create({
        customer: card.kit_stripe_customer_id,
        locale: lang,
        return_url: `${siteUrl()}/${lang}/presupuestos?slug=${encodeURIComponent(card.slug)}&token=${encodeURIComponent(body.token)}`,
      });
      return json(200, { url: portal.url });
    } catch (err) {
      console.error('kit-portal: Stripe error:', err.message);
      return json(502, { error: ERR[lang].stripe });
    }
  };
}

exports.handler = makeCheckoutHandler(defaultStripe, defaultDb);
exports.makeHandler = makeCheckoutHandler;
exports.makeCheckoutHandler = makeCheckoutHandler;
exports.makePortalHandler = makePortalHandler;
exports.authCard = authCard;
