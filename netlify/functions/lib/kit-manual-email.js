'use strict';

// Correo al autónomo cuando el founder le activa el Kit a mano (set_kit,
// modo «meses»). No lleva factura: con el pago online la manda kit-webhook.

const { buildEmailLayout, COLORS } = require('./email-layout');
const { ensureEditToken } = require('./quote-requests');
const { LIMITES } = require('./ai-limit');

const T = {
  es: {
    subject: 'Tu Kit del Autónomo ya está activo',
    title: 'Ya tienes el Kit del Autónomo',
    until: d => `Lo tienes activo hasta el <strong>${d}</strong>.`,
    items: u => ['Presupuestos y facturas proforma sin límite.', `Ayuda de la IA para prepararlos: hasta ${u.mes} usos al mes y ${u.dia} al día.`, 'Todo lo que ya tenías sigue igual: tu mini web, tus peticiones y tu registro de trabajos.'],
    cta: 'Ir a mis presupuestos',
    volver: 'Otro día, entra desde perfilapro.es',
    pie: 'No se renueva solo. Si quieres seguir o tienes cualquier duda, responde a este correo.',
    locale: 'es-ES',
  },
  ca: {
    subject: 'El teu Kit de l’Autònom ja està actiu',
    title: 'Ja tens el Kit de l’Autònom',
    until: d => `El tens actiu fins al <strong>${d}</strong>.`,
    items: u => ['Pressupostos i factures proforma sense límit.', `Ajuda de la IA per preparar-los: fins a ${u.mes} usos al mes i ${u.dia} al dia.`, 'Tot el que ja tenies continua igual: la teva miniweb, les teves peticions i el teu registre de feines.'],
    cta: 'Anar als meus pressupostos',
    volver: 'Un altre dia, entra des de perfilapro.es',
    pie: 'No es renova sol. Si vols continuar o tens cap dubte, respon a aquest correu.',
    locale: 'ca-ES',
  },
};

function buildKitManualEmail({ card, until, siteUrl }) {
  const lang = card.idioma === 'ca' ? 'ca' : 'es';
  const t = T[lang];
  const fecha = new Date(until).toLocaleDateString(t.locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });
  const url = `${siteUrl}/${lang}/presupuestos?slug=${encodeURIComponent(card.slug)}&token=${encodeURIComponent(card.edit_token || '')}`;
  const bodyHtml = `
    <p style="margin:0 0 14px;font-size:16px;line-height:1.6;color:${COLORS.ink}">${t.until(fecha)}</p>
    <ul style="margin:0 0 22px;padding-left:20px;font-size:15px;line-height:1.7;color:${COLORS.ink}">${t.items({ dia: LIMITES.pago_dia, mes: LIMITES.pago_mes }).map(x => `<li>${x}</li>`).join('')}</ul>
    <p style="margin:0 0 18px"><a href="${url}" style="display:inline-block;background:${COLORS.accent};color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px">${t.cta}</a></p>
    <p style="margin:0 0 14px;font-size:14px"><a href="${siteUrl}/${lang}/entrar" style="color:${COLORS.accent};font-weight:700">${t.volver}</a></p>
    <p style="margin:0;font-size:13px;line-height:1.5;color:${COLORS.inkSoft}">${t.pie}</p>`;
  return { subject: t.subject, html: buildEmailLayout({ preheader: t.title, title: t.title, bodyHtml, siteUrl, idioma: lang }) };
}

// Nunca lanza: el Kit ya está guardado. Devuelve si el correo ha salido.
async function sendKitManualEmail({ db, emailClient, card, until, siteUrl }) {
  if (!card.email || !emailClient) return false;
  try {
    const fresh = await ensureEditToken(db, card);
    const { subject, html } = buildKitManualEmail({ card: fresh, until, siteUrl });
    const r = await emailClient.emails.send({ from: 'PerfilaPro <hola@perfilapro.es>', to: card.email, subject, html });
    if (r && r.error) throw new Error(r.error.message);
    return true;
  } catch (err) {
    console.error('set_kit: el correo no ha salido:', err.message);
    return false;
  }
}

module.exports = { buildKitManualEmail, sendKitManualEmail };
