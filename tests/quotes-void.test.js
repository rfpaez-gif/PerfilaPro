// Anular, una petición = un presupuesto, y límite diario de IA.
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeHandler } from '../netlify/functions/quotes.js';
import { makeHandler as makeRespond } from '../netlify/functions/quote-respond.js';
import { makeHandler as makePage } from '../netlify/functions/quote-page.js';
import { makeHandler as makePdf } from '../netlify/functions/quote-pdf.js';
import { memDb } from './helpers/mem-db.js';
import { post, get } from './helpers/fake-db.js';
const QT = require('../netlify/functions/lib/quotes.js');
const REG = require('../netlify/functions/lib/registry.js');
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

const TK = 'b'.repeat(48);
const LINE = { concepto: 'Grifo', tipo: 'material', cantidad: 1, unidad: 'ud', precio: 100, estimado: false };
const quote = o => ({ id: 'q', card_slug: 'ana', public_token: TK, numero: 'P-2027-0001', cliente_nombre: 'Eva', partidas: [LINE], iva: 21, validez_dias: 30, estado: 'enviado', idioma: 'es', sent_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: 'T0', ...o });
const REQ = { id: 'r1', card_slug: 'ana', nombre: 'Eva', telefono: '34600111222', texto: 'gotea', fotos: [], idioma: 'es', estado: 'nueva' };
function setup(qs = [], card = {}, deps) {
  const t = { cards: [{ slug: 'ana', edit_token: 't', status: 'active', nombre: 'Ana Gil', idioma: 'es', whatsapp: '34600111222', kit_until: null, kit_free_used: 0, ...card }], quotes: qs, quote_requests: [REQ] };
  const db = memDb(t), h = makeHandler(db, deps);
  const ip = () => `1.1.1.${Math.floor(Math.random() * 250)}`;
  const call = b => h(post({ slug: 'ana', token: 't', ...b }, ip())).then(r => ({ status: r.statusCode, ...JSON.parse(r.body) }));
  return { t, db, call };
}
beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });

describe('anular', () => {
  it.each(['enviado', 'visto', 'aceptado', 'rechazado'])('%s → anulado, con su número, y ya no se toca', async (estado) => {
    const { t, db, call } = setup([quote({ estado })]);
    if (estado === 'aceptado') expect((await call({ action: 'void', id: 'q', desde: 'visto' })).status).toBe(409);
    const r = await call({ action: 'void', id: 'q', desde: estado });
    expect(r.quote).toMatchObject({ estado: 'anulado', estado_previo: estado, numero: 'P-2027-0001', anulable: false });
    expect(r.quote.anulado_at).toBeTruthy();
    for (const b of [{ action: 'update', patch: { iva: 10 } }, { action: 'sent' }, { action: 'delete' }, { action: 'registry_mark', ids: ['q'], estado: 'gestoria' }]) expect((await call({ id: 'q', ...b })).status).toBe(409);
    expect((await call({ action: 'void', id: 'q' })).status).toBe(200); // repetir no cambia nada
    expect(t.quotes[0].estado_previo).toBe(estado);
    const a = await makeRespond(db, null)(post({ t: TK, action: 'aceptar', v: QT.clientVersion(t.quotes[0]) }));
    expect(a.statusCode).toBe(409);
    const html = (await makePage(db)({ ...get({}), path: `/q/${TK}` })).body;
    expect(html).toContain('ha anulado este presupuesto');
    expect(html).not.toContain('data-a="ask"');
    expect((await call({ action: 'create' })).quote.numero).toBe(`P-${new Date().getFullYear()}-0002`);
  });
  it('un borrador se borra, no se anula; lo que está en la gestoría, ninguna de las dos', async () => {
    const { call } = setup([quote({ estado: 'borrador' }), quote({ id: 'q2', numero: 'P-2', estado: 'aceptado', factura: { gestoria_at: 'x' } })]);
    expect((await call({ action: 'void', id: 'q' })).status).toBe(409);
    expect((await call({ action: 'void', id: 'q2' })).status).toBe(409);
    expect((await call({ action: 'delete', id: 'q2' })).status).toBe(409);
  });
  it('en el registro sigue a la vista y no suma', () => {
    const rows = REG.buildRows([quote({ estado: 'anulado', estado_previo: 'aceptado' }), quote({ id: 'n', numero: 'PF-1', tipo: 'nota', estado: 'anulado', estado_previo: 'enviado' }), quote({ id: 'x', estado: 'anulado', estado_previo: 'enviado' })]);
    const total = QT.totals(quote()).total;
    expect(total).toBeGreaterThan(0);
    expect(rows.map(r => [r.numero, r.estado, r.total]).sort()).toEqual([['P-2027-0001', 'anulado', total], ['PF-1', 'anulado', total]]);
    // En el Excel: importe tachado y fuera de la suma.
    const sheet = REG.buildSheet({ rows: rows.concat(REG.buildRows([quote({ id: 'v', numero: 'P-9', estado: 'aceptado' })])), card: { nombre: 'Ana' }, siteUrl: 'https://x.es', lang: 'es' });
    const fila = n => sheet.rows.find(r => r[1] === n);
    expect([fila('PF-1')[11], fila('P-9')[11]]).toEqual([{ v: total, s: 'moneyStrike' }, { v: total, s: 'money' }]);
    expect(sheet.rows.at(-1)[11]).toMatchObject({ v: total, f: 'SUMIF(M5:M7,"<>Anulado",L5:L7)' });
  });
  it('anular no devuelve el presupuesto gratis', async () => {
    const { t, call } = setup();
    const { quote: q } = await call({ action: 'create' });
    await call({ action: 'update', id: q.id, patch: { partidas: [LINE] } });
    await call({ action: 'sent', id: q.id });
    expect((await call({ action: 'void', id: q.id })).quote.estado).toBe('anulado');
    expect(t.cards[0].kit_free_used).toBe(1);
  });
});

describe('una petición, un presupuesto', () => {
  it('dos pestañas a la vez: uno solo, y el gratis reservado vuelve', async () => {
    const { t, call } = setup();
    const rs = await Promise.all([1, 2, 3].map(() => call({ action: 'create', request_id: 'r1' })));
    expect(rs.map(r => r.status)).toEqual([200, 200, 200]);
    expect(new Set(rs.map(r => r.quote.id)).size).toBe(1);
    expect(t.quotes).toHaveLength(1);
    expect(t.cards[0].kit_free_used).toBe(1);
  });
  it('si se anula, la petición admite otro', async () => {
    const { t, call } = setup([quote({ request_id: 'r1' })]);
    await call({ action: 'void', id: 'q' });
    expect((await call({ action: 'create', request_id: 'r1' })).reused).toBeUndefined();
    expect(t.quotes).toHaveLength(2);
  });
});

describe('vista previa de un borrador', () => {
  it.each(['presupuesto', 'nota'])('%s: el enlace al PDF que enseña la página abre', async (tipo) => {
    const { db } = setup([quote({ estado: 'borrador', tipo, sent_at: null })]);
    const page = (await makePage(db)({ ...get({ p: '1' }), path: `/q/${TK}` })).body;
    expect(page).toContain('Vista previa');
    expect(page.includes('tendrá el botón')).toBe(tipo === 'presupuesto');
    const href = page.match(/href="(\/api\/quote-pdf[^"]+)"/)[1].replace(/&amp;/g, '&');
    const r = await makePdf(db)(get(Object.fromEntries(new URL(href, 'https://x.es').searchParams)));
    expect(r.statusCode).toBe(200);
    expect(r.headers['Content-Type']).toBe('application/pdf');
    expect((await makePdf(db)(get({ t: TK }))).statusCode).toBe(404); // sin vista previa, el borrador no sale
  });
  it('enviado: el cliente no ve el aviso', async () => {
    const { db } = setup([quote()]);
    expect((await makePage(db)({ ...get({}), path: `/q/${TK}` })).body).not.toContain('Vista previa');
  });
});
