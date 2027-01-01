import { describe, it, expect } from 'vitest';
import fs from 'fs';
const QT = require('../netlify/functions/lib/quotes.js');
const MAT = require('../netlify/functions/lib/materials.js');
const IP = require('../netlify/functions/lib/invoice-proposal.js');

// Las funciones de importes del editor, sacadas de cada página: el
// navegador tiene su copia y es la que se puede separar del servidor.
function editor(lang) {
  const html = fs.readFileSync(new URL(`../public/${lang}/presupuestos.html`, import.meta.url), 'utf8');
  const from = html.indexOf('  // Importes: igual que lib/money.js');
  const num = html.slice(from, html.indexOf('  function eur(', from));
  const t = html.indexOf('  function totals(q) {');
  const totals = html.slice(t, html.indexOf('\n  }', t) + 4);
  return new Function(`${num}\n${totals}\nreturn { num, totals, lineTotal };`)();
}
const ED = { es: editor('es'), ca: editor('ca') };
const ps = lines => lines.map(([cantidad, precio]) => ({ concepto: 'x', cantidad, precio }));

// Cálculo de referencia, en céntimos enteros y sin coma flotante.
function exact(lines, iva, irpf = 0) {
  const pct = (b, p) => (b * BigInt(p) + 50n) / 100n;
  const base = lines.reduce((a, [q, p]) => a + (BigInt(Math.round(q * 100)) * BigInt(Math.round(p * 100)) + 50n) / 100n, 0n);
  const i = pct(base, iva), r = pct(base, irpf);
  return [base, i, r, base + i - r].map(x => Number(x) / 100);
}

const CASOS = [
  ['C1', [[1, 45], [2.5, 30]], 21, 0, [120, 25.2, 0, 145.2]],
  ['C2', [[3, 33.33]], 21, 0, [99.99, 21, 0, 120.99]],
  ['C3', [[0.5, 35.55]], 21, 0, [17.78, 3.73, 0, 21.51]],
  ['C4', [[1.5, 0.67]], 21, 0, [1.01, 0.21, 0, 1.22]],
  ['C5', [[12, 18.9]], 10, 0, [226.8, 22.68, 0, 249.48]],
  ['C6', [[1, 250]], 4, 0, [250, 10, 0, 260]],
  ['C7', [[2, 60]], 0, 0, [120, 0, 0, 120]],
  ['C8', [[1, 1000]], 21, 15, [1000, 210, 150, 1060]],
  ['C9', Array(40).fill([1, 0.1]), 21, 0, [4, 0.84, 0, 4.84]],
  ['C10', [[1, 12345.67]], 21, 0, [12345.67, 2592.59, 0, 14938.26]],
  ['C11', [[1, 333.33]], 21, 7, [333.33, 70, 23.33, 380]],
  ['C12', [[0.5, 35.55], [0.5, 35.55]], 21, 0, [35.56, 7.47, 0, 43.03]],
  ['C13', [[1.5, 0.67], [1.5, 0.67], [1.5, 0.67]], 21, 0, [3.03, 0.64, 0, 3.67]],
  ['C14', [[1, 21.5]], 21, 0, [21.5, 4.52, 0, 26.02]],
  ['C15', [[0.25, 8.54]], 21, 0, [2.14, 0.45, 0, 2.59]],
];

describe('importes: servidor y editor dan lo mismo', () => {
  it.each(CASOS)('%s', (_n, lines, iva, irpf, want) => {
    expect(exact(lines, iva, irpf)).toEqual(want);
    const t = IP.invoiceTotals({ partidas: ps(lines), iva }, irpf);
    expect([t.base, t.iva, t.irpf, t.total]).toEqual(want);
    for (const l of ['es', 'ca']) {
      const e = ED[l].totals({ partidas: ps(lines), iva });
      expect([e.base, e.iva]).toEqual(want.slice(0, 2));
      expect(e.total).toBe(QT.totals({ partidas: ps(lines), iva }).total);
    }
  });

  it('10.000 presupuestos al azar, contra el cálculo en céntimos enteros', () => {
    let s = 7; const rnd = n => { s = (s * 48271) % 2147483647; return s % n; };
    const mal = [];
    for (let k = 0; k < 10000; k++) {
      const lines = Array.from({ length: 1 + rnd(8) }, () => [rnd(5000) / 100, rnd(rnd(5) ? 20000 : 5000000) / 100]);
      const iva = [0, 4, 10, 21][rnd(4)], irpf = [0, 7, 15][rnd(3)];
      const q = { partidas: ps(lines), iva }, t = IP.invoiceTotals(q, irpf), e = ED.es.totals(q);
      const want = exact(lines, iva, irpf);
      if (`${[t.base, t.iva, t.irpf, t.total]}` !== `${want}` || e.base !== want[0] || e.iva !== want[1]) mal.push({ lines, iva, irpf, want });
      if (MAT.clientLines(q).reduce((a, p) => a + Math.round(QT.lineTotal(p) * 100), 0) !== Math.round(t.base * 100)) mal.push({ lines, visible: true });
    }
    expect(mal.slice(0, 3)).toEqual([]);
  });

  it('las tres vistas de materiales suman lo mismo', () => {
    const block = MAT.sanitizeBlock({ concepto: 'M', detalle: [{ concepto: 'a', cantidad: 0.5, pvp: 35.55 }, { concepto: 'b', cantidad: 1.5, pvp: 0.67 }] });
    for (const vista of ['agrupado', 'detallado', 'todo']) {
      const q = { partidas: [{ ...block, vista }, ...ps([[2.5, 30.01]])], iva: 21 };
      expect(QT.r2(QT.clientLines(q).reduce((a, p) => a + QT.lineTotal(p), 0))).toBe(QT.totals(q).base);
    }
  });
});

describe('importes escritos a mano', () => {
  it.each([
    ['1.250', 1250], ['1.250.000', 1250000], ['1.250,50', 1250.5], ['1250,50', 1250.5], ['1250.50', 1250.5], ['1,250.50', 1250.5],
    ['12.5', 12.5], ['0.125', 0.125], ['1.25', 1.25], ['45 €', 45], ['1 250', 1250], ['-50', -50], ['', 0], ['abc', 0], [null, 0], [1.125, 1.125],
  ])('%s → %s', (txt, n) => {
    expect(ED.es.num(txt)).toBe(n);
    expect(ED.ca.num(txt)).toBe(n);
  });
});
