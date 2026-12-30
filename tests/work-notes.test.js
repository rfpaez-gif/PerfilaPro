import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeHandler } from '../netlify/functions/quotes.js';
import { makeHandler as makeRespond } from '../netlify/functions/quote-respond.js';
import { makeHandler as makePage } from '../netlify/functions/quote-page.js';
import { makeHandler as makePdf } from '../netlify/functions/quote-pdf.js';
import { fakeDb, post, get } from './helpers/fake-db.js';
const QT = require('../netlify/functions/lib/quotes.js');
const AI = require('../netlify/functions/lib/quote-ai.js');
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

// «Factura»: propuesta de factura, tipo 'nota' (migración 056): trabajo ya hecho, con precio y sin aceptación.

const TOKEN = 'b'.repeat(48);
const CARD = { data: { slug: 'pepe', nombre: 'Pepe Ruiz', tagline: 'Fontanero', idioma: 'es', whatsapp: '34600123456', edit_token_expires_at: null }, error: null };
const NOTA = {
  id: 'n1', card_slug: 'pepe', tipo: 'nota', numero: 'PF-2026-0001', public_token: TOKEN, cliente_nombre: 'Ana López', titulo: 'Cambio de grifo',
  partidas: [{ concepto: 'Grifo', tipo: 'material', cantidad: 1, unidad: 'ud', precio: 100, estimado: false }], iva: 21, estado: 'enviado',
  idioma: 'es', validez_dias: 30, fecha_trabajo: '2026-12-29', created_at: '2026-12-30T10:00:00Z', sent_at: '2026-12-30T10:00:00Z',
};
const FISCAL = { nombre: 'José Ruiz', nif: '12345678Z', direccion: 'C/ Mayor 1' };
const nota = (x) => ({ data: Object.assign({}, NOTA, x), error: null });
const body = (b) => post(Object.assign({ slug: 'pepe', token: 'tok' }, b));

describe('nota de trabajo', () => {
  beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });

  it('create: numeración PF-, fecha del trabajo, IA avisada y gasta de los mismos 5', async () => {
    const draft = vi.fn(async () => ({ ok: true, titulo: 'Cambio de grifo', partidas: [], dudas: [], model: 'm', ms: 1 }));
    const { db, log } = fakeDb({ 'cards.select.single': { data: Object.assign({}, CARD.data, { kit_free_used: 4 }), error: null } });
    const res = await makeHandler(db, { draft })(body({ action: 'create', tipo: 'nota', ai: true, trabajo: 'Cambiado el grifo' }));
    expect(res.statusCode).toBe(200);
    const row = log.find(q => q.op === 'insert').row;
    expect(row).toMatchObject({ tipo: 'nota', numero: `PF-${new Date().getUTCFullYear()}-0001`, notas: null });
    expect(row.fecha_trabajo).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(draft.mock.calls[0][0].tipo).toBe('nota');
    expect(JSON.parse(res.body)).toMatchObject({ quote: { tipo: 'nota' }, kit: { free_left: 0, can_create: false } });
  });

  it('con los 5 gastados en presupuestos, la nota también pide el Kit', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': { data: Object.assign({}, CARD.data, { kit_free_used: 5 }), error: null } });
    expect((await makeHandler(db)(body({ action: 'create', tipo: 'nota' }))).statusCode).toBe(402);
    expect(log.some(q => q.op === 'insert')).toBe(false);
  });

  it('un presupuesto no escribe las columnas de la 056', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': CARD });
    await makeHandler(db)(body({ action: 'create' }));
    const row = log.find(q => q.op === 'insert').row;
    expect(row).not.toHaveProperty('tipo');
    expect(row).not.toHaveProperty('fecha_trabajo');
  });

  it('sin la 056: presupuestos bien; la nota, 503 sin gastar cuota', async () => {
    const missing = { data: null, error: { message: 'column quotes.tipo does not exist' } };
    const { db } = fakeDb({
      'cards.select.single': CARD,
      'quotes.select': (() => { let n = 0; return () => (n++ === 0 ? missing : { data: [], error: null }); })(),
      'quotes.select.single': (() => { let n = 0; return () => (n++ === 0 ? missing : { data: Object.assign({}, NOTA, { tipo: undefined, numero: 'P-2026-0001' }), error: null }); })(),
    });
    expect((await makeHandler(db)(body({ action: 'list' }))).statusCode).toBe(200);
    expect(JSON.parse((await makeHandler(db)(body({ action: 'get', id: 'n1' }))).body).quote.tipo).toBe('presupuesto');
    const { db: db2, log } = fakeDb({ 'cards.select.single': CARD, 'quotes.insert.single': missing });
    expect((await makeHandler(db2)(body({ action: 'create', tipo: 'nota' }))).statusCode).toBe(503);
    expect(log.some(q => q.table === 'cards')).toBe(false);
  });

  it('update guarda la fecha; cerrada con la propuesta de factura → 409', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': nota(), 'quotes.update.single': nota() });
    await makeHandler(db)(body({ action: 'update', id: 'n1', patch: { fecha_trabajo: '2026-12-28' } }));
    expect(log.find(q => q.op === 'update').patch.fecha_trabajo).toBe('2026-12-28');
    expect(QT.sanitizePatch({ fecha_trabajo: '2026-02-31' })).toEqual({});
    const { db: db2 } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': nota({ factura: { emisor: FISCAL } }) });
    expect((await makeHandler(db2)(body({ action: 'update', id: 'n1', patch: { iva: 10 } }))).statusCode).toBe(409);
  });

  it('propuesta de factura: desde una nota enviada o vista, no desde un borrador', async () => {
    const run = async (estado) => {
      const { db } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': nota({ estado }) });
      return (await makeHandler(db)(body({ action: 'invoice', id: 'n1', fiscal: FISCAL, factura: { cliente_nombre: 'Ana' } }))).statusCode;
    };
    expect(await run('enviado')).toBe(200);
    expect(await run('visto')).toBe(200);
    expect(await run('borrador')).toBe(409);
  });

  it('el cliente la ve sin aceptar ni validez, y responder da 409', async () => {
    const { db, log } = fakeDb({ 'quotes.select.single': nota(), 'cards.select.single': CARD });
    const res = await makePage(db)(get({ t: TOKEN }));
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Propuesta de factura PF-2026-0001');
    expect(res.body).toContain('29 de diciembre de 2026');
    expect(res.body).toContain('no es una factura');
    expect(res.body).not.toContain('data-a="ask"');
    expect(res.body).not.toContain('data-a="no"');
    expect(res.body).not.toContain('Válido hasta');
    expect(log.find(q => q.op === 'update').patch.estado).toBe('visto');
    const { db: db2, log: log2 } = fakeDb({ 'quotes.select.single': nota() });
    expect((await makeRespond(db2, null)(post({ t: TOKEN, action: 'aceptar' }))).statusCode).toBe(409);
    expect(log2).toEqual([]);
  });

  it('PDF de la nota y de su propuesta de factura', async () => {
    const { db } = fakeDb({ 'quotes.select.single': nota({ factura: { cliente_nombre: 'Ana', irpf: 0, emisor: FISCAL } }), 'cards.select.single': CARD });
    const a = await makePdf(db)(get({ t: TOKEN }));
    expect(a.headers['Content-Disposition']).toContain('propuesta-factura-PF-2026-0001.pdf');
    expect((await makePdf(db)(get({ slug: 'pepe', token: 'tok', id: 'n1', doc: 'factura' }))).statusCode).toBe(200);
  });

  it('WhatsApp y prompt hablan de una nota, en los dos idiomas', () => {
    expect(QT.waSendText({ card: CARD.data, quote: NOTA, url: 'U' })).toMatch(/^Hola Ana, soy Pepe\. Te paso la propuesta de factura del trabajo: 121,00.€ con IVA\. La puedes ver aquí: U$/);
    expect(QT.waSendText({ card: { nombre: 'Pep', idioma: 'ca' }, quote: NOTA, url: 'U' })).toContain('la proposta de factura de la feina');
    expect(AI.systemPrompt({ idioma: 'es', tipo: 'nota' })).toContain('YA HA HECHO');
  });
});
