import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeCheckoutHandler, makePortalHandler } from '../netlify/functions/kit-checkout.js';
import { fakeDb, post } from './helpers/fake-db.js';
const KIT = require('../netlify/functions/lib/kit.js');
const KW = require('../netlify/functions/lib/kit-webhook.js');
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

// Kit del Autónomo · cobro por Stripe (migración 055).

const CARD = { slug: 'pepe', nombre: 'Pepe Ruiz', email: 'pepe@example.com', idioma: 'es', status: 'active', card_kind: 'autonomo', organization_id: null, edit_token: 'tok', edit_token_expires_at: null, kit_until: null, kit_source: null, kit_stripe_customer_id: null, kit_stripe_subscription_id: null, kit_free_used: 5 };
const body = (b) => post(Object.assign({ slug: 'pepe', token: 'tok' }, b));
const PRICES = { STRIPE_PRICE_KIT_MONTHLY: 'price_m', STRIPE_PRICE_KIT_QUARTERLY: 'price_q', STRIPE_PRICE_KIT_ANNUAL: 'price_a' };

function withEnv(env) { Object.assign(process.env, env); }
function clearEnv() { Object.keys(PRICES).forEach(k => delete process.env[k]); }

describe('lib/kit · planes', () => {
  afterEach(clearEnv);
  it('8 / 20 / 60 con IVA incluido, equivalente al mes y ahorro', () => {
    const list = KIT.planList({});
    expect(list.map(p => [p.id, p.total, p.per_month, p.saving])).toEqual([
      ['mensual', 8, 8, 0], ['trimestral', 20, 6.67, 4], ['anual', 60, 5, 36],
    ]);
    expect(list.every(p => !p.online)).toBe(true);
    expect(KIT.planList(PRICES).every(p => p.online)).toBe(true);
    expect(KIT.priceIdFor('anual', PRICES)).toBe('price_a');
    expect(KIT.priceIdFor('semanal', PRICES)).toBe(null);
  });

  it('en producción solo se cobra con el interruptor encendido y la clave real de Stripe', () => {
    const { PROD_REF } = require('../netlify/functions/lib/entorno.js');
    const prod = Object.assign({ SUPABASE_URL: `https://${PROD_REF}.supabase.co` }, PRICES);
    const online = (key, flag = '1') => KIT.planList(Object.assign({ STRIPE_SECRET_KEY: key, KIT_PAGO_ONLINE: flag }, prod)).some(p => p.online);
    for (const off of ['', '0', 'true']) expect(online('sk_live_x', off)).toBe(false);
    expect(KIT.planList(Object.assign({ STRIPE_SECRET_KEY: 'sk_live_x' }, prod)).some(p => p.online)).toBe(false);
    // Apagarlo no afecta a las suscripciones que ya existan.
    expect(KIT.planFromPriceId('price_a', prod)).toBe('anual');
    expect(KIT.planFromPriceId('price_otro', prod)).toBe(undefined);
    expect(KIT.planFromPriceId(undefined, {})).toBe(undefined);
    expect(online(undefined)).toBe(false);
    expect(online('sk_test_x')).toBe(false);
    expect(online('rk_test_x')).toBe(false);
    expect(online('sk_live_x')).toBe(true);
    expect(online('rk_live_x')).toBe(true);
    // En el entorno de pruebas, la clave de prueba sirve.
    expect(KIT.planList(Object.assign({}, PRICES, { SUPABASE_URL: 'https://otra.supabase.co', STRIPE_SECRET_KEY: 'sk_test_x' })).every(p => p.online)).toBe(true);
  });
});

describe('kit-checkout', () => {
  let stripe;
  beforeEach(() => { _resetRateLimit(); withEnv(PRICES); stripe = { checkout: { sessions: { create: vi.fn(async () => ({ url: 'https://checkout.stripe.com/x' })) } }, billingPortal: { sessions: { create: vi.fn(async () => ({ url: 'https://billing.stripe.com/p' })) } } }; });
  afterEach(clearEnv);

  it('abre una suscripción con el Price del plan y metadata kind=kit', async () => {
    const { db } = fakeDb({ 'cards.select.single': { data: CARD, error: null } });
    const res = await makeCheckoutHandler(stripe, db)(body({ plan: 'anual' }));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).url).toContain('checkout.stripe.com');
    const p = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(p).toMatchObject({ mode: 'subscription', line_items: [{ price: 'price_a', quantity: 1 }], customer_email: 'pepe@example.com', allow_promotion_codes: true });
    expect(p.metadata).toEqual({ kind: 'kit', slug: 'pepe', plan: 'anual' });
    expect(p.subscription_data.metadata).toEqual(p.metadata);
    expect(p.success_url).toContain('/es/presupuestos?slug=pepe&token=tok&kit=ok');
  });

  it('plan raro → 400; sin Price configurado → 503 y no llama a Stripe', async () => {
    const { db } = fakeDb({ 'cards.select.single': { data: CARD, error: null } });
    expect((await makeCheckoutHandler(stripe, db)(body({ plan: 'semanal' }))).statusCode).toBe(400);
    clearEnv();
    expect((await makeCheckoutHandler(stripe, db)(body({ plan: 'mensual' }))).statusCode).toBe(503);
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('token malo → 401; B2B → 409; ya suscrito → 409 con manage', async () => {
    const { db } = fakeDb({ 'cards.select.single': { data: null, error: null } });
    expect((await makeCheckoutHandler(stripe, db)(body({ plan: 'mensual' }))).statusCode).toBe(401);
    const { db: db2 } = fakeDb({ 'cards.select.single': { data: Object.assign({}, CARD, { organization_id: 'org1' }), error: null } });
    expect((await makeCheckoutHandler(stripe, db2)(body({ plan: 'mensual' }))).statusCode).toBe(409);
    const sub = Object.assign({}, CARD, { kit_until: '2099-01-01', kit_source: 'stripe', kit_stripe_subscription_id: 'sub_1', kit_stripe_customer_id: 'cus_1' });
    const { db: db3 } = fakeDb({ 'cards.select.single': { data: sub, error: null } });
    const r = await makeCheckoutHandler(stripe, db3)(body({ plan: 'anual' }));
    expect(r.statusCode).toBe(409);
    expect(JSON.parse(r.body).manage).toBe(true);
  });

  it('si ya era cliente, reutiliza el customer de Stripe', async () => {
    const { db } = fakeDb({ 'cards.select.single': { data: Object.assign({}, CARD, { kit_stripe_customer_id: 'cus_9' }), error: null } });
    await makeCheckoutHandler(stripe, db)(body({ plan: 'mensual' }));
    const p = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(p.customer).toBe('cus_9');
    expect(p.customer_email).toBeUndefined();
  });

  it('portal: solo con cliente de Stripe', async () => {
    const { db } = fakeDb({ 'cards.select.single': { data: CARD, error: null } });
    expect((await makePortalHandler(stripe, db)(body({}))).statusCode).toBe(409);
    const { db: db2 } = fakeDb({ 'cards.select.single': { data: Object.assign({}, CARD, { kit_stripe_customer_id: 'cus_1' }), error: null } });
    const r = await makePortalHandler(stripe, db2)(body({}));
    expect(r.statusCode).toBe(200);
    expect(stripe.billingPortal.sessions.create.mock.calls[0][0]).toMatchObject({ customer: 'cus_1', locale: 'es' });
  });
});

describe('lib/kit-webhook', () => {
  const NOW = new Date('2027-01-05T10:00:00Z');
  afterEach(clearEnv);

  it('reconoce sus eventos y no los del B2B', () => {
    expect(KW.isKitSession({ metadata: { kind: 'kit' } })).toBe(true);
    expect(KW.isKitSession({ metadata: { kind: 'org-subscription' } })).toBe(false);
    expect(KW.isKitSubscription({ metadata: { kind: 'kit' } })).toBe(true);
    expect(KW.isKitInvoice({ subscription_details: { metadata: { kind: 'kit' } } })).toBe(true);
    expect(KW.isKitInvoice({ parent: { subscription_details: { metadata: { kind: 'kit' } } } })).toBe(true);
    expect(KW.isKitInvoice({ subscription_details: { metadata: {} } })).toBe(false);
  });

  it('checkout completado: guarda cliente, suscripción y plan y da acceso ya', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': { data: CARD, error: null } });
    const r = await KW.handleKitCheckoutCompleted({ db, session: { customer: 'cus_1', subscription: 'sub_1', metadata: { kind: 'kit', slug: 'pepe', plan: 'trimestral' } }, now: NOW });
    expect(r.ok).toBe(true);
    const upd = log.find(q => q.op === 'update').patch;
    expect(upd).toMatchObject({ kit_source: 'stripe', kit_stripe_customer_id: 'cus_1', kit_stripe_subscription_id: 'sub_1', kit_plan: 'trimestral' });
    expect(new Date(upd.kit_until) > new Date('2027-04-05')).toBe(true);
  });

  it('suscripción activa: Kit hasta el fin del periodo + 3 días; plan según el Price', async () => {
    withEnv(PRICES);
    const end = Math.floor(new Date('2027-02-05T10:00:00Z').getTime() / 1000);
    const { db, log } = fakeDb({ 'cards.select.single': { data: Object.assign({}, CARD, { kit_stripe_subscription_id: 'sub_1' }), error: null } });
    const r = await KW.handleKitSubscription({ db, subscription: { id: 'sub_1', status: 'active', customer: 'cus_1', metadata: { kind: 'kit', slug: 'pepe', plan: 'mensual' }, items: { data: [{ current_period_end: end, price: { id: 'price_a' } }] } }, now: NOW });
    expect(r).toMatchObject({ ok: true, kit: 'active' });
    const upd = log.find(q => q.op === 'update').patch;
    expect(upd.kit_until).toBe('2027-02-08T10:00:00.000Z');
    expect(upd.kit_plan).toBe('anual');
  });

  it('cancelada: el Kit sigue hasta el final de lo pagado, sin margen', async () => {
    const end = Math.floor(new Date('2027-02-05T10:00:00Z').getTime() / 1000);
    const { db, log } = fakeDb({ 'cards.select.single': { data: Object.assign({}, CARD, { kit_stripe_subscription_id: 'sub_1' }), error: null } });
    const r = await KW.handleKitSubscription({ db, subscription: { id: 'sub_1', status: 'canceled', current_period_end: end, metadata: { kind: 'kit', slug: 'pepe' } }, deleted: true, now: NOW });
    expect(r.kit).toBe('ended');
    expect(log.find(q => q.op === 'update').patch.kit_until).toBe('2027-02-05T10:00:00.000Z');
  });

  it('una suscripción vieja no pisa a la nueva', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': (q) => (q.filters.some(f => f[1] === 'kit_stripe_subscription_id') ? { data: null } : { data: Object.assign({}, CARD, { kit_stripe_subscription_id: 'sub_new' }) }) });
    const r = await KW.handleKitSubscription({ db, subscription: { id: 'sub_old', status: 'canceled', metadata: { kind: 'kit', slug: 'pepe' } }, deleted: true, now: NOW });
    expect(r.ok).toBe(false);
    expect(log.some(q => q.op === 'update')).toBe(false);
  });

  it('invoice.paid: factura con IVA incluido y email con el PDF; idempotente', async () => {
    const email = { emails: { send: vi.fn(async () => ({})) } };
    const card = Object.assign({}, CARD, { kit_plan: 'anual', kit_stripe_subscription_id: 'sub_1' });
    const { db, log } = fakeDb({ 'cards.select.single': { data: card, error: null } });
    const inv = { id: 'in_1', amount_paid: 6000, billing_reason: 'subscription_create', subscription: 'sub_1', subscription_details: { metadata: { kind: 'kit', slug: 'pepe' } } };
    const r = await KW.handleKitInvoicePaid({ db, emailClient: email, invoice: inv, siteUrl: 'https://perfilapro.es' });
    expect(r).toMatchObject({ ok: true, email_sent: true });
    const ins = log.find(q => q.table === 'facturas' && q.op === 'insert').row;
    expect(ins).toMatchObject({ plan: 'kit_anual', total: 60, base_imponible: 49.59, iva: 10.41, stripe_payment_id: 'in_1' });
    const msg = email.emails.send.mock.calls[0][0];
    expect(msg.subject).toBe('Kit del Autónomo activado · tu factura');
    expect(msg.attachments[0].filename).toMatch(/^factura-FAC-/);
    expect(msg.html).toContain('/es/presupuestos?slug=pepe&amp;token=tok'.replace('&amp;', '&'));

    const { db: db2, log: log2 } = fakeDb({ 'cards.select.single': { data: card, error: null }, 'facturas.select.single': { data: { numero_factura: 'FAC-2027-0001' }, error: null } });
    const r2 = await KW.handleKitInvoicePaid({ db: db2, emailClient: email, invoice: inv, siteUrl: 'x' });
    expect(r2.replayed).toBe(true);
    expect(log2.some(q => q.op === 'insert')).toBe(false);
  });

  it('cobro de 0 € (cupón del 100 %): sin factura', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': { data: CARD, error: null } });
    const r = await KW.handleKitInvoicePaid({ db, emailClient: null, invoice: { id: 'in_0', amount_paid: 0, subscription_details: { metadata: { kind: 'kit', slug: 'pepe' } } }, siteUrl: 'x' });
    expect(r.kit).toBe('no_charge');
    expect(log.some(q => q.op === 'insert')).toBe(false);
  });
});

describe('stripe-webhook · enrutado del Kit', () => {
  it('los eventos del Kit no caen en el carril B2B', async () => {
    const { makeHandler } = await import('../netlify/functions/stripe-webhook.js');
    const card = Object.assign({}, CARD, { kit_stripe_subscription_id: 'sub_1', kit_plan: 'mensual' });
    const events = [
      { type: 'customer.subscription.updated', data: { object: { id: 'sub_1', status: 'active', metadata: { kind: 'kit', slug: 'pepe' }, current_period_end: 1893456000 } } },
      { type: 'invoice.paid', data: { object: { id: 'in_1', amount_paid: 800, subscription: 'sub_1', subscription_details: { metadata: { kind: 'kit', slug: 'pepe' } } } } },
      { type: 'checkout.session.completed', data: { object: { customer: 'cus_1', subscription: 'sub_1', metadata: { kind: 'kit', slug: 'pepe', plan: 'mensual' } } } },
    ];
    for (const ev of events) {
      const { db, log } = fakeDb({ 'cards.select.single': { data: card, error: null } });
      const stripe = { webhooks: { constructEvent: () => ev } };
      const res = await makeHandler(stripe, db, { emails: { send: vi.fn(async () => ({})) } })({ httpMethod: 'POST', headers: { 'stripe-signature': 'x' }, body: '{}' });
      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body).ok).toBe(true);
      expect(log.some(q => q.table === 'organizations' || q.table === 'org_invoices')).toBe(false);
    }
  });
});

describe('kit-checkout sin la migración 055', () => {
  it('autentica igual y abre el checkout', async () => {
    _resetRateLimit(); withEnv(PRICES);
    let n = 0;
    const { db } = fakeDb({ 'cards.select.single': () => (n++ === 0 ? { data: null, error: { message: 'column cards.kit_stripe_customer_id does not exist' } } : { data: CARD, error: null }) });
    const stripe = { checkout: { sessions: { create: vi.fn(async () => ({ url: 'u' })) } } };
    expect((await makeCheckoutHandler(stripe, db)(body({ plan: 'mensual' }))).statusCode).toBe(200);
    clearEnv();
  });
});
