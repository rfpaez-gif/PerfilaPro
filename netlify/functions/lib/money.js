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

module.exports = { round, r2, lineTotal, sumLines };
