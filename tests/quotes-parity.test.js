// Las reglas de presupuestos.html son una copia de las del servidor. Aquí se
// sacan del HTML y se comparan en todos los estados, en español y catalán.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
const QT = require('../netlify/functions/lib/quotes.js');

const FACTURAS = [undefined, null, {}, { cliente_nombre: 'Ana' }, { emisor: { nif: 'x' } }, { gestoria_at: 'x' }, { facturada_at: 'x' }, { emisor: {}, gestoria_at: 'x', facturada_at: 'x' }];

describe.each(['es', 'ca'])('reglas del navegador (%s)', (lang) => {
  const html = readFileSync(`public/${lang}/presupuestos.html`, 'utf8');
  const src = ['esNota', 'locked', 'canInvoice'].map((n) => {
    const m = html.match(new RegExp(`function ${n}\\(q\\) \\{.*\\}`));
    expect(m, n).toBeTruthy();
    return m[0];
  }).join('\n');
  const B = new Function(`${src}\nreturn { esNota, locked, canInvoice };`)();

  it('esNota, isLocked y canInvoice dicen lo mismo que el servidor', () => {
    let n = 0;
    for (const tipo of [undefined, 'presupuesto', 'nota']) for (const estado of QT.ESTADOS) for (const factura of FACTURAS) {
      const q = { tipo, estado, factura }, caso = JSON.stringify(q);
      expect(B.esNota(q), caso).toBe(QT.esNota(q));
      expect(!!B.locked(q), caso).toBe(!!QT.isLocked(q));
      expect(!!B.canInvoice(q), caso).toBe(!!QT.canInvoice(q));
      n++;
    }
    expect(n).toBe(3 * 6 * FACTURAS.length);
  });

  it('todos los estados tienen nombre en los dos idiomas', () => {
    const est = [...html.matchAll(/^\s+est: (\{.*\}),$/gm)].map(m => new Function(`return ${m[1]}`)());
    expect(est).toHaveLength(2);
    est.forEach(e => QT.ESTADOS.forEach(s => expect(e[s], s).toBeTruthy()));
  });
});
