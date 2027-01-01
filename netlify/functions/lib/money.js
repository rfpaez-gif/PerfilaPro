'use strict';

// Aritmética de importes, en un solo sitio. Regla: cada línea se redondea al
// céntimo (el medio céntimo, hacia arriba), la base es la suma de las líneas
// y el IVA y el IRPF se calculan sobre la base.
//
// El editor (/{es,ca}/presupuestos) repite estas funciones en el navegador:
// si cambias una, cambia las dos (tests/money.test.js las compara).

// 15 cifras significativas: 21,5 × 0,21 es 4,515 y no 4,51499999…
function round(n, d = 2) {
  const k = 10 ** d;
  return Math.round(Number((Number(n) * k).toPrecision(15))) / k;
}
const r2 = n => round(n, 2);

const lineTotal = p => r2(Number(p.cantidad) * Number(p.precio));
const sumLines = ps => r2((ps || []).reduce((a, p) => a + lineTotal(p), 0));

// Negociar el precio. baseFor: base que da la cifra acordada; con el IVA no
// siempre se puede clavar, y entonces queda un céntimo por debajo, nunca por
// encima. minBase: lo mínimo que se puede cobrar para ganar ese % del precio.
function baseFor(cifra, iva, conIva) {
  if (!conIva) return r2(cifra);
  let b = r2(cifra / (1 + iva / 100) + 0.01);
  while (b > 0 && r2(b + r2(b * iva / 100)) > cifra) b = r2(b - 0.01);
  return b;
}
function minBase(coste, pct) {
  const b = r2(coste / (1 - pct / 100));
  return b * (1 - pct / 100) < coste - 1e-9 ? r2(b + 0.01) : b;
}
// El descuento acordado es una línea más, en negativo y siempre la última.
const esDescuento = p => !!p && p.tipo === 'descuento';

module.exports = { round, r2, lineTotal, sumLines, baseFor, minBase, esDescuento };
