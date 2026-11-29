'use strict';

// Kit del Autónomo · acceso a los presupuestos (migración 053).
// Gratis: los FREE_QUOTES primeros presupuestos de cada tarjeta. Después,
// hace falta el Kit (kit_until en el futuro). Las tarjetas de prueba del
// founder llevan kit_source='prueba' y no caducan.

const FREE_QUOTES = 5;
const PRUEBA_UNTIL = '2099-12-31T23:59:59.000Z';
const SOURCES = ['prueba', 'manual', 'stripe'];

// Texto del precio en el aviso. Hasta que exista el cobro en Stripe, el
// autónomo lo pide por email y el founder lo activa a mano.
// Con IVA incluido (decisión del founder, 29/11).
const PRICE = { es: '6 € al mes, IVA incluido', ca: '6 € al mes, IVA inclòs' };
const CONTACT_EMAIL = 'hola@perfilapro.es';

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

module.exports = { FREE_QUOTES, PRUEBA_UNTIL, SOURCES, PRICE, CONTACT_EMAIL, kitStatus, kitPatch };
