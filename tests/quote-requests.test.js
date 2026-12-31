import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeHandler } from '../netlify/functions/quote-requests.js';
import { purge } from '../netlify/functions/purge-quote-requests.js';
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

// Builder encadenable y "thenable": cualquier cadena de filtros se resuelve
// con el resultado configurado para esa tabla y operación.
function fakeDb(cfg = {}) {
  const log = [];
  const from = vi.fn((table) => {
    const q = { table, op: 'select', filters: [] };
    const b = {
      then(res, rej) { return Promise.resolve(result(q)).then(res, rej); },
    };
    ['select', 'eq', 'is', 'in', 'neq', 'gte', 'lt', 'not', 'order', 'limit'].forEach(m => {
      b[m] = vi.fn((...a) => { if (m !== 'select') q.filters.push([m, ...a]); return b; });
    });
    b.update = vi.fn((patch) => { q.op = 'update'; q.patch = patch; log.push(q); return b; });
    b.delete = vi.fn(() => { q.op = 'delete'; log.push(q); return b; });
    b.single = vi.fn(async () => result(q, 'single'));
    b.maybeSingle = vi.fn(async () => result(q, 'single'));
    return b;
  });
  function result(q, mode) {
    const key = `${q.table}.${q.op}${mode ? '.' + mode : ''}`;
    const v = cfg[key];
    return typeof v === 'function' ? v(q) : (v || { data: mode ? null : [], error: null });
  }
  const bucket = {
    createSignedUrls: vi.fn(async (paths) => ({ data: paths.map(p => ({ path: p, signedUrl: 'https://x.supabase.co/sign/' + p })), error: null })),
    remove: vi.fn(async () => ({ error: null })),
  };
  return { db: { from, storage: { from: vi.fn(() => bucket) } }, log, bucket };
}

const CARD = { data: { slug: 'ana', nombre: 'Ana López', edit_token_expires_at: null }, error: null };
const ROWS = [
  { id: 'r1', nombre: 'Marisa', telefono: '34644888999', direccion: null, texto: 'Gotea', urgencia: 'urgente', fotos: ['ana/r1/1.jpg'], idioma: 'es', estado: 'nueva', created_at: '2026-11-27T10:00:00Z' },
  { id: 'r2', nombre: 'Pere', telefono: '34655000111', direccion: 'Reus', texto: null, urgencia: 'semana', fotos: [], idioma: 'ca', estado: 'respondida', created_at: '2026-11-20T10:00:00Z' },
];
const get = (q) => ({ httpMethod: 'GET', queryStringParameters: q, headers: { 'x-forwarded-for': '2.2.2.2' } });
const post = (b) => ({ httpMethod: 'POST', body: JSON.stringify(b), headers: { 'x-forwarded-for': '2.2.2.2' } });

describe('quote-requests (autónomo)', () => {
  beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });

  it('410 con el interruptor apagado', async () => {
    delete process.env.QUOTE_REQUESTS_ACTIVE;
    const { db } = fakeDb();
    expect((await makeHandler(db)(get({ slug: 'ana', token: 't' }))).statusCode).toBe(410);
  });

  it('401 con token inválido', async () => {
    const { db } = fakeDb({ 'cards.select.single': { data: null, error: { message: 'no' } } });
    expect((await makeHandler(db)(get({ slug: 'ana', token: 'mal' }))).statusCode).toBe(401);
  });

  it('401 con token caducado', async () => {
    const { db } = fakeDb({ 'cards.select.single': { data: { slug: 'ana', edit_token_expires_at: '2000-01-01' }, error: null } });
    expect((await makeHandler(db)(get({ slug: 'ana', token: 't' }))).statusCode).toBe(401);
  });

  it('GET lista con fotos firmadas, texto de WhatsApp en el idioma del cliente, y marca las nuevas como vistas', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quote_requests.select': { data: ROWS, error: null } });
    const res = await makeHandler(db)(get({ slug: 'ana', token: 't' }));
    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toContain('no-store');
    const j = JSON.parse(res.body);
    expect(j.requests).toHaveLength(2);
    expect(j.requests[0].fotos).toEqual(['https://x.supabase.co/sign/ana/r1/1.jpg']);
    expect(j.requests[0].nueva).toBe(true);
    expect(j.requests[0].wa_text).toBe('Hola Marisa, soy Ana. He visto tu petición de presupuesto en PerfilaPro. ');
    expect(j.requests[1].wa_text).toMatch(/^Hola Pere, sóc Ana/);
    const upd = log.find(q => q.table === 'quote_requests' && q.op === 'update');
    expect(upd.patch.estado).toBe('vista');
    expect(upd.filters).toContainEqual(['in', 'id', ['r1']]);
    expect(upd.filters).toContainEqual(['eq', 'card_slug', 'ana']);
  });

  it('POST descartar borra las fotos en el momento', async () => {
    const { db, log, bucket } = fakeDb({ 'cards.select.single': CARD, 'quote_requests.select.single': { data: { id: 'r1', fotos: ['ana/r1/1.jpg'] }, error: null } });
    const res = await makeHandler(db)(post({ slug: 'ana', token: 't', id: 'r1', action: 'descartada' }));
    expect(res.statusCode).toBe(200);
    expect(bucket.remove).toHaveBeenCalledWith(['ana/r1/1.jpg']);
    const upd = log.find(q => q.op === 'update');
    expect(upd.patch).toMatchObject({ estado: 'descartada', fotos: [] });
    expect(upd.filters).toContainEqual(['eq', 'card_slug', 'ana']);
  });

  it('POST marcar respondida no toca las fotos', async () => {
    const { db, bucket } = fakeDb({ 'cards.select.single': CARD, 'quote_requests.select.single': { data: { id: 'r1', fotos: ['ana/r1/1.jpg'] }, error: null } });
    const res = await makeHandler(db)(post({ slug: 'ana', token: 't', id: 'r1', action: 'respondida' }));
    expect(res.statusCode).toBe(200);
    expect(bucket.remove).not.toHaveBeenCalled();
  });

  it('POST 404 si la petición no es de esa mini web', async () => {
    const { db } = fakeDb({ 'cards.select.single': CARD, 'quote_requests.select.single': { data: null, error: null } });
    expect((await makeHandler(db)(post({ slug: 'ana', token: 't', id: 'otra', action: 'respondida' }))).statusCode).toBe(404);
  });

  it('POST 400 con una acción desconocida', async () => {
    const { db } = fakeDb({ 'cards.select.single': CARD });
    expect((await makeHandler(db)(post({ slug: 'ana', token: 't', id: 'r1', action: 'borrar_todo' }))).statusCode).toBe(400);
  });
});

describe('purge-quote-requests', () => {
  it('borra las caducadas y las de cuentas dadas de baja, con sus fotos', async () => {
    const { db, log, bucket } = fakeDb({
      'quote_requests.select': (q) => q.filters.some(f => f[0] === 'lt')
        ? { data: [{ id: 'old', fotos: ['a/old/1.jpg'] }], error: null }
        : { data: [{ id: 'gone', fotos: [] }], error: null },
      'cards.select': { data: [{ slug: 'baja' }], error: null },
      'quotes.delete': (q) => ({ data: q.filters.some(f => f[0] === 'lt') ? [{ id: 'q-viejo' }] : [{ id: 'q-baja' }], error: null }),
    });
    const r = await purge(db, { now: new Date('2026-11-28T00:00:00Z') });
    expect(r).toEqual({ purged: 2, quotes_purged: 5, errors: 0 });
    const qDels = log.filter(q => q.table === 'quotes' && q.op === 'delete');
    expect(qDels[0].filters).toContainEqual(['lt', 'created_at', '2025-11-28T00:00:00.000Z']);
    expect(qDels.at(-1).filters).toContainEqual(['in', 'card_slug', ['baja']]);
    expect(bucket.remove).toHaveBeenCalledWith(['a/old/1.jpg']);
    const dels = log.filter(q => q.op === 'delete' && q.table === 'quote_requests').map(q => q.filters.find(f => f[0] === 'in')[2]);
    expect(dels).toEqual([['old'], ['gone']]);
  });

  it('sin nada que borrar no hace nada', async () => {
    const { db, bucket } = fakeDb({ 'cards.select': { data: [], error: null } });
    expect(await purge(db)).toEqual({ purged: 0, quotes_purged: 0, errors: 0 });
    expect(bucket.remove).not.toHaveBeenCalled();
  });
});
