'use strict';

// Kit del Autónomo · acceso a los presupuestos (migración 053).
// Gratis: los FREE_QUOTES primeros presupuestos de cada tarjeta. Después,
// hace falta el Kit (kit_until en el futuro). Las tarjetas de prueba del
// founder llevan kit_source='prueba' y no caducan.

const { isProdUrl } = require('./entorno');

const FREE_QUOTES = 5;
const PRUEBA_UNTIL = '2099-12-31T23:59:59.000Z';
const SOURCES = ['prueba', 'manual', 'stripe'];

// Planes del Kit (decisión del founder, 29/11). Precios con IVA incluido:
// lo que se cobra es exactamente `total`. Cada plan se cobra con un Price
// recurrente de Stripe cuyo id va en la variable de entorno `env`; si
// ninguno está configurado, el aviso del editor cae al email de siempre y
// el founder activa el Kit a mano desde el admin.
const PLANS = {
  mensual:    { months: 1,  total: 8,  env: 'STRIPE_PRICE_KIT_MONTHLY' },
  trimestral: { months: 3,  total: 20, env: 'STRIPE_PRICE_KIT_QUARTERLY' },
  anual:      { months: 12, total: 60, env: 'STRIPE_PRICE_KIT_ANNUAL' },
};
const PLAN_IDS = Object.keys(PLANS);
const KIND = 'kit'; // metadata.kind del checkout y de la suscripción en Stripe

// Texto corto del precio (aviso del editor y mailto).
const PRICE = { es: '8 € al mes o 60 € al año, IVA incluido', ca: '8 € al mes o 60 € l’any, IVA inclòs' };
const CONTACT_EMAIL = 'hola@perfilapro.es';

const r2 = n => Math.round(n * 100) / 100;

// En producción el pago online está apagado hasta que el founder pone
// KIT_PAGO_ONLINE=1, y además exige la clave real de Stripe: con una de prueba,
// la página de pago no admite tarjetas de verdad. Mientras, se ofrece el email.
const canCharge = env => !isProdUrl(env.SUPABASE_URL)
  || (env.KIT_PAGO_ONLINE === '1' && /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY || ''));

// Plan de un Price ya cobrado. No mira canCharge: apagar el pago online no
// puede estropear las suscripciones que ya existan.
const planFromPriceId = (priceId, env = process.env) =>
  (priceId && PLAN_IDS.find(id => env[PLANS[id].env] === priceId)) || undefined;

function priceIdFor(plan, env = process.env) {
  if (!canCharge(env)) return null;
  const p = PLANS[plan];
  return p && env[p.env] ? env[p.env] : null;
}

// Lo que el editor necesita para pintar los planes: importe, equivalente
// al mes, ahorro frente al mensual y si se puede pagar online.
function planList(env = process.env) {
  const monthly = PLANS.mensual.total;
  return PLAN_IDS.map((id) => {
    const p = PLANS[id];
    return {
      id, months: p.months, total: p.total,
      per_month: r2(p.total / p.months),
      saving: r2(monthly * p.months - p.total),
      online: !!priceIdFor(id, env),
    };
  });
}

function kitStatus(card, now = new Date()) {
  const until = card && card.kit_until ? new Date(card.kit_until) : null;
  const active = !!(until && until > now);
  const used = Math.max(0, Number(card && card.kit_free_used) || 0);
  const freeLeft = active ? null : Math.max(0, FREE_QUOTES - used);
  return {
    active,
    source: active ? (card.kit_source || 'manual') : null,
    until: active ? until.toISOString() : null,
    unlimited: active && card.kit_source === 'prueba',
    free_total: FREE_QUOTES,
    free_used: used,
    free_left: freeLeft,
    can_create: active || freeLeft > 0,
  };
}

// Patch para cards según lo que elija el founder en el admin.
//   mode 'prueba'          → ilimitado, sin caducidad
//   mode 'meses', months n → Kit desde hoy (o desde el final del actual) n meses
//   mode 'quitar'          → sin Kit (vuelve a la cuota gratis que le quede)
function kitPatch(card, { mode, months }, now = new Date()) {
  if (mode === 'prueba') return { kit_until: PRUEBA_UNTIL, kit_source: 'prueba' };
  if (mode === 'quitar') return { kit_until: null, kit_source: null };
  if (mode === 'meses') {
    const n = Math.round(Number(months));
    if (!Number.isFinite(n) || n < 1 || n > 36) return null;
    const cur = card && card.kit_until && card.kit_source !== 'prueba' ? new Date(card.kit_until) : null;
    const from = cur && cur > now ? cur : now;
    const until = new Date(from);
    until.setUTCMonth(until.getUTCMonth() + n);
    return { kit_until: until.toISOString(), kit_source: 'manual' };
  }
  return null;
}

module.exports = { FREE_QUOTES, PRUEBA_UNTIL, SOURCES, PLANS, PLAN_IDS, KIND, PRICE, CONTACT_EMAIL, priceIdFor, planFromPriceId, planList, kitStatus, kitPatch };
