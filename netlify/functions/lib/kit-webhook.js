'use strict';

// Kit del Autónomo · eventos de Stripe de la suscripción (migración 055).
// Enrutado desde stripe-webhook.js ANTES del carril B2B, que trataría
// cualquier suscripción como de una organización.
//
//   checkout.session.completed  kind=kit → guarda cliente/suscripción/plan y
//                                          da acceso ya (hasta que llegue el
//                                          periodo exacto de la suscripción)
//   customer.subscription.*     kind=kit → kit_until = fin del periodo pagado
//                                          (+ 3 días de margen para el cobro
//                                          de renovación). Cancelada: el Kit
//                                          sigue hasta el final de lo pagado
//   invoice.paid                kind=kit → factura FAC (PDF) por email al
//                                          autónomo. Idempotente por invoice.id
//
// kit_source pasa a 'stripe'. Nada aquí borra datos: si el Kit caduca, el
// autónomo vuelve a la cuota gratis que le quede y conserva sus presupuestos.

const KIT = require('./kit');
const { calcIva, getNextInvoiceNumber, buildPDF, PLAN_INFO } = require('../invoice-utils');
const { buildEmailLayout, COLORS } = require('./email-layout');
const { capture } = require('./posthog-server');

const GRACE_MS = 3 * 24 * 60 * 60 * 1000;
const ACTIVE = ['active', 'trialing', 'past_due'];
const CARD_COLS = 'slug, nombre, email, idioma, edit_token, edit_token_expires_at, kit_until, kit_source, kit_plan, kit_stripe_customer_id, kit_stripe_subscription_id, deleted_at';

function isKitSession(session) {
  return !!(session && session.metadata && session.metadata.kind === KIT.KIND);
}
function isKitSubscription(sub) {
  return !!(sub && sub.metadata && sub.metadata.kind === KIT.KIND);
}
function invoiceMeta(invoice) {
  if (!invoice) return null;
  // Según la versión de la API, los metadatos de la suscripción van en
  // subscription_details o en parent.subscription_details.
  return (invoice.subscription_details && invoice.subscription_details.metadata)
    || (invoice.parent && invoice.parent.subscription_details && invoice.parent.subscription_details.metadata)
    || null;
}
function isKitInvoice(invoice) {
  const md = invoiceMeta(invoice);
  return !!(md && md.kind === KIT.KIND);
}
function idOf(x) { return x && typeof x === 'object' ? x.id : x || null; }
function invoiceSubId(invoice) {
  return idOf(invoice.subscription)
    || (invoice.parent && invoice.parent.subscription_details && idOf(invoice.parent.subscription_details.subscription))
    || null;
}

// Fin del periodo: en APIs recientes vive en el item, no en la suscripción.
function periodEnd(sub) {
  const s = sub && (sub.current_period_end
    || (sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].current_period_end));
  return s ? new Date(s * 1000) : null;
}

async function findCard(db, { subscriptionId, slug }) {
  if (subscriptionId) {
    const { data } = await db.from('cards').select(CARD_COLS).eq('kit_stripe_subscription_id', subscriptionId).maybeSingle();
    if (data) return data;
  }
  if (slug) {
    const { data } = await db.from('cards').select(CARD_COLS).eq('slug', slug).maybeSingle();
    // Por slug solo si no tiene ya OTRA suscripción del Kit.
    if (data && (!data.kit_stripe_subscription_id || data.kit_stripe_subscription_id === subscriptionId)) return data;
  }
  return null;
}

function addMonths(d, n) {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x;
}

async function handleKitCheckoutCompleted({ db, session, now = new Date() }) {
  const md = session.metadata || {};
  const plan = KIT.PLANS[md.plan] ? md.plan : null;
  const subscriptionId = idOf(session.subscription);
  // Por slug: lo firmó kit-checkout tras autenticar al autónomo. Si había
  // cancelado y vuelve, la suscripción nueva sustituye a la antigua.
  if (!md.slug) return { ok: false, reason: 'missing_slug' };
  const { data: card } = await db.from('cards').select(CARD_COLS).eq('slug', md.slug).maybeSingle();
  if (!card || card.deleted_at) return { ok: false, reason: 'card_not_found' };

  // Acceso inmediato mientras llega el evento de la suscripción con el
  // periodo exacto. Nunca acorta un Kit que ya llegue más lejos.
  const provisional = new Date(addMonths(now, plan ? KIT.PLANS[plan].months : 1).getTime() + GRACE_MS);
  const cur = card.kit_until ? new Date(card.kit_until) : null;
  const until = cur && cur > provisional && card.kit_source !== 'prueba' ? cur : provisional;

  const patch = {
    kit_source: 'stripe',
    kit_until: until.toISOString(),
    kit_stripe_customer_id: idOf(session.customer) || card.kit_stripe_customer_id || null,
    kit_stripe_subscription_id: subscriptionId || card.kit_stripe_subscription_id || null,
  };
  if (plan) patch.kit_plan = plan;
  const { error } = await db.from('cards').update(patch).eq('slug', card.slug);
  if (error) return { ok: false, reason: 'db_update_failed' };
  capture(card.slug, 'kit_subscribed', { plan }).catch(() => {});
  return { ok: true, slug: card.slug, kit: 'checkout' };
}

async function handleKitSubscription({ db, subscription, deleted = false, now = new Date() }) {
  const md = subscription.metadata || {};
  const card = await findCard(db, { subscriptionId: subscription.id, slug: md.slug });
  if (!card) return { ok: false, reason: 'card_not_found' };

  const end = periodEnd(subscription);
  const alive = !deleted && ACTIVE.includes(subscription.status);
  let until;
  if (alive) until = end ? new Date(end.getTime() + GRACE_MS) : new Date(addMonths(now, 1).getTime() + GRACE_MS);
  else until = end && end > now ? end : now; // lo ya pagado se respeta; nada más

  // Un 'incomplete' (primer pago aún sin confirmar) no da ni quita acceso.
  if (!deleted && subscription.status === 'incomplete') return { ok: true, slug: card.slug, kit: 'incomplete' };

  const patch = {
    kit_until: until.toISOString(),
    kit_source: 'stripe',
    kit_stripe_subscription_id: subscription.id,
    kit_stripe_customer_id: idOf(subscription.customer) || card.kit_stripe_customer_id || null,
  };
  // El plan real lo dice el Price de la suscripción (puede cambiar en el portal).
  const price = subscription.items && subscription.items.data && subscription.items.data[0] && subscription.items.data[0].price;
  const planFromPrice = price && KIT.PLAN_IDS.find(id => KIT.priceIdFor(id) === price.id);
  if (planFromPrice) patch.kit_plan = planFromPrice;
  else if (KIT.PLANS[md.plan]) patch.kit_plan = md.plan;

  const { error } = await db.from('cards').update(patch).eq('slug', card.slug);
  if (error) return { ok: false, reason: 'db_update_failed' };
  if (deleted) capture(card.slug, 'kit_canceled', { plan: patch.kit_plan || card.kit_plan }).catch(() => {});
  return { ok: true, slug: card.slug, kit: alive ? 'active' : 'ended', until: patch.kit_until };
}

const EMAIL = {
  es: {
    subjectNew: 'Kit del Autónomo activado · tu factura',
    subject: (n) => `Tu factura del Kit del Autónomo · ${n}`,
    titleNew: '¡Kit del Autónomo activado!',
    title: 'Gracias por seguir con el Kit',
    bodyNew: 'Ya puedes hacer presupuestos sin límite, con borrador automático a partir de las fotos de tus clientes. Te adjuntamos la factura del primer cobro.',
    body: 'Se ha renovado tu Kit del Autónomo. Te adjuntamos la factura de este cobro.',
    cta: 'Ir a mis presupuestos',
    pie: 'Puedes cambiar de plan o cancelar cuando quieras desde «Gestionar mi suscripción», en tus presupuestos. Si cancelas, el Kit sigue activo hasta el final del periodo pagado.',
  },
  ca: {
    subjectNew: 'Kit de l’Autònom activat · la teva factura',
    subject: (n) => `La teva factura del Kit de l’Autònom · ${n}`,
    titleNew: 'Kit de l’Autònom activat!',
    title: 'Gràcies per continuar amb el Kit',
    bodyNew: 'Ja pots fer pressupostos sense límit, amb esborrany automàtic a partir de les fotos dels teus clients. T’adjuntem la factura del primer cobrament.',
    body: 'S’ha renovat el teu Kit de l’Autònom. T’adjuntem la factura d’aquest cobrament.',
    cta: 'Anar als meus pressupostos',
    pie: 'Pots canviar de pla o cancel·lar quan vulguis des de «Gestionar la meva subscripció», als teus pressupostos. Si cancel·les, el Kit continua actiu fins al final del període pagat.',
  },
};

function buildKitInvoiceEmail({ card, numero, isNew, siteUrl }) {
  const lang = card.idioma === 'ca' ? 'ca' : 'es';
  const T = EMAIL[lang];
  const tokenOk = card.edit_token && (!card.edit_token_expires_at || new Date(card.edit_token_expires_at) > new Date());
  const url = `${siteUrl}/${lang}/presupuestos?slug=${encodeURIComponent(card.slug)}${tokenOk ? `&token=${encodeURIComponent(card.edit_token)}` : ''}`;
  const bodyHtml = `
    <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${COLORS.ink}">${isNew ? T.bodyNew : T.body}</p>
    <p style="margin:0 0 18px"><a href="${url}" style="display:inline-block;background:${COLORS.accent};color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px">${T.cta}</a></p>
    <p style="margin:0;font-size:13px;line-height:1.5;color:${COLORS.inkSoft}">${T.pie}</p>`;
  return {
    subject: isNew ? T.subjectNew : T.subject(numero),
    html: buildEmailLayout({ preheader: isNew ? T.titleNew : T.title, title: isNew ? T.titleNew : T.title, bodyHtml, idioma: lang }),
  };
}

async function handleKitInvoicePaid({ db, emailClient, invoice, siteUrl }) {
  const md = invoiceMeta(invoice) || {};
  const subscriptionId = invoiceSubId(invoice);
  const card = await findCard(db, { subscriptionId, slug: md.slug });
  if (!card) return { ok: false, reason: 'card_not_found' };

  const total = Math.round(Number(invoice.amount_paid) || 0) / 100;
  // Con un cupón del 100 % no hay cobro ni factura.
  if (total <= 0) return { ok: true, slug: card.slug, kit: 'no_charge' };

  // Idempotente: una factura por invoice de Stripe.
  const { data: dup } = await db.from('facturas').select('numero_factura').eq('stripe_payment_id', invoice.id).maybeSingle();
  if (dup) return { ok: true, slug: card.slug, replayed: true, numero: dup.numero_factura };

  const plan = KIT.PLANS[card.kit_plan] ? card.kit_plan : (KIT.PLANS[md.plan] ? md.plan : 'mensual');
  const planKey = `kit_${plan}`;
  const { base, iva } = calcIva(total);
  const fecha = new Date().toISOString();
  const email = card.email || invoice.customer_email || null;

  let numero;
  try { numero = await getNextInvoiceNumber(db); } catch (_) { numero = `FAC-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`; }

  let pdf = null;
  try {
    pdf = await buildPDF({ numero, fecha, emailCliente: email, nombreCliente: card.nombre, plan: planKey, base, iva, total });
  } catch (err) {
    console.error('kit invoice: PDF falló:', err.message);
  }
  const { error: insErr } = await db.from('facturas').insert({
    numero_factura: numero, fecha, email_cliente: email, nombre_cliente: card.nombre || null,
    plan: planKey, base_imponible: base, iva, total,
    stripe_session_id: subscriptionId, stripe_payment_id: invoice.id,
  });
  if (insErr) console.warn('kit invoice: factura no guardada:', insErr.message);

  let sent = false;
  if (email && emailClient && pdf) {
    const isNew = invoice.billing_reason === 'subscription_create';
    const { subject, html } = buildKitInvoiceEmail({ card, numero, isNew, siteUrl });
    try {
      await emailClient.emails.send({
        from: 'PerfilaPro <hola@perfilapro.es>', to: email, subject, html,
        attachments: [{ filename: `factura-${numero}.pdf`, content: pdf.toString('base64') }],
      });
      sent = true;
    } catch (err) {
      console.error('kit invoice: email falló:', err.message);
    }
  }
  capture(card.slug, 'kit_invoice_paid', { plan, total, renewal: invoice.billing_reason !== 'subscription_create' }).catch(() => {});
  return { ok: true, slug: card.slug, numero, email_sent: sent };
}

module.exports = {
  isKitSession, isKitSubscription, isKitInvoice, periodEnd,
  handleKitCheckoutCompleted, handleKitSubscription, handleKitInvoicePaid, buildKitInvoiceEmail,
  PLAN_INFO,
};
