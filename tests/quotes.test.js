import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeHandler } from '../netlify/functions/quotes.js';
import { makeHandler as makeRespond } from '../netlify/functions/quote-respond.js';
import { makeHandler as makePage } from '../netlify/functions/quote-page.js';
import { makeHandler as makePdf } from '../netlify/functions/quote-pdf.js';
import { fakeDb, post, get } from './helpers/fake-db.js';
const QT = require('../netlify/functions/lib/quotes.js');
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

const CARD = { data: { slug: 'pepe', nombre: 'Pepe Ruiz', tagline: 'Fontanero', zona: 'Orihuela', idioma: 'es', whatsapp: '34600123456', edit_token_expires_at: null }, error: null };
const TOKEN = 'a'.repeat(48);
const QUOTE = {
  id: 'q1', card_slug: 'pepe', request_id: 'r1', numero: 'P-2026-0001', public_token: TOKEN, cliente_nombre: 'Rafa Páez', cliente_telefono: '34655963731',
  titulo: 'Grifo', partidas: [{ concepto: 'Grifo', tipo: 'material', cantidad: 1, unidad: 'ud', precio: 100, estimado: false }], iva: 21, estado: 'borrador',
  idioma: 'es', validez_dias: 30, created_at: new Date().toISOString(),
};
const REQ = { data: { id: 'r1', nombre: 'Rafa Páez', telefono: '34655963731', direccion: 'Senda del Obispo 69', texto: 'Cambiar grifo', urgencia: 'urgente', fotos: ['pepe/r1/1.jpg'], idioma: 'es' }, error: null };

const body = (b) => post(Object.assign({ slug: 'pepe', token: 'tok' }, b));

describe('quotes (autónomo)', () => {
  beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });

  it('410 con el Kit apagado y 401 con token malo', async () => {
    delete process.env.QUOTE_REQUESTS_ACTIVE;
    expect((await makeHandler(fakeDb().db)(body({ action: 'list' }))).statusCode).toBe(410);
    process.env.QUOTE_REQUESTS_ACTIVE = '1';
    const { db } = fakeDb({ 'cards.select.single': { data: null, error: { message: 'x' } } });
    expect((await makeHandler(db)(body({ action: 'list' }))).statusCode).toBe(401);
  });

  it('create desde una petición: copia el cliente y guarda el borrador de la IA', async () => {
    const draft = vi.fn(async () => ({ ok: true, titulo: 'Cambiar grifo de cocina', partidas: [{ concepto: 'Grifo', tipo: 'material', cantidad: 1, unidad: 'ud', precio: 62, estimado: true }], dudas: ['¿Qué grifo?'], model: 'claude-haiku-5-5', ms: 1200 }));
    const { db, log, bucket } = fakeDb({ 'cards.select.single': CARD, 'quote_requests.select.single': REQ });
    const res = await makeHandler(db, { draft })(body({ action: 'create', request_id: 'r1', ai: true }));
    expect(res.statusCode).toBe(200);
    const j = JSON.parse(res.body);
    expect(j.ai_result).toBe('ok');
    expect(bucket.download).toHaveBeenCalledWith('pepe/r1/1.jpg');
    expect(draft.mock.calls[0][0]).toMatchObject({ texto: 'Cambiar grifo', urgencia: 'urgente', oficio: 'Fontanero', zona: 'Orihuela' });
    const ins = log.find(q => q.table === 'quotes' && q.op === 'insert').row;
    expect(ins).toMatchObject({ card_slug: 'pepe', request_id: 'r1', cliente_nombre: 'Rafa Páez', cliente_direccion: 'Senda del Obispo 69', titulo: 'Cambiar grifo de cocina', numero: 'P-' + new Date().getUTCFullYear() + '-0001' });
    expect(ins.partidas[0].estimado).toBe(true);
    expect(ins.ia).toEqual({ model: 'claude-haiku-5-5', dudas: ['¿Qué grifo?'], ms: 1200 });
    expect(ins.public_token).toMatch(/^[a-f0-9]{48}$/);
    expect(j.quote.totales.total).toBe(75.02);
    expect(j.quote.public_url).toMatch(/\/q\/[a-f0-9]{48}$/);
  });

  it('si la IA falla, el presupuesto se crea igual, vacío', async () => {
    const draft = vi.fn(async () => ({ ok: false, reason: 'timeout' }));
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quote_requests.select.single': REQ });
    const j = JSON.parse((await makeHandler(db, { draft })(body({ action: 'create', request_id: 'r1', ai: true }))).body);
    expect(j.ai_result).toBe('timeout');
    expect(log.find(q => q.op === 'insert').row.partidas).toEqual([]);
  });

  it('una petición ya presupuestada abre el presupuesto que existe', async () => {
    const draft = vi.fn();
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: QUOTE, error: null } });
    const j = JSON.parse((await makeHandler(db, { draft })(body({ action: 'create', request_id: 'r1', ai: true }))).body);
    expect(j.reused).toBe(true);
    expect(draft).not.toHaveBeenCalled();
    expect(log.some(q => q.op === 'insert')).toBe(false);
  });

  it('create sin petición: el autónomo pone cliente, trabajo y fotos, y la IA prepara el borrador', async () => {
    const draft = vi.fn(async () => ({ ok: true, titulo: 'Pintar salón', partidas: [{ concepto: 'Pintura', tipo: 'material', cantidad: 2, unidad: 'ud', precio: 30, estimado: true }], dudas: [], model: 'm', ms: 900 }));
    const { db, log } = fakeDb({ 'cards.select.single': CARD });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
    const res = await makeHandler(db, { draft })(body({ action: 'create', ai: true, cliente: { nombre: '<b>Ana</b>', telefono: '600 11 22 33', direccion: 'C/ Mayor 1' }, trabajo: 'Pintar el salón, 20 m²', fotos: [{ base64: png }] }));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).ai_result).toBe('ok');
    const arg = draft.mock.calls[0][0];
    expect(arg).toMatchObject({ origen: 'dictado', texto: 'Pintar el salón, 20 m²', oficio: 'Fontanero' });
    expect(arg.images[0]).toMatchObject({ type: 'image', source: { media_type: 'image/png' } });
    expect(db.storage.from).not.toHaveBeenCalled();
    const ins = log.find(q => q.table === 'quotes' && q.op === 'insert').row;
    expect(ins).toMatchObject({ cliente_nombre: 'Ana', cliente_telefono: '34600112233', cliente_direccion: 'C/ Mayor 1', titulo: 'Pintar salón' });
    expect(ins.partidas).toHaveLength(1);
  });

  it('create sin petición y sin IA: guarda el trabajo como título; foto falsa → 400', async () => {
    const draft = vi.fn();
    const { db, log } = fakeDb({ 'cards.select.single': CARD });
    expect((await makeHandler(db, { draft })(body({ action: 'create', trabajo: 'Cambiar enchufe' }))).statusCode).toBe(200);
    expect(draft).not.toHaveBeenCalled();
    expect(log.find(q => q.op === 'insert').row.titulo).toBe('Cambiar enchufe');
    const r = await makeHandler(db, { draft })(body({ action: 'create', ai: true, fotos: [{ base64: Buffer.from('hola').toString('base64') }] }));
    expect(r.statusCode).toBe(400);
  });

  it('petición de otra mini web → 404', async () => {
    const { db } = fakeDb({ 'cards.select.single': CARD });
    expect((await makeHandler(db)(body({ action: 'create', request_id: 'ajena' }))).statusCode).toBe(404);
  });

  it('update guarda solo lo permitido y no toca los aceptados', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: QUOTE, error: null }, 'quotes.update.single': { data: QUOTE, error: null } });
    const res = await makeHandler(db)(body({ action: 'update', id: 'q1', patch: { iva: 10, estado: 'aceptado', partidas: [{ concepto: 'A', precio: 5, cantidad: 2 }] } }));
    expect(res.statusCode).toBe(200);
    const upd = log.find(q => q.op === 'update');
    expect(upd.patch.iva).toBe(10);
    expect(upd.patch.estado).toBeUndefined();
    expect(upd.filters).toContainEqual(['eq', 'card_slug', 'pepe']);

    const { db: db2 } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: Object.assign({}, QUOTE, { estado: 'aceptado' }), error: null } });
    expect((await makeHandler(db2)(body({ action: 'update', id: 'q1', patch: { iva: 10 } }))).statusCode).toBe(409);
  });

  it('update no pisa un presupuesto que el cliente acaba de aceptar', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: Object.assign({}, QUOTE, { estado: 'visto' }), error: null } });
    expect((await makeHandler(db)(body({ action: 'update', id: 'q1', patch: { iva: 10 } }))).statusCode).toBe(409);
    expect(log.find(q => q.op === 'update').filters).toContainEqual(['in', 'estado', ['borrador', 'enviado', 'visto', 'rechazado']]);
  });

  it('sent: pasa a enviado y marca la petición como respondida', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: QUOTE, error: null }, 'quotes.update.single': { data: Object.assign({}, QUOTE, { estado: 'enviado' }), error: null } });
    const res = await makeHandler(db)(body({ action: 'sent', id: 'q1' }));
    expect(res.statusCode).toBe(200);
    expect(log.find(q => q.table === 'quotes' && q.op === 'update').patch.estado).toBe('enviado');
    const reqUpd = log.find(q => q.table === 'quote_requests' && q.op === 'update');
    expect(reqUpd.patch.estado).toBe('respondida');
    expect(JSON.parse(res.body).quote.wa_text).toMatch(/Hola Rafa, soy Pepe/);
  });

  it('sent sin líneas → 400', async () => {
    const { db } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: Object.assign({}, QUOTE, { partidas: [] }), error: null } });
    expect((await makeHandler(db)(body({ action: 'sent', id: 'q1' }))).statusCode).toBe(400);
  });

  it('list devuelve totales', async () => {
    const { db } = fakeDb({ 'cards.select.single': CARD, 'quotes.select': { data: [QUOTE], error: null } });
    const j = JSON.parse((await makeHandler(db)(body({ action: 'list' }))).body);
    expect(j.quotes[0]).toMatchObject({ numero: 'P-2026-0001', total: 121, lineas: 1 });
  });
});

describe('quote-page (cliente)', () => {
  beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });
  const cardRow = { data: { slug: 'pepe', nombre: 'Pepe <Ruiz>', tagline: 'Fontanero', whatsapp: '34600123456', deleted_at: null }, error: null };

  it('un borrador no se ve, salvo en la vista previa del autónomo', async () => {
    const { db } = fakeDb({ 'quotes.select.single': { data: QUOTE, error: null }, 'cards.select.single': cardRow });
    expect((await makePage(db)(get({ t: TOKEN }))).statusCode).toBe(404);
    const prev = await makePage(db)(get({ t: TOKEN, p: '1' }));
    expect(prev.statusCode).toBe(200);
    expect(prev.body).not.toContain('data-a="ask"');
  });

  it('la primera visita pasa de enviado a visto; escapa el nombre', async () => {
    const { db, log } = fakeDb({ 'quotes.select.single': { data: Object.assign({}, QUOTE, { estado: 'enviado' }), error: null }, 'cards.select.single': cardRow });
    const res = await makePage(db)(get({ t: TOKEN }));
    expect(res.statusCode).toBe(200);
    expect(res.headers['X-Robots-Tag']).toContain('noindex');
    expect(res.body).toContain('Pepe &lt;Ruiz&gt;');
    expect(res.body).toContain('data-a="ask"');
    expect(res.body).toContain('121,00');
    expect(log.find(q => q.op === 'update').patch.estado).toBe('visto');
    expect(res.body).toContain('href="/c/pepe"');
  });

  it('token con formato raro → 404 sin tocar la BD', async () => {
    const { db } = fakeDb();
    expect((await makePage(db)(get({ t: 'nope' }))).statusCode).toBe(404);
    expect(db.from).not.toHaveBeenCalled();
  });
});

describe('quote-respond (cliente)', () => {
  let email;
  beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; email = { emails: { send: vi.fn(async () => ({})) } }; });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });

  it('aceptar: guarda y avisa al autónomo con enlace a su editor', async () => {
    const sent = Object.assign({}, QUOTE, { estado: 'visto' });
    const { db, log } = fakeDb({
      'quotes.select.single': { data: sent, error: null },
      'quotes.update.single': { data: Object.assign({}, sent, { estado: 'aceptado' }), error: null },
      'cards.select.single': { data: { slug: 'pepe', nombre: 'Pepe', email: 'pepe@example.com', idioma: 'es', edit_token: 'tok', edit_token_expires_at: null }, error: null },
    });
    const res = await makeRespond(db, email)(post({ t: TOKEN, action: 'aceptar', v: QT.clientVersion(sent) }));
    expect(res.statusCode).toBe(200);
    expect(log.find(q => q.op === 'update').patch.estado).toBe('aceptado');
    const msg = email.emails.send.mock.calls[0][0];
    expect(msg.to).toBe('pepe@example.com');
    expect(msg.subject).toBe('Rafa Páez ha aceptado el presupuesto');
    expect(msg.html).toContain('/es/presupuestos?slug=pepe&amp;token=tok&amp;id=q1');
  });

  it('si el autónomo cambió el precio, el cliente no lo acepta sin verlo', async () => {
    const visto = Object.assign({}, QUOTE, { estado: 'visto' });
    const ahora = Object.assign({}, visto, { partidas: [Object.assign({}, QUOTE.partidas[0], { precio: 900 })] });
    const page = await makePage(fakeDb({ 'quotes.select.single': { data: visto, error: null }, 'cards.select.single': { data: { slug: 'pepe', nombre: 'Pepe' }, error: null } }).db)(get({ t: TOKEN }));
    const v = page.body.match(/ver="([a-f0-9]{16})"/)[1];
    expect(v).toBe(QT.clientVersion(visto));
    for (const b of [{ v }, {}]) {
      const { db, log } = fakeDb({ 'quotes.select.single': { data: ahora, error: null } });
      const res = await makeRespond(db, email)(post(Object.assign({ t: TOKEN, action: 'aceptar' }, b)));
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body).changed).toBe(true);
      expect(log.length).toBe(0);
    }
    // Cambio justo entre la lectura y el UPDATE: no toca ninguna fila.
    const { db, log } = fakeDb({ 'quotes.select.single': { data: Object.assign({ updated_at: 'T1' }, visto), error: null } });
    const res = await makeRespond(db, email)(post({ t: TOKEN, action: 'aceptar', v }));
    expect(res.statusCode).toBe(409);
    expect(log[0].filters).toContainEqual(['eq', 'updated_at', 'T1']);
    expect(email.emails.send).not.toHaveBeenCalled();
  });

  it('no se puede rechazar uno aceptado ni responder a un borrador', async () => {
    const { db } = fakeDb({ 'quotes.select.single': { data: Object.assign({}, QUOTE, { estado: 'aceptado' }), error: null } });
    expect((await makeRespond(db, email)(post({ t: TOKEN, action: 'rechazar' }))).statusCode).toBe(409);
    const { db: db2 } = fakeDb({ 'quotes.select.single': { data: QUOTE, error: null } });
    expect((await makeRespond(db2, email)(post({ t: TOKEN, action: 'aceptar' }))).statusCode).toBe(409);
    expect(email.emails.send).not.toHaveBeenCalled();
  });

  it('acción o token inválidos → 400', async () => {
    const { db } = fakeDb();
    expect((await makeRespond(db, email)(post({ t: TOKEN, action: 'borrar' }))).statusCode).toBe(400);
    expect((await makeRespond(db, email)(post({ t: 'x', action: 'aceptar' }))).statusCode).toBe(400);
  });
});

describe('quote-pdf', () => {
  beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });

  it('el cliente descarga el PDF de un presupuesto enviado', async () => {
    const { db } = fakeDb({ 'quotes.select.single': { data: Object.assign({}, QUOTE, { estado: 'enviado' }), error: null }, 'cards.select.single': { data: { slug: 'pepe', nombre: 'Pepe', deleted_at: null }, error: null } });
    const res = await makePdf(db)(get({ t: TOKEN }));
    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Type']).toBe('application/pdf');
    expect(res.headers['Cache-Control']).toContain('no-store');
    expect(Buffer.from(res.body, 'base64').slice(0, 4).toString()).toBe('%PDF');
  });

  it('un borrador no se descarga con el enlace público; el autónomo necesita su token', async () => {
    const { db } = fakeDb({ 'quotes.select.single': { data: QUOTE, error: null } });
    expect((await makePdf(db)(get({ t: TOKEN }))).statusCode).toBe(404);
    const { db: db2 } = fakeDb({ 'cards.select.single': { data: { slug: 'pepe', edit_token_expires_at: '2000-01-01' }, error: null } });
    expect((await makePdf(db2)(get({ slug: 'pepe', token: 'tok', id: 'q1' }))).statusCode).toBe(401);
  });
});

describe('quotes · Kit (5 gratis)', () => {
  beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });
  const cardWith = (extra) => ({ data: Object.assign({}, CARD.data, extra), error: null });

  it('sin Kit, crear gasta uno de los gratis', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': cardWith({ kit_free_used: 2 }) });
    const res = await makeHandler(db)(body({ action: 'create' }));
    expect(res.statusCode).toBe(200);
    const upd = log.find(q => q.table === 'cards' && q.op === 'update');
    expect(upd.patch).toEqual({ kit_free_used: 3 });
    expect(JSON.parse(res.body).kit).toMatchObject({ free_left: 2, price: '8 € al mes o 60 € al año, IVA incluido' });
  });

  it('agotados los 5, crear devuelve 402 y no gasta IA ni inserta', async () => {
    const draft = vi.fn();
    const { db, log } = fakeDb({ 'cards.select.single': cardWith({ kit_free_used: 5 }), 'quote_requests.select.single': REQ });
    const res = await makeHandler(db, { draft })(body({ action: 'create', request_id: 'r1', ai: true }));
    expect(res.statusCode).toBe(402);
    expect(JSON.parse(res.body)).toMatchObject({ error: 'kit_required', kit: { free_left: 0, can_create: false } });
    expect(draft).not.toHaveBeenCalled();
    expect(log.some(q => q.op === 'insert')).toBe(false);
  });

  it('agotados, abrir el presupuesto ya hecho de una petición sigue funcionando', async () => {
    const { db } = fakeDb({ 'cards.select.single': cardWith({ kit_free_used: 5 }), 'quotes.select.single': { data: QUOTE, error: null } });
    expect((await makeHandler(db)(body({ action: 'create', request_id: 'r1' }))).statusCode).toBe(200);
  });

  it('con Kit (o tarjeta de prueba) no hay límite ni se cuenta', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': cardWith({ kit_free_used: 5, kit_until: '2099-12-31T23:59:59Z', kit_source: 'prueba' }) });
    const res = await makeHandler(db)(body({ action: 'create' }));
    expect(res.statusCode).toBe(200);
    expect(log.some(q => q.table === 'cards' && q.op === 'update')).toBe(false);
    expect(JSON.parse(res.body).kit).toMatchObject({ active: true, unlimited: true });
  });

  it('sin la migración 053 aplicada, nadie se queda fuera', async () => {
    let n = 0;
    const { db } = fakeDb({ 'cards.select.single': () => (n++ === 0 ? { data: null, error: { message: 'column cards.kit_until does not exist' } } : CARD) });
    expect((await makeHandler(db)(body({ action: 'list' }))).statusCode).toBe(200);
  });
});
