'use strict';

// PDF «Propuesta de presupuesto» (Kit · Fase 2a). A4 vertical, Helvetica.
// No es una factura: no lleva serie fiscal ni datos del emisor como
// obligado tributario, y lo dice en el pie.

const path = require('path');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const { totals, fmtEur, esNota, clientLines, lineTotal, validUntil } = require('./quotes');
const { cleanForPdf, setFonts } = require('./pdf-text');
const { materialShare } = require('./materials');
const { invoiceTotals } = require('./invoice-proposal');

// Solo vale sin empaquetar; quote-pdf.js pasa la suya (ver lib/pdf-fonts).
const FONTS_DIR = path.join(__dirname, 'fonts');

const INK = '#0A1F44';
const SOFT = '#5B6478'; // gris de texto secundario, contraste ≥ 4,5:1 sobre blanco
const LINE = '#E5E7EB';
const ACCENT = '#00A865';

const T = {
  es: {
    title: 'PROPUESTA DE PRESUPUESTO', num: 'Nº', fecha: 'Fecha', valido: 'Válido hasta', para: 'Para', de: 'De',
    concepto: 'Concepto', cant: 'Cant.', precio: 'Precio (sin IVA)', importe: 'Importe',
    base: 'Base imponible', iva: (p) => `IVA (${p} %)`, total: 'TOTAL', notas: 'Condiciones',
    pie: 'Propuesta de presupuesto. No es una factura. Precios en euros.',
    qr: 'Mi mini web', anulado: 'ANULADO',
    units: { ud: 'ud', h: 'h', m: 'm', m2: 'm²', servicio: '' },
    fTitle: 'FACTURA PROFORMA', fSub: 'Sin validez fiscal · Borrador para tu programa de facturación o tu gestoría',
    emisor: 'Emisor', cliente: 'Cliente', nif: 'NIF',
    segun: (n, d) => `Según el presupuesto ${n}${d ? `, aceptado el ${d}` : ''}.`,
    irpf: (p) => `Retención IRPF (${p} %)`, aCobrar: 'TOTAL A COBRAR',
    fPie: 'Factura proforma, sin validez fiscal. Emite la oficial desde tu programa de facturación o con tu gestoría.',
    numPend: 'Nº de factura: el que te dé tu programa de facturación',
    mat: (e, p) => `Materiales según las líneas: ${e} (${p} % de la base imponible).`,
  },
  ca: {
    title: 'PROPOSTA DE PRESSUPOST', num: 'Núm.', fecha: 'Data', valido: 'Vàlid fins al', para: 'Per a', de: 'De',
    concepto: 'Concepte', cant: 'Quant.', precio: 'Preu (sense IVA)', importe: 'Import',
    base: 'Base imposable', iva: (p) => `IVA (${p} %)`, total: 'TOTAL', notas: 'Condicions',
    pie: 'Proposta de pressupost. No és una factura. Preus en euros.',
    qr: 'La meva miniweb', anulado: 'ANUL·LAT',
    units: { ud: 'u', h: 'h', m: 'm', m2: 'm²', servicio: '' },
    fTitle: 'FACTURA PROFORMA', fSub: 'Sense validesa fiscal · Esborrany per al teu programa de facturació o la teva gestoria',
    emisor: 'Emissor', cliente: 'Client', nif: 'NIF',
    segun: (n, d) => `Segons el pressupost ${n}${d ? `, acceptat el ${d}` : ''}.`,
    irpf: (p) => `Retenció IRPF (${p} %)`, aCobrar: 'TOTAL A COBRAR',
    fPie: 'Factura proforma, sense validesa fiscal. Emet l’oficial des del teu programa de facturació o amb la teva gestoria.',
    numPend: 'Núm. de factura: el que et doni el teu programa de facturació',
    mat: (e, p) => `Materials segons les línies: ${e} (${p} % de la base imposable).`,
  },
};

// Textos de la factura proforma de un trabajo ya hecho (tipo 'nota', migración 056).
const NOTA = {
  es: {
    title: 'FACTURA PROFORMA', fecha: 'Fecha del trabajo', notas: 'Observaciones',
    pie: 'Factura proforma, sin validez fiscal. Si necesitas la factura oficial, pídemela.', sinValidez: 'Sin validez fiscal',
    segun: (n, d) => `Referencia ${n}${d ? `, trabajo del ${d}` : ''}.`,
  },
  ca: {
    title: 'FACTURA PROFORMA', fecha: 'Data de la feina', notas: 'Observacions',
    pie: 'Factura proforma, sense validesa fiscal. Si necessites la factura oficial, demana-me-la.', sinValidez: 'Sense validesa fiscal',
    segun: (n, d) => `Referència ${n}${d ? `, feina del ${d}` : ''}.`,
  },
};
const textos = (quote, lang) => (esNota(quote) ? Object.assign({}, T[lang], NOTA[lang]) : T[lang]);

const fmtDate = (d, lang) => new Date(d).toLocaleDateString(lang === 'ca' ? 'ca-ES' : 'es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });
const fmtNum = (n, lang) => new Intl.NumberFormat(lang === 'ca' ? 'ca-ES' : 'es-ES', { maximumFractionDigits: 2 }).format(n);
const fmtTel = (t) => {
  let d = String(t || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('34')) d = d.slice(2);
  return d.length === 9 ? d.replace(/(\d{3})(\d{2})(\d{2})(\d{2})/, '$1 $2 $3 $4') : String(t || '');
};

// Tabla de líneas (concepto · cantidad · precio · importe). La comparten el
// presupuesto y la factura proforma. Devuelve la y donde termina.
function drawLines(doc, quote, S, lang, L, W, y, gap = 8) {
  const cx = { concepto: L, cant: L + W * 0.50, precio: L + W * 0.63, importe: L + W * 0.84 };
  const cw = { concepto: W * 0.48, cant: W * 0.13, precio: W * 0.19, importe: W * 0.16 };
  doc.font('Texto-Bold').fontSize(8.5).fillColor(SOFT);  // cabeceras con la misma x y ancho que los valores: quedan alineadas
  doc.text(S.concepto, cx.concepto, y, { width: cw.concepto });
  doc.text(S.cant, cx.cant, y, { width: cw.cant, align: 'right' });
  doc.text(S.precio, cx.precio, y, { width: cw.precio, align: 'right' });
  doc.text(S.importe, cx.importe, y, { width: cw.importe, align: 'right' });
  y += 14;
  doc.moveTo(L, y).lineTo(L + W, y).strokeColor(LINE).lineWidth(1).stroke();
  y += gap;

  clientLines(quote).forEach((p) => {
    const h = Math.max(14, doc.font('Texto').fontSize(10).heightOfString(p.concepto, { width: cw.concepto }));
    if (y + h > doc.page.height - 170) { doc.addPage(); y = 50; }
    const unit = S.units[p.unidad] != null ? S.units[p.unidad] : p.unidad;
    doc.font('Texto').fontSize(10).fillColor(INK).text(p.concepto, cx.concepto, y, { width: cw.concepto });
    if (p.tipo !== 'descuento') {
      doc.text(`${fmtNum(p.cantidad, lang)}${unit ? ' ' + unit : ''}`, cx.cant, y, { width: cw.cant, align: 'right' });
      doc.text(fmtEur(p.precio, lang), cx.precio, y, { width: cw.precio, align: 'right' });
    }
    doc.font('Texto-Bold').text(fmtEur(lineTotal(p), lang), cx.importe, y, { width: cw.importe, align: 'right' });
    y += h + gap;
  });
  doc.moveTo(L, y).lineTo(L + W, y).strokeColor(LINE).stroke();
  y += gap + 4;
  return y;
}

// QR de la mini web del autónomo (arriba a la derecha del presupuesto). Si
// falla, el PDF sale igual, sin QR.
async function miniWebQr(card, siteUrl) {
  if (!card || !card.slug || card.public_card === false) return null;
  try {
    return await QRCode.toBuffer(`${siteUrl}/c/${card.slug}`, { type: 'png', width: 300, margin: 1, errorCorrectionLevel: 'M' });
  } catch (_) { return null; }
}

async function buildQuotePDF({ quote: q0, card: c0, siteUrl = process.env.SITE_URL || 'https://perfilapro.es', fontsDir = FONTS_DIR }) {
  const { clean: { quote, card }, needsInter } = cleanForPdf({ quote: q0, card: c0 }, fontsDir);
  const anulado = quote.estado === 'anulado';
  const qr = await miniWebQr(card, siteUrl);
  return new Promise((resolve, reject) => {
    const lang = quote.idioma === 'ca' ? 'ca' : 'es';
    const S = textos(quote, lang);
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `${S.title} ${quote.numero}` } });
    setFonts(doc, needsInter, fontsDir);
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width - 100;
    const L = 50;
    const drawPie = () => {
      const yPie = doc.page.height - 64;
      doc.moveTo(L, yPie - 12).lineTo(L + W, yPie - 12).strokeColor(LINE).lineWidth(1).stroke();
      doc.font('Texto').fontSize(8).fillColor(SOFT)
        .text(S.pie, L, yPie, { width: W, align: 'center', lineBreak: false });
    };
    const nota = esNota(quote);
    const created = (nota && quote.fecha_trabajo) || quote.sent_at || quote.created_at || new Date().toISOString();

    // Cabecera
    // Espaciado generoso: con 3–6 líneas el contenido llena la página en
    // vez de quedarse arriba con medio folio en blanco.
    const TOP = 64;
    // k: 1 = aire completo (hasta 6 líneas); baja hacia el espaciado
    // compacto de antes a medida que crecen las líneas.
    const nLines = clientLines(quote).length;
    const k = nLines <= 6 ? 1 : nLines >= 12 ? 0 : (12 - nLines) / 6;
    const sp = (compact, roomy) => compact + (roomy - compact) * k;
    const QR = 74;
    const HW = qr ? W - QR - 16 : W;
    doc.font('Texto-Bold').fontSize(15).fillColor(ACCENT).text(anulado ? `${S.title} · ${S.anulado}` : S.title, L, TOP - 4, { characterSpacing: 1.2, width: HW });
    if (qr) {
      const miniUrl = `${siteUrl}/c/${card.slug}`;
      doc.image(qr, L + W - QR, TOP - 6, { width: QR, link: miniUrl });
      doc.font('Texto-Bold').fontSize(8).fillColor(SOFT).text(S.qr, L + W - QR - 10, TOP - 6 + QR + 2, { width: QR + 20, align: 'center', lineBreak: false });
    }
    doc.font('Texto-Bold').fontSize(17).fillColor(INK).text(quote.titulo || card.nombre || '', L, TOP + 22, { width: HW });
    let y = doc.y + 12;
    doc.font('Texto').fontSize(9.5).fillColor(SOFT)
      .text(`${S.num} ${quote.numero}   ·   ${S.fecha}: ${fmtDate(created, lang)}${nota ? `   ·   ${S.sinValidez}` : `   ·   ${S.valido}: ${fmtDate(validUntil(quote), lang)}`}`, L, y, { width: HW });
    y = Math.max(doc.y + sp(18, 40), qr ? TOP - 6 + QR + sp(18, 40) : 0);

    // De / Para
    const col = W / 2 - 10;
    const block = (label, lines, x) => {
      doc.font('Texto-Bold').fontSize(8).fillColor(SOFT).text(label.toUpperCase(), x, y, { width: col, characterSpacing: 1 });
      doc.moveDown(0.5);
      lines.filter(Boolean).forEach((l, i) => doc.font(i === 0 ? 'Texto-Bold' : 'Texto').fontSize(i === 0 ? 12 : 10).fillColor(INK).text(l, x, doc.y, { width: col, lineGap: 2.5 }));
      return doc.y;
    };
    const oficio = card.specialty_custom || card.tagline || '';
    const yDe = block(S.de, [card.nombre, oficio, card.whatsapp ? fmtTel(card.whatsapp) : '', card.zona, card.slug ? `perfilapro.es/c/${card.slug}` : ''], L);
    const yPara = block(S.para, [quote.cliente_nombre || '—', quote.cliente_direccion, quote.cliente_telefono ? fmtTel(quote.cliente_telefono) : ''], L + col + 20);
    y = Math.max(yDe, yPara) + sp(22, 46);

    y = drawLines(doc, quote, S, lang, L, W, y, sp(8, 16));
    const cx = { importe: L + W * 0.84 };
    const cw = { importe: W * 0.16 };

    // Totales
    const t = totals(quote);
    const row = (label, value, bold, size) => {
      doc.font(bold ? 'Texto-Bold' : 'Texto').fontSize(size || 10).fillColor(INK);
      doc.text(label, L + W * 0.5, y, { width: W * 0.32, align: 'right' });
      doc.text(value, cx.importe - W * 0.02, y, { width: cw.importe + W * 0.02, align: 'right' });
      y += (size || 10) + sp(8, 12);
    };
    y += 4;
    row(S.base, fmtEur(t.base, lang));
    row(S.iva(t.iva_pct), fmtEur(t.iva, lang));
    y += 2;
    doc.moveTo(L + W * 0.5, y).lineTo(L + W, y).strokeColor(INK).lineWidth(1.5).stroke();
    y += 10;
    row(S.total, fmtEur(t.total, lang), true, 16);

    if (quote.notas) {
      y += sp(16, 34);
      const hNotas = 20 + doc.font('Texto').fontSize(10).heightOfString(quote.notas, { width: W, lineGap: 2.5 });
      if (y + hNotas > doc.page.height - 90) { drawPie(); doc.addPage(); y = 50; }
      doc.font('Texto-Bold').fontSize(8).fillColor(SOFT).text(S.notas.toUpperCase(), L, y, { characterSpacing: 1 });
      doc.font('Texto').fontSize(10).fillColor(INK).text(quote.notas, L, doc.y + 6, { width: W, lineGap: 2.5 });
    }

    drawPie();
    doc.end();
  });
}

// Factura proforma (Fase 2b) desde un presupuesto aceptado. Mismo
// diseño que el presupuesto, con emisor y cliente con NIF, retención de
// IRPF y un pie que deja claro que no es una factura.
function buildInvoiceProposalPDF({ fontsDir = FONTS_DIR, ...datos }) {
  const { clean: { quote, card, fiscal, factura }, needsInter } = cleanForPdf(datos, fontsDir);
  return new Promise((resolve, reject) => {
    const lang = quote.idioma === 'ca' ? 'ca' : 'es';
    const S = textos(quote, lang);
    const F = factura || {};
    const E = fiscal || {};
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `${S.fTitle} ${quote.numero}` } });
    setFonts(doc, needsInter, fontsDir);
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width - 100;
    const L = 50;
    const dSegun = esNota(quote) ? quote.fecha_trabajo : quote.responded_at;
    const fecha = F.generated_at || new Date().toISOString();

    doc.font('Texto-Bold').fontSize(9).fillColor(ACCENT).text(S.fTitle, L, 50, { characterSpacing: 1.5 });
    doc.font('Texto-Bold').fontSize(20).fillColor(INK).text(quote.titulo || E.nombre || card.nombre || '', L, 66, { width: W });
    let y = doc.y + 6;
    doc.font('Texto').fontSize(9.5).fillColor(SOFT).text(S.fSub, L, y, { width: W });
    doc.text(`${T[lang].fecha}: ${fmtDate(fecha, lang)}   ·   ${S.numPend}`, L, doc.y + 2, { width: W });
    doc.text(S.segun(quote.numero, dSegun ? fmtDate(dSegun, lang) : ''), L, doc.y + 2, { width: W });
    y = doc.y + 18;

    const col = W / 2 - 10;
    const block = (label, lines, x) => {
      doc.font('Texto-Bold').fontSize(8).fillColor(SOFT).text(label.toUpperCase(), x, y, { width: col, characterSpacing: 1 });
      doc.moveDown(0.2);
      lines.filter(Boolean).forEach((l, i) => doc.font(i === 0 ? 'Texto-Bold' : 'Texto').fontSize(i === 0 ? 11 : 9.5).fillColor(INK).text(l, x, doc.y, { width: col }));
      return doc.y;
    };
    const yE = block(S.emisor, [E.nombre || card.nombre, E.nif ? `${S.nif}: ${E.nif}` : '', E.direccion], L);
    const yC = block(S.cliente, [F.cliente_nombre || quote.cliente_nombre || '—', F.cliente_nif ? `${S.nif}: ${F.cliente_nif}` : '', F.cliente_direccion || quote.cliente_direccion], L + col + 20);
    y = Math.max(yE, yC) + 22;

    y = drawLines(doc, quote, S, lang, L, W, y);
    const xImp = L + W * 0.84;
    const wImp = W * 0.16;
    const t = invoiceTotals(quote, F.irpf);
    const row = (label, value, bold, size) => {
      doc.font(bold ? 'Texto-Bold' : 'Texto').fontSize(size || 10).fillColor(INK);
      doc.text(label, L + W * 0.4, y, { width: W * 0.42, align: 'right' });
      doc.text(value, xImp - W * 0.02, y, { width: wImp + W * 0.02, align: 'right' });
      y += (size || 10) + 8;
    };
    row(S.base, fmtEur(t.base, lang));
    row(S.iva(t.iva_pct), fmtEur(t.iva, lang));
    if (t.irpf_pct) row(S.irpf(t.irpf_pct), '-' + fmtEur(t.irpf, lang));
    y += 2;
    row(S.aCobrar, fmtEur(t.total, lang), true, 14);
    // Al 10 %, la factura debe indicar el coste del material o que no pasa
    // del 40 %: se lo damos a la gestoría (este PDF no lo ve el cliente).
    const mat = materialShare(quote);
    if (t.iva_pct === 10 && mat.material > 0) {
      doc.font('Texto').fontSize(9).fillColor(SOFT).text(S.mat(fmtEur(mat.material, lang), fmtNum(mat.pct, lang)), L, y + 10, { width: W });
    }

    // Sin margen inferior para que el pie de dos líneas no abra otra página.
    doc.page.margins.bottom = 0;
    doc.font('Texto').fontSize(8).fillColor(SOFT)
      .text(S.fPie, L, doc.page.height - 66, { width: W, align: 'center' });
    doc.end();
  });
}

module.exports = { buildQuotePDF, buildInvoiceProposalPDF };
