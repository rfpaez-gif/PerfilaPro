'use strict';

// «Pedir presupuesto con fotos» (Fase 1 del Kit del Autónomo) · lógica
// compartida por quote-request (público), quote-requests (autónomo) y
// purge-quote-requests (cron). Sin acceso a BD: funciones puras, testeables.
//
// Roles RGPD: el autónomo es responsable de los datos de su cliente y
// PerfilaPro encargado. Base legal 6.1.b (medidas precontractuales a
// petición del interesado): el formulario pide «He leído la información»,
// no un consentimiento. Ver migración 051.

const { cardKindOf } = require('./card-kind');
const { normalizeSpanishPhone } = require('./phone-utils');
const { buildEmailLayout, COLORS } = require('./email-layout');

const BUCKET = 'QuoteRequests';
const RETENTION_DAYS = 60;
const MAX_FOTOS = 4;
const MAX_FOTO_BYTES = 1024 * 1024;
const URGENCIAS = ['urgente', 'semana', 'sin_prisa'];
const ESTADOS = ['nueva', 'vista', 'respondida', 'descartada'];
const MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function isQuoteActive() {
  return process.env.QUOTE_REQUESTS_ACTIVE === '1';
}

function stripTags(s) {
  return String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

// ¿Esta mini web puede recibir peticiones? Solo autónomos propios: no
// miembros de una organización (su contacto lo gestiona la org), no
// fichas de jugadores/staff de clubes, no cards demo-* (material de
// marketing), no fichas ocultas, y solo si hay un email donde avisar.
function cardAcceptsQuotes(card) {
  if (!card) return false;
  if (!['active', 'free'].includes(card.status)) return false;
  if (card.deleted_at) return false;
  if (card.public_card === false) return false;
  if (cardKindOf(card) !== 'autonomo') return false;
  if (card.organization_id) return false;
  if (typeof card.slug === 'string' && card.slug.startsWith('demo-')) return false;
  if (!card.email || !String(card.email).includes('@')) return false;
  return true;
}

// Perfil de ejemplo (demo-*): enseña el mismo formulario, pero no recibe nada.
// El POST lo rechaza igual que siempre, porque cardAcceptsQuotes sigue en false.
function isExampleCard(card) {
  return !!card && typeof card.slug === 'string' && card.slug.startsWith('demo-')
    && cardAcceptsQuotes(Object.assign({}, card, { slug: 'x', email: 'x@x' }));
}

// «Grifos · 30€» → «Grifos»: el cliente elige el servicio, no el precio.
function serviceNames(card) {
  const out = (Array.isArray(card && card.servicios) ? card.servicios : [])
    .map(s => stripTags(s).replace(/^(.+?)[\s·\-–]+\d[\d.,€\s/h]*$/, '$1').slice(0, 80).trim())
    .filter(Boolean);
  return [...new Set(out)];
}

// El servicio elegido va delante del texto (sin columna nueva): así sale en el
// correo, en el editor y en el borrador con IA. Solo vale uno de los suyos.
function textWithService(card, servicio, texto) {
  const s = serviceNames(card).find(x => x === servicio);
  if (!s) return texto;
  return `${card.idioma === 'ca' ? 'Servei' : 'Servicio'}: ${s}.${texto ? ' ' + texto : ''}`.slice(0, 1500);
}

// Comprueba la firma real del archivo, no solo el content-type declarado.
function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const ERR = {
  es: {
    nombre: 'Pon tu nombre.',
    telefono: 'Pon un teléfono válido para que te puedan contestar.',
    poblacion: 'Pon tu población.',
    contenido: 'Cuenta qué necesitas o añade alguna foto.',
    ack: 'Marca la casilla de información para poder enviar.',
    fotos: `Puedes enviar como máximo ${MAX_FOTOS} fotos.`,
    foto: 'Alguna foto no es válida o pesa demasiado. Prueba con otra.',
  },
  ca: {
    nombre: 'Posa el teu nom.',
    telefono: 'Posa un telèfon vàlid perquè et puguin respondre.',
    poblacion: 'Posa la teva població.',
    contenido: 'Explica què necessites o afegeix alguna foto.',
    ack: 'Marca la casella d’informació per poder enviar.',
    fotos: `Pots enviar com a màxim ${MAX_FOTOS} fotos.`,
    foto: 'Alguna foto no és vàlida o pesa massa. Prova amb una altra.',
  },
};

// Valida el cuerpo del formulario. No toca BD ni storage.
// Devuelve { spam:true } (honeypot), { error } o { value }.
function validateQuoteRequest(body) {
  const b = body && typeof body === 'object' ? body : {};
  const idioma = b.idioma === 'ca' ? 'ca' : 'es';
  const E = ERR[idioma];
  if (b.website) return { spam: true };

  const nombre = stripTags(b.nombre).slice(0, 80);
  if (!nombre) return { error: E.nombre, idioma };

  const tel = normalizeSpanishPhone(String(b.telefono || ''));
  if (!tel.ok) return { error: E.telefono, idioma };

  const direccion = stripTags(b.direccion).slice(0, 160);
  if (!direccion) return { error: E.poblacion, idioma };
  const servicio = stripTags(b.servicio).slice(0, 80) || null;
  const texto = String(b.texto == null ? '' : b.texto).replace(/<[^>]*>/g, '').trim().slice(0, 1500) || null;
  const urgencia = URGENCIAS.includes(b.urgencia) ? b.urgencia : 'semana';

  const rawFotos = Array.isArray(b.fotos) ? b.fotos : [];
  if (rawFotos.length > MAX_FOTOS) return { error: E.fotos, idioma };
  const fotos = [];
  for (const f of rawFotos) {
    if (!f || typeof f.base64 !== 'string') return { error: E.foto, idioma };
    const buf = Buffer.from(f.base64.replace(/^data:[^,]+,/, ''), 'base64');
    if (!buf.length || buf.length > MAX_FOTO_BYTES) return { error: E.foto, idioma };
    const mime = sniffImage(buf);
    if (!mime) return { error: E.foto, idioma };
    fotos.push({ buffer: buf, contentType: mime, ext: MIME_EXT[mime] });
  }

  if (!texto && !fotos.length) return { error: E.contenido, idioma };
  if (b.info_ack !== true) return { error: E.ack, idioma };

  return { value: { nombre, telefono: tel.e164, direccion, servicio, texto, urgencia, fotos, idioma } };
}

function fotoPath(slug, id, n, ext) {
  return `${slug}/${id}/${n + 1}.${ext}`;
}

// ── Email al autónomo ────────────────────────────────────────
const URG_LABEL = {
  es: { urgente: 'Urgente', semana: 'Esta semana', sin_prisa: 'Cuando se pueda' },
  ca: { urgente: 'Urgent', semana: 'Aquesta setmana', sin_prisa: 'Quan es pugui' },
};

const NOTIFY_STRINGS = {
  es: {
    subject: (n) => `${n} te pide presupuesto`,
    preheader: 'Nueva petición de presupuesto desde tu mini web',
    title: (n) => `${n} te pide presupuesto`,
    lead: 'Te ha llegado una petición desde tu mini web de PerfilaPro.',
    fotos: (k) => k ? `${k} foto${k > 1 ? 's' : ''} adjunta${k > 1 ? 's' : ''}` : 'Sin fotos',
    tel: 'Teléfono',
    dir: 'Dónde',
    urg: 'Cuándo',
    cta: 'Ver la petición y las fotos →',
    wa: 'Contestar por WhatsApp →',
    note: 'Por privacidad, las fotos solo se ven en tu editor y se borran a los 60 días. Contesta tú directamente al cliente.',
  },
  ca: {
    subject: (n) => `${n} et demana pressupost`,
    preheader: 'Nova petició de pressupost des de la teva mini web',
    title: (n) => `${n} et demana pressupost`,
    lead: 'T’ha arribat una petició des de la teva mini web de PerfilaPro.',
    fotos: (k) => k ? `${k} foto${k > 1 ? 's' : ''} adjunta${k > 1 ? 'des' : 'da'}` : 'Sense fotos',
    tel: 'Telèfon',
    dir: 'On',
    urg: 'Quan',
    cta: 'Veure la petició i les fotos →',
    wa: 'Respondre per WhatsApp →',
    note: 'Per privacitat, les fotos només es veuen al teu editor i s’esborren als 60 dies. Respon tu directament al client.',
  },
};

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// 34644888999 → +34 644 88 89 99 (legible en el email).
function fmtTel(e164) {
  const d = String(e164 || '').replace(/\D/g, '');
  const local = d.length === 11 && d.startsWith('34') ? d.slice(2) : d;
  return /^\d{9}$/.test(local) ? `+34 ${local.replace(/(\d{3})(\d{2})(\d{2})(\d{2})/, '$1 $2 $3 $4')}` : `+${d}`;
}

function waReplyText({ cliente, autonomo, idioma }) {
  const first = String(cliente || '').split(' ')[0];
  const yo = String(autonomo || '').split(' ')[0];
  return idioma === 'ca'
    ? `Hola${first ? ' ' + first : ''}, sóc ${yo}. He vist la teva petició de pressupost a PerfilaPro. `
    : `Hola${first ? ' ' + first : ''}, soy ${yo}. He visto tu petición de presupuesto en PerfilaPro. `;
}

function buildQuoteNotifyEmail({ card, req, editUrl }) {
  const lang = card.idioma === 'ca' ? 'ca' : 'es';
  const T = NOTIFY_STRINGS[lang];
  const nFotos = (req.fotos || []).length;
  const wa = `https://wa.me/${escHtml(req.telefono)}?text=${encodeURIComponent(waReplyText({ cliente: req.nombre, autonomo: card.nombre, idioma: lang }))}`;
  const row = (k, v) => v ? `<tr><td style="padding:6px 0;color:${COLORS.inkSoft};font-size:13px;width:90px;vertical-align:top">${k}</td><td style="padding:6px 0;font-size:15px;color:${COLORS.ink}">${v}</td></tr>` : '';
  const bodyHtml = `
            <p style="margin:0 0 18px;font-size:15px;color:${COLORS.inkSoft};line-height:1.6">${T.lead}</p>
            ${req.texto ? `<p style="margin:0 0 18px;padding:14px 16px;background:${COLORS.bg};border-radius:10px;font-size:15px;line-height:1.55;color:${COLORS.ink}">«${escHtml(req.texto)}»</p>` : ''}
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px">
              ${row(T.tel, escHtml(fmtTel(req.telefono)))}
              ${row(T.dir, escHtml(req.direccion || ''))}
              ${row(T.urg, escHtml(URG_LABEL[lang][req.urgencia] || ''))}
              ${row('📷', escHtml(T.fotos(nFotos)))}
            </table>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px">
              <tr><td align="center">
                <a href="${escHtml(editUrl)}" style="display:inline-block;background:${COLORS.accent};color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;padding:14px 28px;border-radius:100px">${T.cta}</a>
              </td></tr>
              <tr><td align="center" style="padding-top:12px">
                <a href="${wa}" style="font-size:14px;font-weight:700;color:${COLORS.ink}">${T.wa}</a>
              </td></tr>
            </table>
            <p style="margin:18px 0 0;font-size:12.5px;color:${COLORS.inkSoft};line-height:1.6">${T.note}</p>`;
  return {
    subject: T.subject(req.nombre),
    html: buildEmailLayout({ preheader: T.preheader, title: T.title(req.nombre), bodyHtml, idioma: lang }),
  };
}

function editUrlFor(card, siteUrl) {
  const lang = card.idioma === 'ca' ? 'ca' : 'es';
  const tokenOk = tokenIsValid(card);
  return tokenOk
    ? `${siteUrl}/${lang}/editar?slug=${encodeURIComponent(card.slug)}&token=${encodeURIComponent(card.edit_token)}#peticiones`
    : `${siteUrl}/${lang}/editar?slug=${encodeURIComponent(card.slug)}#peticiones`;
}

// El email de aviso tiene que abrir las peticiones de un toque. Si el
// edit_token del autónomo ha caducado, se genera uno nuevo (7 días, igual que
// send-edit-link): va al mismo buzón del dueño, así que no abre nada nuevo.
// Solo rota si está caducado o falta, para no invalidar un enlace en uso.
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
function tokenIsValid(card, now = new Date()) {
  return !!card.edit_token && (!card.edit_token_expires_at || new Date(card.edit_token_expires_at) > now);
}
async function ensureEditToken(db, card, now = new Date()) {
  if (tokenIsValid(card, now)) return card;
  const token = require('crypto').randomBytes(32).toString('hex');
  const expires = new Date(now.getTime() + TOKEN_TTL_MS).toISOString();
  const { error } = await db.from('cards').update({ edit_token: token, edit_token_expires_at: expires }).eq('slug', card.slug);
  if (error) return card;
  return Object.assign({}, card, { edit_token: token, edit_token_expires_at: expires });
}

function retentionCutoff(now = new Date()) {
  return new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

const json = (statusCode, obj, headers = {}) => ({
  statusCode,
  headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' }, headers),
  body: JSON.stringify(obj),
});

module.exports = {
  BUCKET, RETENTION_DAYS, MAX_FOTOS, MAX_FOTO_BYTES, URGENCIAS, ESTADOS,
  isQuoteActive, cardAcceptsQuotes, isExampleCard, serviceNames, textWithService, validateQuoteRequest, sniffImage, fotoPath,
  buildQuoteNotifyEmail, waReplyText, editUrlFor, ensureEditToken, retentionCutoff, json, URG_LABEL,
};
