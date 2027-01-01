// BD falsa encadenable para los tests del Kit (Fase 2a). Cada cadena se
// resuelve con cfg['tabla.op'] o cfg['tabla.op.single'] (valor o función
// que recibe la consulta). Registra todas las escrituras en `log`.
import { vi } from 'vitest';

export function fakeDb(cfg = {}) {
  const log = [];
  const from = vi.fn((table) => {
    const q = { table, op: 'select', filters: [], row: null, patch: null };
    const b = { then(res, rej) { return Promise.resolve(result(q)).then(res, rej); } };
    ['select', 'eq', 'is', 'in', 'neq', 'gte', 'lt', 'like', 'ilike', 'not', 'order', 'limit'].forEach((m) => {
      b[m] = vi.fn((...a) => { if (m !== 'select') q.filters.push([m, ...a]); return b; });
    });
    b.insert = vi.fn((row) => { q.op = 'insert'; q.row = row; log.push(q); return b; });
    b.update = vi.fn((patch) => { q.op = 'update'; q.patch = patch; log.push(q); return b; });
    b.delete = vi.fn(() => { q.op = 'delete'; log.push(q); return b; });
    b.single = vi.fn(async () => result(q, 'single'));
    b.maybeSingle = vi.fn(async () => result(q, 'single'));
    return b;
  });
  function result(q, mode) {
    const key = `${q.table}.${q.op}${mode ? '.single' : ''}`;
    const v = cfg[key];
    if (typeof v === 'function') return v(q);
    if (v) return v;
    if (q.op === 'insert' && mode) return { data: Object.assign({ id: 'new-id', created_at: '2026-11-29T10:00:00Z' }, q.row), error: null };
    // La reserva de un presupuesto gratis devuelve la fila actualizada.
    if (key === 'cards.update.single' && 'kit_free_used' in q.patch) return { data: q.patch, error: null };
    return { data: mode ? null : [], error: null };
  }
  const bucket = {
    download: vi.fn(async () => ({ data: new Blob([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3])]), error: null })),
    remove: vi.fn(async () => ({ error: null })),
  };
  const RPC = { ai_reserve: { ok: true, id: 'llamada', avisos: [] }, contar: 1 };
  const rpc = vi.fn(async (fn, args) => (cfg['rpc.' + fn] ? cfg['rpc.' + fn](args) : { data: fn in RPC ? RPC[fn] : true, error: null }));
  return { db: { from, rpc, storage: { from: vi.fn(() => bucket) } }, log, bucket };
}

export const post = (body, ip = '9.9.9.9') => ({ httpMethod: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': ip } });
export const get = (qs, ip = '9.9.9.9') => ({ httpMethod: 'GET', queryStringParameters: qs, headers: { 'x-forwarded-for': ip } });
