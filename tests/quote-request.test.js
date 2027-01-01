import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeHandler } from '../netlify/functions/quote-request.js';
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(40, 1)]).toString('base64');

const CARD = {
  slug: 'mohamed-alami', nombre: 'Mohamed Alami', tagline: 'Fontanero', zona: 'Orihuela', foto_url: null, idioma: 'es',
  email: 'mohamed@example.com', status: 'active', deleted_at: null, public_card: true, card_kind: 'autonomo',
  organization_id: null, edit_token: 'tok123', edit_token_expires_at: null,
};

function fakeDb({ card = CARD, insertError = null, uploadError = null, contar = () => 1 } = {}) {
  const calls = { inserts: [], uploads: [], removes: [], updates: [] };
  const builder = (table) => {
    const b = {};
    ['select', 'eq', 'is', 'in'].forEach(m => { b[m] = vi.fn(() => b); });
    b.maybeSingle = vi.fn(async () => ({ data: table === 'cards' ? card : null, error: null }));
    b.insert = vi.fn(async (row) => { calls.inserts.push({ table, row }); return { error: insertError }; });
    b.update = vi.fn((patch) => ({ eq: vi.fn(async (col, val) => { calls.updates.push({ table, patch, col, val }); return { error: null }; }) }));
    return b;
  };
  const bucket = {
    upload: vi.fn(async (path) => { calls.uploads.push(path); return { error: uploadError && calls.uploads.length === 2 ? uploadError : null }; }),
    remove: vi.fn(async (paths) => { calls.removes.push(paths); return { error: null }; }),
  };
  return { db: { from: vi.fn(builder), storage: { from: vi.fn(() => bucket) }, rpc: vi.fn(async (_, a) => ({ data: contar(a), error: null })) }, calls, bucket };
}

const post = (body, ip = '1.1.1.1') => ({ httpMethod: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': ip } });
const okBody = (over = {}) => Object.assign({ slug: 'mohamed-alami', nombre: 'Marisa', telefono: '644888999', direccion: 'Orihuela', texto: 'Gotea el grifo', urgencia: 'urgente', info_ack: true, fotos: [{ base64: JPEG }] }, over);

describe('quote-request', () => {
  let email, track;
  beforeEach(() => {
    _resetRateLimit();
    process.env.QUOTE_REQUESTS_ACTIVE = '1';
    process.env.SITE_URL = 'https://perfilapro.es';
    email = { emails: { send: vi.fn(async () => ({})) } };
    track = vi.fn(async () => {});
  });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });

  it('410 con el interruptor apagado', async () => {
    delete process.env.QUOTE_REQUESTS_ACTIVE;
    const { db } = fakeDb();
    const res = await makeHandler(db, email, { track })(post(okBody()));
    expect(res.statusCode).toBe(410);
  });

  describe('topes por día', () => {
    it('la petición 21 de un profesional no entra, aunque cambie la IP: ni fotos, ni fila, ni correo', async () => {
      const { db, calls } = fakeDb({ contar: a => (a.p_clave.startsWith('peticion:') ? 0 : 1) });
      const res = await makeHandler(db, email, { track })(post(okBody({ idioma: 'ca' }), '8.8.8.8'));
      expect(res.statusCode).toBe(429);
      expect(JSON.parse(res.body).error).toContain('demà');
      expect([calls.uploads.length, calls.inserts.length, email.emails.send.mock.calls.length]).toEqual([0, 0, 0]);
      expect(db.rpc).toHaveBeenCalledWith('contar', { p_clave: 'peticion:mohamed-alami', p_max: 20 });
    });
    it('sin correos hoy, la petición se guarda igual', async () => {
      const { db, calls } = fakeDb({ contar: a => (a.p_clave === 'correo-peticiones' ? 0 : 1) });
      expect((await makeHandler(db, email, { track })(post(okBody()))).statusCode).toBe(200);
      expect(calls.inserts).toHaveLength(1);
      expect(email.emails.send).not.toHaveBeenCalled();
    });
    it('el último correo del día avisa a Rafa', async () => {
      const { db } = fakeDb({ contar: a => (a.p_clave === 'correo-peticiones' ? a.p_max : 1) });
      await makeHandler(db, email, { track })(post(okBody()));
      expect(email.emails.send.mock.calls.map(c => c[0].subject)[1]).toContain('50 avisos');
    });
    it('si el contador falla, la petición no se pierde', async () => {
      const { db, calls } = fakeDb({ contar: () => { throw new Error('boom'); } });
      expect((await makeHandler(db, email, { track })(post(okBody()))).statusCode).toBe(200);
      expect(calls.inserts).toHaveLength(1);
      expect(email.emails.send).toHaveBeenCalledTimes(1);
    });
  });

  it('GET devuelve solo datos públicos del profesional', async () => {
    const { db } = fakeDb();
    const res = await makeHandler(db, email, { track })({ httpMethod: 'GET', queryStringParameters: { slug: 'mohamed-alami' }, headers: {} });
    expect(res.statusCode).toBe(200);
    const j = JSON.parse(res.body);
    expect(j).toMatchObject({ nombre: 'Mohamed Alami', oficio: 'Fontanero', zona: 'Orihuela', max_fotos: 4 });
    expect(j.email).toBeUndefined();
    expect(JSON.stringify(j)).not.toContain('tok123');
  });

  it('GET 404 si la mini web no acepta peticiones (demo, org, sin email…)', async () => {
    const { db } = fakeDb({ card: Object.assign({}, CARD, { organization_id: 'org-1' }) });
    const res = await makeHandler(db, email, { track })({ httpMethod: 'GET', queryStringParameters: { slug: 'mohamed-alami' }, headers: {} });
    expect(res.statusCode).toBe(404);
  });

  it('GET 400 con un slug raro', async () => {
    const { db } = fakeDb();
    const res = await makeHandler(db, email, { track })({ httpMethod: 'GET', queryStringParameters: { slug: '../../etc' }, headers: {} });
    expect(res.statusCode).toBe(400);
  });

  it('POST válido: sube las fotos al bucket privado, guarda la fila y avisa al autónomo', async () => {
    const { db, calls } = fakeDb();
    const res = await makeHandler(db, email, { track, newId: () => 'req-1' })(post(okBody()));
    expect(res.statusCode).toBe(200);
    expect(calls.uploads).toEqual(['mohamed-alami/req-1/1.jpg']);
    expect(db.storage.from).toHaveBeenCalledWith('QuoteRequests');
    const row = calls.inserts[0].row;
    expect(calls.inserts[0].table).toBe('quote_requests');
    expect(row).toMatchObject({ id: 'req-1', card_slug: 'mohamed-alami', nombre: 'Marisa', telefono: '34644888999', urgencia: 'urgente', estado: 'nueva', fotos: ['mohamed-alami/req-1/1.jpg'] });
    expect(row.info_ack_at).toBeTruthy();
    expect(email.emails.send).toHaveBeenCalledTimes(1);
    const msg = email.emails.send.mock.calls[0][0];
    expect(msg.to).toBe('mohamed@example.com');
    expect(msg.subject).toBe('Marisa te pide presupuesto');
    expect(msg.html).toContain('editar?slug=mohamed-alami&amp;token=tok123#peticiones');
  });

  it('token caducado: genera uno nuevo para que el enlace del email abra las peticiones sin pedir acceso', async () => {
    const { db, calls } = fakeDb({ card: Object.assign({}, CARD, { edit_token: 'viejo', edit_token_expires_at: '2000-01-01T00:00:00Z' }) });
    const res = await makeHandler(db, email, { track, newId: () => 'req-1' })(post(okBody()));
    expect(res.statusCode).toBe(200);
    expect(calls.updates).toHaveLength(1);
    const { patch, col, val } = calls.updates[0];
    expect([calls.updates[0].table, col, val]).toEqual(['cards', 'slug', 'mohamed-alami']);
    expect(patch.edit_token).toMatch(/^[0-9a-f]{64}$/);
    expect(new Date(patch.edit_token_expires_at).getTime()).toBeGreaterThan(Date.now() + 6 * 864e5);
    expect(email.emails.send.mock.calls[0][0].html).toContain('token=' + patch.edit_token + '#peticiones');
  });

  it('token vigente: no lo rota', async () => {
    const { db, calls } = fakeDb();
    await makeHandler(db, email, { track, newId: () => 'req-1' })(post(okBody()));
    expect(calls.updates).toHaveLength(0);
  });

  it('honeypot: responde 200 pero no guarda nada', async () => {
    const { db, calls } = fakeDb();
    const res = await makeHandler(db, email, { track })(post(okBody({ website: 'x' })));
    expect(res.statusCode).toBe(200);
    expect(calls.inserts).toHaveLength(0);
    expect(calls.uploads).toHaveLength(0);
    expect(email.emails.send).not.toHaveBeenCalled();
  });

  it('400 si falta la casilla de información', async () => {
    const { db, calls } = fakeDb();
    const res = await makeHandler(db, email, { track })(post(okBody({ info_ack: false })));
    expect(res.statusCode).toBe(400);
    expect(calls.inserts).toHaveLength(0);
  });

  it('404 si la mini web no acepta peticiones', async () => {
    const { db, calls } = fakeDb({ card: Object.assign({}, CARD, { slug: 'demo-paco' }) });
    const res = await makeHandler(db, email, { track })(post(okBody({ slug: 'demo-paco' })));
    expect(res.statusCode).toBe(404);
    expect(calls.uploads).toHaveLength(0);
  });

  it('si falla la subida de una foto, borra las ya subidas y no guarda la fila', async () => {
    const { db, calls } = fakeDb({ uploadError: { message: 'boom' } });
    const res = await makeHandler(db, email, { track, newId: () => 'r2' })(post(okBody({ fotos: [{ base64: JPEG }, { base64: JPEG }] })));
    expect(res.statusCode).toBe(500);
    expect(calls.removes).toEqual([['mohamed-alami/r2/1.jpg']]);
    expect(calls.inserts).toHaveLength(0);
  });

  it('si falla el insert, borra las fotos subidas', async () => {
    const { db, calls } = fakeDb({ insertError: { message: 'boom' } });
    const res = await makeHandler(db, email, { track, newId: () => 'r3' })(post(okBody()));
    expect(res.statusCode).toBe(500);
    expect(calls.removes).toEqual([['mohamed-alami/r3/1.jpg']]);
  });

  it('si falla el email, la petición se guarda igual', async () => {
    const { db, calls } = fakeDb();
    email.emails.send.mockRejectedValue(new Error('resend caído'));
    const res = await makeHandler(db, email, { track })(post(okBody()));
    expect(res.statusCode).toBe(200);
    expect(calls.inserts).toHaveLength(1);
  });

  it('rate limit: a la sexta petición desde la misma IP, 429', async () => {
    const { db } = fakeDb();
    const h = makeHandler(db, email, { track });
    for (let i = 0; i < 5; i++) await h(post(okBody(), '9.9.9.9'));
    const res = await h(post(okBody(), '9.9.9.9'));
    expect(res.statusCode).toBe(429);
  });
});
