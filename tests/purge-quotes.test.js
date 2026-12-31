import { describe, it, expect } from 'vitest';
import { purge } from '../netlify/functions/purge-quote-requests.js';
const QT = require('../netlify/functions/lib/quotes.js');

// BD en memoria con los filtros que usa el borrado.
function memDb(quotes) {
  let rows = quotes;
  const from = (table) => {
    let del = false; const f = [];
    const like = (v, p) => String(v).startsWith(p.replace('%', ''));
    const b = {
      select: () => b, limit: () => b, delete: () => { del = true; return b; },
      eq: (c, v) => (f.push(r => r[c] === v), b), neq: (c, v) => (f.push(r => r[c] !== v), b),
      lt: (c, v) => (f.push(r => r[c] != null && new Date(r[c]) < new Date(v)), b),
      in: (c, v) => (f.push(r => v.includes(r[c])), b),
      not: (c, op, v) => (f.push(r => (op === 'like' ? !like(r[c], v) : r[c] != null)), b),
      then: (ok) => {
        if (table !== 'quotes') return Promise.resolve({ data: [], error: null }).then(ok);
        const hit = rows.filter(r => f.every(x => x(r)));
        if (del) rows = rows.filter(r => !hit.includes(r));
        return Promise.resolve({ data: hit, error: null }).then(ok);
      },
    };
    return b;
  };
  return { db: { from }, ids: () => rows.map(r => r.id) };
}
const p = (id, estado, created_at, o = {}) => ({ id, card_slug: 'pepe', tipo: 'presupuesto', estado, created_at, ...o });
const n = (id, estado, created_at, fecha_trabajo) => p(id, estado, created_at, { tipo: 'nota', fecha_trabajo });
const at = async (now, rows) => { const m = memDb(rows); const r = await purge(m.db, { now: new Date(now) }); return { left: m.ids(), r }; };

describe('conservación de presupuestos y trabajos', () => {
  const rows = [
    p('sin', 'enviado', '2026-06-01T10:00:00Z'), n('borr', 'borrador', '2026-06-01T10:00:00Z', '2026-06-01'),
    p('acep', 'aceptado', '2026-12-20T10:00:00Z', { responded_at: '2027-01-05T10:00:00Z' }),
    n('prof', 'visto', '2026-06-01T10:00:00Z', '2026-06-01'),
    p('demo', 'enviado', '2026-06-01T10:00:00Z', { card_slug: 'demo-pintor' }),
  ];
  it('al año se va lo que no es un trabajo; los trabajos y los ejemplos se quedan', async () => {
    expect((await at('2027-05-30T03:30:00Z', rows)).left).toHaveLength(5);
    const { left, r } = await at('2028-01-15T03:30:00Z', rows);
    expect(left).toEqual(['acep', 'prof', 'demo']);
    expect(r).toMatchObject({ quotes_purged: 2, errors: 0 });
  });
  it('un trabajo se guarda hasta el 31/12 del quinto año siguiente', async () => {
    expect((await at('2031-12-31T03:30:00Z', rows)).left).toEqual(['acep', 'prof', 'demo']);
    expect((await at('2032-01-01T03:30:00Z', rows)).left).toEqual(['acep', 'demo']);
    expect((await at('2033-01-01T03:30:00Z', rows)).left).toEqual(['demo']);
    expect(QT.workCutoff(new Date('2032-06-01T00:00:00Z'))).toBe('2027-01-01');
  });
  it('una fecha de trabajo mal escrita no borra una proforma reciente', async () => {
    expect((await at('2026-07-01T03:30:00Z', [n('x', 'enviado', '2026-06-30T10:00:00Z', '2006-06-30')])).left).toEqual(['x']);
  });
});
