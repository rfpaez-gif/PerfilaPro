'use strict';

// Kit del Autónomo · Fase 2a · presupuestos. Lógica pura compartida por
// quotes (autónomo), quote-page / quote-respond (cliente) y quote-pdf.
// La petición (lib/quote-requests) la manda el cliente; el presupuesto lo
// prepara y manda el autónomo. Ver migración 052.

const crypto = require('crypto');
const { buildEmailLayout, COLORS } = require('./email-layout');
const MAT = require('./materials');
const { r2, lineTotal, sumLines, esDescuento } = require('./money');

const TIPOS = ['material', 'mano_obra', 'desplazamiento', 'otro'];
const UNIDADES = ['ud', 'h', 'm', 'm2', 'servicio'];
const IVAS = [21, 10, 4, 0];
const ESTADOS = ['borrador', 'enviado', 'visto', 'aceptado', 'rechazado', 'anulado'];
const MAX_PARTIDAS = 40;
const TIPOS_DOC = ['presupuesto', 'nota'];
// Conservación. Un presupuesto sin aceptar o un borrador: 365 días. Un trabajo
// (proforma enviada o presupuesto aceptado): hasta el 31/12 del quinto año
// siguiente. Hacienda tiene 4 años desde que acaba el plazo de declarar (art.
// 66-67 LGT) y la renta de un año se declara en junio del siguiente: un trabajo
// de 2026 se puede revisar hasta mediados de 2031.
const RETENTION_DAYS = 365;
const WORK_RETENTION_YEARS = 5;

function stripTags(s) {
  return String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}
function stripTagsMultiline(s) {
  return String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
function num(v, min, max) {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  if (!Number.isFinite(n)) return min;
  return r2(Math.min(max, Math.max(min, n)));
}

// Normaliza las líneas que llegan del editor o de la IA. Nunca lanza:
// descarta lo que no tiene concepto y acota cantidades y precios.
function sanitizePartidas(arr) {
  if (!Array.isArray(arr)) return [];
  const lineas = arr.filter(p => !esDescuento(p)).slice(0, MAX_PARTIDAS).map((p) => {
    if (!p || typeof p !== 'object') return null;
    if (MAT.isBlock(p)) return MAT.sanitizeBlock(p);
    const concepto = stripTags(p.concepto).slice(0, 120);
    if (!concepto) return null;
    return Object.assign({
      concepto,
      tipo: TIPOS.includes(p.tipo) ? p.tipo : 'otro',
      cantidad: num(p.cantidad, 0, 100000),
      unidad: UNIDADES.includes(p.unidad) ? p.unidad : 'ud',
      precio: num(p.precio, 0, 1000000),
      estimado: p.estimado === true,
    }, MAT.costeDe(p));
  }).filter(Boolean);
  // Nunca baja de 0 €: si se quitan líneas, el descuento se recorta.
  const d = arr.find(esDescuento);
  const dto = d ? r2(Math.min(Math.abs(Number(d.precio)) || 0, sumLines(lineas))) : 0;
  if (dto > 0) lineas.push({ concepto: stripTags(d.concepto).slice(0, 120) || 'Descuento acordado', tipo: 'descuento', cantidad: 1, unidad: 'servicio', precio: -dto, estimado: false });
  return lineas;
}

function totals(q) {
  const base = Math.max(0, sumLines((q.partidas || []).map(p => ({ cantidad: num(p.cantidad, 0, 1e5), precio: num(p.precio, esDescuento(p) ? -1e12 : 0, 1e6) }))));
  const ivaPct = IVAS.includes(Number(q.iva)) ? Number(q.iva) : 21;
  const iva = r2(base * ivaPct / 100);
  return { base, iva_pct: ivaPct, iva, total: r2(base + iva) };
}

// Campos que el autónomo puede tocar. Lo que no está aquí se ignora.
function sanitizePatch(body) {
  const b = body || {};
  const out = {};
  const txt = (k, max) => { if (k in b) { const v = stripTags(b[k]).slice(0, max); out[k] = v || null; } };
  txt('cliente_nombre', 80);
  txt('cliente_direccion', 160);
  txt('titulo', 120);
  if ('cliente_telefono' in b) {
    const t = String(b.cliente_telefono || '').replace(/[^\d+]/g, '').slice(0, 20);
    out.cliente_telefono = t || null;
  }
  if ('notas' in b) { const v = stripTagsMultiline(b.notas).slice(0, 1000); out.notas = v || null; }
  if ('iva' in b && IVAS.includes(Number(b.iva))) out.iva = Number(b.iva);
  if ('validez_dias' in b) out.validez_dias = Math.round(num(b.validez_dias, 1, 365));
  if (validDate(b.fecha_trabajo)) out.fecha_trabajo = b.fecha_trabajo;
  if ('partidas' in b) out.partidas = sanitizePartidas(b.partidas);
  return out;
}

// «Factura» en la web: factura proforma de un trabajo ya hecho, sin
// presupuesto ni aceptación. En la BD conserva el nombre interno 'nota'
// (migración 056).
const esNota = q => !!q && q.tipo === 'nota';
// La factura proforma sale de un presupuesto aceptado o de una nota
// que el cliente ya ha recibido.
const canInvoice = q => (esNota(q) ? ['enviado', 'visto'].includes(q.estado) : q.estado === 'aceptado');
// Cerrado a cambios: presupuesto aceptado, o nota con la propuesta de
// factura ya preparada (los importes tienen que seguir cuadrando). Lo anulado,
// siempre.
const isLocked = q => q.estado === 'anulado' || (esNota(q) ? !!(q.factura && (q.factura.emisor || q.factura.gestoria_at || q.factura.facturada_at)) : q.estado === 'aceptado');

// Registro de trabajos: qué documentos son un trabajo y en qué punto están.
//   borrador       factura proforma sin enviar todavía
//   por_facturar → gestoria → facturada
//   anulado        trabajo que se anuló: se ve, con su número, y no suma
// null = no es un trabajo (presupuesto sin aceptar). No hay forma de quitar
// un trabajo del registro ni de marcarlo como «no declarar»: es a propósito.
const REGISTRO = ['por_facturar', 'gestoria', 'facturada'];
function registroEstado(q) {
  if (q.estado === 'anulado') return esNota(q) || q.estado_previo === 'aceptado' ? 'anulado' : null;
  if (!canInvoice(q)) return esNota(q) ? 'borrador' : null;
  const f = q.factura || {};
  if (f.facturada_at) return 'facturada';
  return f.gestoria_at ? 'gestoria' : 'por_facturar';
}
// `factura` con el nuevo estado; conserva los datos fiscales ya preparados.
function setRegistroEstado(q, estado, numero, now = new Date()) {
  const f = Object.assign({}, q.factura || {});
  const at = now.toISOString();
  if (estado === 'por_facturar') { delete f.gestoria_at; delete f.facturada_at; delete f.numero_oficial; }
  if (estado === 'gestoria') { f.gestoria_at = f.gestoria_at || at; delete f.facturada_at; delete f.numero_oficial; }
  if (estado === 'facturada') { f.facturada_at = f.facturada_at || at; f.numero_oficial = stripTags(numero).slice(0, 40) || null; }
  return f;
}

function validDate(v) {
  const s = String(v || '');
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}
// Hoy en España, no en UTC: de madrugada no coinciden.
const todayMadrid = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

// Lo enviado no se borra: se anula y conserva su número. Lo que ya está en la
// gestoría o facturado, no se puede anular desde aquí.
const canVoid = q => ['enviado', 'visto', 'aceptado', 'rechazado'].includes(q.estado) && !['gestoria', 'facturada'].includes(registroEstado(q));

// Último día en que vale un presupuesto ('AAAA-MM-DD', hora de España): los
// días de validez desde que se envió. Ese día, entero, todavía se puede aceptar.
function validUntil(q) {
  const d = new Date(`${todayMadrid(new Date(q.sent_at || q.created_at || Date.now()))}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (Number(q.validez_dias) || 30));
  return d.toISOString().slice(0, 10);
}
// Solo caduca lo enviado y sin aceptar. Una factura proforma no caduca.
const isExpired = (q, now = new Date()) => !esNota(q) && ['enviado', 'visto', 'rechazado'].includes(q.estado) && todayMadrid(now) > validUntil(q);
// Los presupuestos de los perfiles de ejemplo llevan siempre la fecha de hoy.
const freshExample = q => (String(q.card_slug || '').startsWith('demo-') ? Object.assign({}, q, { sent_at: new Date().toISOString() }) : q);

// Huella de lo que el cliente ve y acepta. La página la manda al aceptar: si
// el autónomo ha cambiado algo mientras tanto, no se acepta a ciegas.
function clientVersion(q) {
  const seen = [q.numero, q.titulo || '', q.notas || '', q.validez_dias || 30, totals(q), MAT.clientLines(q)];
  return crypto.createHash('sha256').update(JSON.stringify(seen)).digest('hex').slice(0, 16);
}

function newPublicToken() {
  return crypto.randomBytes(24).toString('hex');
}

// Numeración por autónomo y año: P-2026-0001 (presupuestos) y PF-2026-0001
// (propuestas de factura; nunca «F-», que parecería una serie fiscal). No es una serie fiscal.
async function nextNumero(db, slug, now = new Date(), tipo = 'presupuesto') {
  const year = now.getUTCFullYear();
  const prefix = `${tipo === 'nota' ? 'PF' : 'P'}-${year}-`;
  const { data } = await db.from('quotes').select('numero').eq('card_slug', slug).like('numero', `${prefix}%`);
  const max = (data || []).reduce((m, r) => {
    const n = parseInt(String(r.numero).slice(prefix.length), 10);
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return prefix + String(max + 1).padStart(4, '0');
}

// Primer día que se conserva para los trabajos ('AAAA-01-01').
function workCutoff(now = new Date()) {
  return `${Number(todayMadrid(now).slice(0, 4)) - WORK_RETENTION_YEARS}-01-01`;
}

function publicUrl(siteUrl, token) {
  return `${siteUrl}/q/${token}`;
}

function retentionCutoff(now = new Date()) {
  return new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

const fmtEur = (n, lang) => new Intl.NumberFormat(lang === 'ca' ? 'ca-ES' : 'es-ES', { style: 'currency', currency: 'EUR' }).format(n);

const STR = {
  es: {
    wa: (cli, nom, total, url) => `Hola${cli ? ' ' + cli : ''}, soy ${nom}. Te paso el presupuesto: ${total} con IVA. Lo puedes ver y aceptar aquí: ${url}`,
    waAcordado: (cli, nom, total, url) => `Hola${cli ? ' ' + cli : ''}, soy ${nom}. Te paso el presupuesto con el nuevo precio: ${total} con IVA. Lo puedes ver y aceptar aquí: ${url}`,
    waNota: (cli, nom, total, url) => `Hola${cli ? ' ' + cli : ''}, soy ${nom}. Te paso la factura proforma del trabajo: ${total} con IVA. La puedes ver aquí: ${url}`,
    notaDefecto: 'Precios de cada línea sin IVA; el total lo incluye. Validez de 30 días. Material y mano de obra según se detalla.',
    accSubject: (c) => `${c || 'Tu cliente'} ha aceptado el presupuesto`,
    recSubject: (c) => `${c || 'Tu cliente'} ha dicho «ahora no» al presupuesto`,
    accTitle: '¡Presupuesto aceptado!',
    recTitle: 'Presupuesto no aceptado (por ahora)',
    accBody: (c, n, t) => `<strong>${c || 'Tu cliente'}</strong> ha aceptado el presupuesto <strong>${n}</strong> de <strong>${t}</strong>. Llámale o escríbele para cerrar el día.`,
    recBody: (c, n) => `<strong>${c || 'Tu cliente'}</strong> ha respondido «ahora no» al presupuesto <strong>${n}</strong>.`,
    nota: 'Su mensaje',
    accFactura: 'Cuando termines el trabajo, desde el presupuesto preparas la factura proforma en un clic.',
    cta: 'Ver el presupuesto',
    wa2: 'Escribirle por WhatsApp',
  },
  ca: {
    wa: (cli, nom, total, url) => `Hola${cli ? ' ' + cli : ''}, sóc ${nom}. Et passo el pressupost: ${total} amb IVA. El pots veure i acceptar aquí: ${url}`,
    waAcordado: (cli, nom, total, url) => `Hola${cli ? ' ' + cli : ''}, sóc ${nom}. Et passo el pressupost amb el nou preu: ${total} amb IVA. El pots veure i acceptar aquí: ${url}`,
    waNota: (cli, nom, total, url) => `Hola${cli ? ' ' + cli : ''}, sóc ${nom}. Et passo la factura proforma de la feina: ${total} amb IVA. La pots veure aquí: ${url}`,
    notaDefecto: 'Preus de cada línia sense IVA; el total l’inclou. Validesa de 30 dies. Material i mà d’obra segons es detalla.',
    accSubject: (c) => `${c || 'El teu client'} ha acceptat el pressupost`,
    recSubject: (c) => `${c || 'El teu client'} ha dit «ara no» al pressupost`,
    accTitle: 'Pressupost acceptat!',
    recTitle: 'Pressupost no acceptat (de moment)',
    accBody: (c, n, t) => `<strong>${c || 'El teu client'}</strong> ha acceptat el pressupost <strong>${n}</strong> de <strong>${t}</strong>. Truca-li o escriu-li per tancar el dia.`,
    recBody: (c, n) => `<strong>${c || 'El teu client'}</strong> ha respost «ara no» al pressupost <strong>${n}</strong>.`,
    nota: 'El seu missatge',
    accFactura: 'Quan acabis la feina, des del pressupost prepares la factura proforma amb un clic.',
    cta: 'Veure el pressupost',
    wa2: 'Escriure-li per WhatsApp',
  },
};

function waSendText({ card, quote, url }) {
  const lang = card.idioma === 'ca' ? 'ca' : 'es';
  const first = String(quote.cliente_nombre || '').split(' ')[0];
  const nom = String(card.nombre || '').split(' ')[0] || card.nombre || '';
  return STR[lang][esNota(quote) ? 'waNota' : (quote.partidas || []).some(esDescuento) ? 'waAcordado' : 'wa'](first, nom, fmtEur(totals(quote).total, lang), url);
}

const escHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Aviso al autónomo cuando el cliente responde desde /q/:token.
function buildResponseEmail({ card, quote, accepted, nota, editUrl }) {
  const lang = card.idioma === 'ca' ? 'ca' : 'es';
  const T = STR[lang];
  const total = fmtEur(totals(quote).total, lang);
  const cli = escHtml(quote.cliente_nombre || '');
  const tel = String(quote.cliente_telefono || '').replace(/\D/g, '');
  const body = `
    <p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:${COLORS.ink}">${accepted ? T.accBody(cli, escHtml(quote.numero), total) : T.recBody(cli, escHtml(quote.numero))}</p>
    ${accepted ? `<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:${COLORS.inkSoft}">${T.accFactura}</p>` : ''}
    ${nota ? `<p style="margin:0 0 6px;font-size:13px;color:${COLORS.inkSoft}">${T.nota}</p><p style="margin:0 0 18px;padding:12px 14px;background:#F6F8FA;border-radius:10px;font-size:15px;line-height:1.5;color:${COLORS.ink}">${escHtml(nota)}</p>` : ''}
    <p style="margin:0 0 10px"><a href="${escHtml(editUrl)}" style="display:inline-block;background:${COLORS.accent};color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px">${T.cta}</a></p>
    ${tel ? `<p style="margin:0"><a href="https://wa.me/${tel}" style="color:${COLORS.accentDeep};font-weight:600">${T.wa2}</a></p>` : ''}`;
  return {
    subject: accepted ? T.accSubject(quote.cliente_nombre) : T.recSubject(quote.cliente_nombre),
    html: buildEmailLayout({ preheader: accepted ? T.accTitle : T.recTitle, title: accepted ? T.accTitle : T.recTitle, bodyHtml: body, idioma: lang }),
  };
}

module.exports = {
  TIPOS, TIPOS_DOC, UNIDADES, IVAS, ESTADOS, MAX_PARTIDAS, RETENTION_DAYS, WORK_RETENTION_YEARS, STR,
  esNota, canInvoice, isLocked, REGISTRO, registroEstado, setRegistroEstado, validDate, todayMadrid, validUntil, isExpired, freshExample, canVoid,
  sanitizePartidas, sanitizePatch, totals, lineTotal, clientVersion, clientLines: MAT.clientLines, newPublicToken, nextNumero, publicUrl,
  retentionCutoff, workCutoff, waSendText, buildResponseEmail, fmtEur, r2, escHtml,
};
