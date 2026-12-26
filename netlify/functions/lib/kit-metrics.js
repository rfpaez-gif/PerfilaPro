'use strict';

// Cuatro medidas del Kit para el panel del founder (cierre 26/12):
//   altas            autónomos dados de alta
//   primer_creado    de ellos, cuántos han creado al menos un presupuesto
//   primer_enviado   cuántos han enviado al menos uno («Enviar por WhatsApp»:
//                    se sabe que lo pulsó, no si llegó a mandar el mensaje)
//   segundo_7d       cuántos crearon un segundo presupuesto en los 7 días
//                    siguientes al primero
// Solo recuentos: no se lee nada de los clientes finales. Quedan fuera las
// tarjetas de ejemplo (demo-*), las de equipos/clubes y las del founder.

const { founderEmails, isFounderEmail } = require('./founder');

const DAY = 864e5;

function isCountedCard(c, founders) {
  if (!c || !c.slug || c.deleted_at) return false;
  if (String(c.slug).startsWith('demo-')) return false;
  if (c.organization_id) return false;
  if (c.card_kind && c.card_kind !== 'autonomo') return false;
  if (isFounderEmail(c.email, founders)) return false;
  return true;
}

function computeKitFunnel(cards, quotes, { now = new Date(), founders = founderEmails() } = {}) {
  const counted = new Set((cards || []).filter(c => isCountedCard(c, founders)).map(c => c.slug));
  const bySlug = new Map();
  for (const q of quotes || []) {
    if (!counted.has(q.card_slug)) continue;
    if (!bySlug.has(q.card_slug)) bySlug.set(q.card_slug, []);
    bySlug.get(q.card_slug).push(q);
  }
  let creado = 0, enviado = 0, segundo = 0, esperando = 0;
  for (const list of bySlug.values()) {
    creado++;
    if (list.some(q => q.sent_at)) enviado++;
    const t = list.map(q => new Date(q.created_at).getTime()).filter(n => !isNaN(n)).sort((a, b) => a - b);
    if (t.length >= 2 && t[1] - t[0] <= 7 * DAY) segundo++;
    else if (t.length === 1 && now.getTime() - t[0] < 7 * DAY) esperando++;
  }
  return { altas: counted.size, primer_creado: creado, primer_enviado: enviado, segundo_7d: segundo, segundo_pendientes: esperando };
}

module.exports = { computeKitFunnel, isCountedCard };
