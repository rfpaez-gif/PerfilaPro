'use strict';

// Kit del Autónomo · registro de trabajos.
//
// Lo anulado conserva su importe a la vista, tachado, y no suma.
//
// Una fila por trabajo: facturas proforma (tipo 'nota') y presupuestos
// aceptados. Lo pintan el editor (/presupuestos?vista=registro) y la hoja
// de Excel para la gestoría (/api/quote-registry). Lógica pura, sin BD.
//
// No es un libro registro oficial: PerfilaPro no emite facturas. Cada
// trabajo aparece siempre; lo que no se ha pasado queda «por facturar».

const QT = require('./quotes');
const { invoiceTotals } = require('./invoice-proposal');

const MAX_ROWS = 2000;

const madridDay = ts => QT.todayMadrid(new Date(ts));

function buildRows(quotes) {
  return (quotes || []).map((q) => {
    const estado = QT.registroEstado(q);
    if (!estado) return null;
    const f = q.factura || {};
    const t = invoiceTotals(q, f.irpf);
    return {
      id: q.id, numero: q.numero, estado,
      fecha: QT.esNota(q) ? (q.fecha_trabajo || madridDay(q.created_at)) : madridDay(q.responded_at || q.created_at),
      cliente: f.cliente_nombre || q.cliente_nombre || null,
      cliente_nif: f.cliente_nif || null,
      cliente_direccion: f.cliente_direccion || q.cliente_direccion || null,
      titulo: q.titulo || null,
      base: t.base, iva_pct: t.iva_pct, iva: t.iva, irpf_pct: t.irpf_pct, irpf: t.irpf, total: t.total,
      con_nif: !!f.emisor && estado !== 'anulado', numero_oficial: f.numero_oficial || null,
      public_token: q.public_token,
    };
  }).filter(Boolean).sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.numero < b.numero ? 1 : -1));
}

const T = {
  es: {
    sheet: 'Registro de trabajos', aviso: 'Facturas proforma y presupuestos aceptados, sin validez fiscal. La factura oficial está pendiente de emitir salvo que conste su número.',
    head: ['Fecha', 'Referencia', 'Cliente', 'NIF del cliente', 'Dirección del cliente', 'Trabajo', 'Base imponible', 'IVA %', 'IVA', 'IRPF %', 'Retención IRPF', 'Total', 'Estado', 'Nº factura oficial', 'PDF'],
    est: { por_facturar: 'Por facturar', gestoria: 'En la gestoría', facturada: 'Facturada', anulado: 'Anulado' }, pdf: 'Ver PDF', total: 'TOTAL', nif: 'NIF', file: 'registro-trabajos',
  },
  ca: {
    sheet: 'Registre de feines', aviso: 'Factures proforma i pressupostos acceptats, sense validesa fiscal. La factura oficial està pendent d’emetre si no en consta el número.',
    head: ['Data', 'Referència', 'Client', 'NIF del client', 'Adreça del client', 'Feina', 'Base imposable', 'IVA %', 'IVA', 'IRPF %', 'Retenció IRPF', 'Total', 'Estat', 'Núm. factura oficial', 'PDF'],
    est: { por_facturar: 'Per facturar', gestoria: 'A la gestoria', facturada: 'Facturada', anulado: 'Anul·lat' }, pdf: 'Veure PDF', total: 'TOTAL', nif: 'NIF', file: 'registre-feines',
  },
};

// Hoja para la gestoría: quién es el autónomo, una fila por trabajo (de la
// más antigua a la más nueva), totales y el enlace al PDF de cada uno.
function buildSheet({ rows, card, siteUrl, lang }) {
  const S = T[lang === 'ca' ? 'ca' : 'es'];
  const e = card.datos_fiscales || {};
  const list = rows.slice().reverse();
  const first = 5;
  const last = first + list.length - 1;
  const suma = list.filter(r => r.estado !== 'anulado');
  const sum = (col, k) => ({ f: `SUMIF(M${first}:M${last},"<>${S.est.anulado}",${col}${first}:${col}${last})`, v: QT.r2(suma.reduce((a, r) => a + r[k], 0)), s: 'moneyBold' });
  const eur = (r, v) => ({ v, s: r.estado === 'anulado' ? 'moneyStrike' : 'money' });
  return {
    name: S.sheet, file: S.file,
    widths: [12, 15, 24, 14, 28, 32, 14, 8, 12, 8, 14, 12, 16, 18, 11],
    freeze: first,
    rows: [
      [{ v: `${S.sheet} · ${e.nombre || card.nombre || ''}`, s: 'title' }],
      [e.nif ? `${S.nif} ${e.nif}${e.direccion ? ` · ${e.direccion}` : ''}` : (card.nombre || '')],
      [S.aviso],
      S.head.map(h => ({ v: h, s: 'head' })),
      ...list.map(r => [
        { date: r.fecha }, r.numero, r.cliente, r.cliente_nif, r.cliente_direccion, r.titulo,
        eur(r, r.base), r.iva_pct, eur(r, r.iva), r.irpf_pct, eur(r, r.irpf), eur(r, r.total),
        S.est[r.estado], r.numero_oficial, { v: S.pdf, link: `${siteUrl}/api/quote-pdf?t=${r.public_token}` },
      ]),
      [null, null, null, null, null, { v: S.total, s: 'bold' }, sum('G', 'base'), null, sum('I', 'iva'), null, sum('K', 'irpf'), sum('L', 'total')],
    ],
  };
}

module.exports = { MAX_ROWS, buildRows, buildSheet };
