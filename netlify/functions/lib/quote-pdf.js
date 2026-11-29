'use strict';

// PDF «Propuesta de presupuesto» (Kit · Fase 2a). A4 vertical, Helvetica.
// No es una factura: no lleva serie fiscal ni datos del emisor como
// obligado tributario, y lo dice en el pie.

const PDFDocument = require('pdfkit');
const { totals, fmtEur } = require('./quotes');

const INK = '#0A1F44';
const SOFT = '#6B7280';
const LINE = '#E5E7EB';
const ACCENT = '#00A865';

const T = {
  es: {
    title: 'PROPUESTA DE PRESUPUESTO', num: 'Nº', fecha: 'Fecha', valido: 'Válido hasta', para: 'Para', de: 'De',
    concepto: 'Concepto', cant: 'Cant.', precio: 'Precio', importe: 'Importe',
    base: 'Base imponible', iva: (p) => `IVA (${p} %)`, total: 'TOTAL', notas: 'Condiciones',
    pie: 'Propuesta de presupuesto. No es una factura. Precios en euros.',
    units: { ud: 'ud', h: 'h', m: 'm', m2: 'm²', servicio: '' },
  },
  ca: {
    title: 'PROPOSTA DE PRESSUPOST', num: 'Núm.', fecha: 'Data', valido: 'Vàlid fins al', para: 'Per a', de: 'De',
    concepto: 'Concepte', cant: 'Quant.', precio: 'Preu', importe: 'Import',
    base: 'Base imposable', iva: (p) => `IVA (${p} %)`, total: 'TOTAL', notas: 'Condicions',
    pie: 'Proposta de pressupost. No és una factura. Preus en euros.',
    units: { ud: 'u', h: 'h', m: 'm', m2: 'm²', servicio: '' },
  },
};

const fmtDate = (d, lang) => new Date(d).toLocaleDateString(lang === 'ca' ? 'ca-ES' : 'es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
const fmtNum = (n, lang) => new Intl.NumberFormat(lang === 'ca' ? 'ca-ES' : 'es-ES', { maximumFractionDigits: 2 }).format(n);
const fmtTel = (t) => {
  let d = String(t || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('34')) d = d.slice(2);
  return d.length === 9 ? d.replace(/(\d{3})(\d{2})(\d{2})(\d{2})/, '$1 $2 $3 $4') : String(t || '');
};

function buildQuotePDF({ quote, card }) {
  return new Promise((resolve, reject) => {
    const lang = quote.idioma === 'ca' ? 'ca' : 'es';
    const S = T[lang];
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `${S.title} ${quote.numero}` } });
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width - 100;
    const L = 50;
    const created = quote.sent_at || quote.created_at || new Date().toISOString();
    const validUntil = new Date(new Date(created).getTime() + (quote.validez_dias || 30) * 864e5);

    // Cabecera
    doc.font('Helvetica-Bold').fontSize(9).fillColor(ACCENT).text(S.title, L, 50, { characterSpacing: 1.5 });
    doc.font('Helvetica-Bold').fontSize(20).fillColor(INK).text(quote.titulo || card.nombre || '', L, 66, { width: W });
    let y = doc.y + 10;
    doc.font('Helvetica').fontSize(9.5).fillColor(SOFT)
      .text(`${S.num} ${quote.numero}   ·   ${S.fecha}: ${fmtDate(created, lang)}   ·   ${S.valido}: ${fmtDate(validUntil, lang)}`, L, y, { width: W });
    y = doc.y + 18;

    // De / Para
    const col = W / 2 - 10;
    const block = (label, lines, x) => {
      doc.font('Helvetica-Bold').fontSize(8).fillColor(SOFT).text(label.toUpperCase(), x, y, { width: col, characterSpacing: 1 });
      doc.moveDown(0.2);
      lines.filter(Boolean).forEach((l, i) => doc.font(i === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(i === 0 ? 11 : 9.5).fillColor(INK).text(l, x, doc.y, { width: col }));
      return doc.y;
    };
    const oficio = card.specialty_custom || card.tagline || '';
    const yDe = block(S.de, [card.nombre, oficio, card.whatsapp ? fmtTel(card.whatsapp) : '', card.zona, card.slug ? `perfilapro.es/c/${card.slug}` : ''], L);
    const yPara = block(S.para, [quote.cliente_nombre || '—', quote.cliente_direccion, quote.cliente_telefono ? fmtTel(quote.cliente_telefono) : ''], L + col + 20);
    y = Math.max(yDe, yPara) + 22;

    // Tabla
    const cx = { concepto: L, cant: L + W * 0.56, precio: L + W * 0.70, importe: L + W * 0.84 };
    const cw = { concepto: W * 0.54, cant: W * 0.13, precio: W * 0.13, importe: W * 0.16 };
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(SOFT);
    doc.text(S.concepto, cx.concepto, y, { width: cw.concepto });
    doc.text(S.cant, cx.cant, y, { width: cw.cant, align: 'right' });
    doc.text(S.precio, cx.precio, y, { width: cw.precio, align: 'right' });
    doc.text(S.importe, cx.importe, y, { width: cw.importe, align: 'right' });
    y += 14;
    doc.moveTo(L, y).lineTo(L + W, y).strokeColor(LINE).lineWidth(1).stroke();
    y += 8;

    (quote.partidas || []).forEach((p) => {
      const h = Math.max(14, doc.font('Helvetica').fontSize(10).heightOfString(p.concepto, { width: cw.concepto }));
      if (y + h > doc.page.height - 170) { doc.addPage(); y = 50; }
      const unit = S.units[p.unidad] != null ? S.units[p.unidad] : p.unidad;
      doc.font('Helvetica').fontSize(10).fillColor(INK).text(p.concepto, cx.concepto, y, { width: cw.concepto });
      doc.text(`${fmtNum(p.cantidad, lang)}${unit ? ' ' + unit : ''}`, cx.cant, y, { width: cw.cant, align: 'right' });
      doc.text(fmtEur(p.precio, lang), cx.precio, y, { width: cw.precio, align: 'right' });
      doc.font('Helvetica-Bold').text(fmtEur(p.cantidad * p.precio, lang), cx.importe, y, { width: cw.importe, align: 'right' });
      y += h + 8;
    });
    doc.moveTo(L, y).lineTo(L + W, y).strokeColor(LINE).stroke();
    y += 12;

    // Totales
    const t = totals(quote);
    const row = (label, value, bold, size) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size || 10).fillColor(INK);
      doc.text(label, L + W * 0.5, y, { width: W * 0.32, align: 'right' });
      doc.text(value, cx.importe - W * 0.02, y, { width: cw.importe + W * 0.02, align: 'right' });
      y += (size || 10) + 8;
    };
    row(S.base, fmtEur(t.base, lang));
    row(S.iva(t.iva_pct), fmtEur(t.iva, lang));
    y += 2;
    row(S.total, fmtEur(t.total, lang), true, 14);

    if (quote.notas) {
      y += 10;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(SOFT).text(S.notas.toUpperCase(), L, y, { characterSpacing: 1 });
      doc.font('Helvetica').fontSize(9.5).fillColor(INK).text(quote.notas, L, doc.y + 3, { width: W });
    }

    doc.font('Helvetica').fontSize(8).fillColor(SOFT)
      .text(S.pie, L, doc.page.height - 60, { width: W, align: 'center', lineBreak: false });
    doc.end();
  });
}

module.exports = { buildQuotePDF };
