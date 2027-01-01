// BD en memoria para probar llamadas simultáneas: cada consulta espera un
// turno, los UPDATE respetan sus filtros y (card_slug, numero) es único.
export function memDb(tables) {
  let n = 0;
  const from = (t) => {
    const fl = []; let op = 'select', val, one = false;
    const b = {};
    const f = (m, fn) => { b[m] = (k, v) => { fl.push(r => fn(r[k] ?? null, v)); return b; }; };
    f('eq', (a, v) => a === v); f('neq', (a, v) => a !== v); f('is', (a, v) => a === v); f('in', (a, v) => v.includes(a));
    f('like', (a, v) => String(a).startsWith(v.slice(0, -1)));
    ['select', 'order', 'limit'].forEach((m) => { b[m] = () => b; });
    b.single = b.maybeSingle = () => { one = true; return b; };
    b.insert = (v) => { op = 'insert'; val = v; return b; };
    b.update = (v) => { op = 'update'; val = v; return b; };
    b.delete = () => { op = 'delete'; return b; };
    b.then = (ok, ko) => new Promise(r => setImmediate(r)).then(() => {
      const rows = tables[t];
      if (op === 'insert') {
        if (tables.failInsert) return { data: null, error: { message: 'boom' } };
        if (rows.some(r => r.card_slug === val.card_slug && r.numero === val.numero)) return { data: null, error: { message: 'duplicate key value' } };
        if (val.request_id && rows.some(r => r.request_id === val.request_id && r.estado !== 'anulado')) return { data: null, error: { message: 'duplicate key value violates unique constraint "quotes_request_unico_idx"' } };
        const row = { id: `id${++n}`, estado: 'borrador', created_at: new Date().toISOString(), ...val };
        rows.push(row);
        return { data: { ...row }, error: null };
      }
      const hit = rows.filter(r => fl.every(x => x(r)));
      if (op === 'update') hit.forEach(r => Object.assign(r, val));
      if (op === 'delete') tables[t] = rows.filter(r => !hit.includes(r));
      const data = hit.map(r => ({ ...r }));
      return { data: one ? data[0] || null : data, error: null };
    }).then(ok, ko);
    return b;
  };
  // ai_use (migración 059): `usos[slug|tipo]`.
  const usos = {};
  const rpc = async (fn, a) => {
    const k = `${a.p_slug}|${a.p_tipo}`;
    if ((usos[k] || 0) >= a.p_max) return { data: false, error: null };
    usos[k] = (usos[k] || 0) + 1;
    return { data: true, error: null };
  };
  return { from, rpc, usos };
}
