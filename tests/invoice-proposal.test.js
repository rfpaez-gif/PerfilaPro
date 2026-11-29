import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeHandler } from '../netlify/functions/quotes.js';
import { makeHandler as makePdf } from '../netlify/functions/quote-pdf.js';
import { fakeDb, post, get } from './helpers/fake-db.js';
const IP = require('../netlify/functions/lib/invoice-proposal.js');
const { buildInvoiceProposalPDF } = require('../netlify/functions/lib/quote-pdf.js');
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

// Kit del Autónomo · Fase 2b · propuesta de factura desde un presupuesto aceptado.

const CARD = { data: { slug: 'pepe', nombre: 'Pepe Ruiz', tagline: 'Fontanero', idioma: 'es', edit_token_expires_at: null }, error: null };
const ACCEPTED = {
  id: 'q1', card_slug: 'pepe', numero: 'P-2026-0001', public_token: 'a'.repeat(48), cliente_nombre: 'Rafa Páez', cliente_direccion: 'Senda del Obispo 69',
  titulo: 'Grifo', partidas: [{ concepto: 'Grifo', tipo: 'material', cantidad: 1, unidad: 'ud', precio: 100, estimado: false }], iva: 21,
  estado: 'aceptado', idioma: 'es', responded_at: '2026-11-28T10:00:00Z', created_at: '2026-11-27T10:00:00Z',
};
const FISCAL = { nombre: 'José Ruiz Pérez', nif: '12345678Z', direccion: 'C/ Mayor 1, Orihuela' };
const body = (b) => post(Object.assign({ slug: 'pepe', token: 'tok' }, b));

describe('lib/invoice-proposal', () => {
  it('valida DNI, NIE y CIF', () => {
    expect(IP.isValidNif('12345678Z')).toBe(true);
    expect(IP.isValidNif('12.345.678-z')).toBe(true);
    expect(IP.isValidNif('12345678A')).toBe(false);
    expect(IP.isValidNif('X1234567L')).toBe(true);
    expect(IP.isValidNif('X1234567A')).toBe(false);
    expect(IP.isValidNif('B12345678')).toBe(true);
    expect(IP.isValidNif('hola')).toBe(false);
  });

  it('los datos fiscales del autónomo son obligatorios', () => {
    expect(IP.sanitizeFiscal({ nombre: 'Pepe', nif: '12345678z', direccion: 'C/ Mayor' })).toEqual({ fiscal: { nombre: 'Pepe', nif: '12345678Z', direccion: 'C/ Mayor' } });
    expect(IP.sanitizeFiscal({ nombre: '', nif: '12345678Z', direccion: 'x' }).error).toBe('nombre');
    expect(IP.sanitizeFiscal({ nombre: 'P', nif: '1', direccion: 'x' }).error).toBe('nif');
    expect(IP.sanitizeFiscal({ nombre: 'P', nif: '12345678Z', direccion: '' }).error).toBe('direccion');
  });

  it('el NIF del cliente es opcional pero, si viene, válido; IRPF solo 0/7/15', () => {
    expect(IP.sanitizeFactura({ cliente_nombre: '<b>Rafa</b>', irpf: 99 }).factura).toEqual({ cliente_nombre: 'Rafa', cliente_nif: null, cliente_direccion: null, irpf: 0 });
    expect(IP.sanitizeFactura({ cliente_nombre: 'Rafa', cliente_nif: 'mal' }).error).toBe('cliente_nif');
    expect(IP.sanitizeFactura({ cliente_nif: '12345678Z' }).error).toBe('cliente_nombre');
    expect(IP.sanitizeFactura({ cliente_nombre: 'SL', cliente_nif: 'B12345678', irpf: '15' }).factura.irpf).toBe(15);
  });

  it('la retención se resta sobre la base', () => {
    expect(IP.invoiceTotals(ACCEPTED, 15)).toMatchObject({ base: 100, iva: 21, irpf_pct: 15, irpf: 15, total: 106 });
    expect(IP.invoiceTotals(ACCEPTED, 0)).toMatchObject({ irpf: 0, total: 121 });
  });

  it('el PDF dice que no es una factura', async () => {
    const pdf = await buildInvoiceProposalPDF({ quote: ACCEPTED, card: CARD.data, fiscal: FISCAL, factura: { cliente_nombre: 'Rafa', irpf: 15 } });
    expect(pdf.slice(0, 4).toString()).toBe('%PDF');
    // Una sola página: el pie no abre otra.
    expect((pdf.toString('latin1').match(/\/Type \/Page\b/g) || []).length).toBe(1);
  });
});

describe('quotes · invoice', () => {
  beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });

  it('guarda la propuesta con el emisor dentro y recuerda los datos fiscales', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: ACCEPTED, error: null } });
    const res = await makeHandler(db)(body({ action: 'invoice', id: 'q1', fiscal: FISCAL, factura: { cliente_nombre: 'Rafa Páez', cliente_nif: 'B12345678', irpf: 15 } }));
    expect(res.statusCode).toBe(200);
    const j = JSON.parse(res.body);
    expect(j.totales).toMatchObject({ base: 100, irpf: 15, total: 106 });
    const qUpd = log.find(q => q.table === 'quotes' && q.op === 'update');
    expect(qUpd.patch.factura).toMatchObject({ cliente_nif: 'B12345678', irpf: 15, emisor: FISCAL });
    expect(qUpd.filters).toContainEqual(['eq', 'card_slug', 'pepe']);
    expect(log.find(q => q.table === 'cards' && q.op === 'update').patch).toEqual({ datos_fiscales: FISCAL });
  });

  it('solo desde un presupuesto aceptado', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: Object.assign({}, ACCEPTED, { estado: 'visto' }), error: null } });
    expect((await makeHandler(db)(body({ action: 'invoice', id: 'q1', fiscal: FISCAL, factura: { cliente_nombre: 'R' } }))).statusCode).toBe(409);
    expect(log.some(q => q.op === 'update')).toBe(false);
  });

  it('NIF mal → 400 con el campo, sin guardar', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: ACCEPTED, error: null } });
    const res = await makeHandler(db)(body({ action: 'invoice', id: 'q1', fiscal: Object.assign({}, FISCAL, { nif: '123' }), factura: { cliente_nombre: 'R' } }));
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).field).toBe('nif');
    expect(log.some(q => q.op === 'update')).toBe(false);
  });

  it('get devuelve los datos fiscales guardados', async () => {
    const { db } = fakeDb({ 'cards.select.single': { data: Object.assign({}, CARD.data, { datos_fiscales: FISCAL }), error: null }, 'quotes.select.single': { data: ACCEPTED, error: null } });
    expect(JSON.parse((await makeHandler(db)(body({ action: 'get', id: 'q1' }))).body).fiscal).toEqual(FISCAL);
  });

  it('sin la migración 054 aplicada, los presupuestos siguen funcionando', async () => {
    let c = 0, q = 0;
    const { db } = fakeDb({
      'cards.select.single': () => (c++ === 0 ? { data: null, error: { message: 'column cards.datos_fiscales does not exist' } } : CARD),
      'quotes.select.single': () => (q++ === 0 ? { data: null, error: { message: 'column quotes.factura does not exist' } } : { data: ACCEPTED, error: null }),
    });
    const res = await makeHandler(db)(body({ action: 'get', id: 'q1' }));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).quote.numero).toBe('P-2026-0001');
  });
});

describe('quote-pdf · doc=factura', () => {
  beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });
  const withFactura = Object.assign({}, ACCEPTED, { factura: { cliente_nombre: 'Rafa', irpf: 0, emisor: FISCAL, generated_at: '2026-11-29T10:00:00Z' } });

  it('el autónomo descarga la propuesta de factura', async () => {
    const { db } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: withFactura, error: null } });
    const res = await makePdf(db)(get({ slug: 'pepe', token: 'tok', id: 'q1', doc: 'factura' }));
    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Disposition']).toContain('propuesta-factura-P-2026-0001.pdf');
    expect(res.headers['Cache-Control']).toContain('no-store');
  });

  it('no sale con el enlace del cliente ni sin propuesta preparada', async () => {
    const { db } = fakeDb({ 'quotes.select.single': { data: withFactura, error: null } });
    expect((await makePdf(db)(get({ t: 'a'.repeat(48), doc: 'factura' }))).statusCode).toBe(404);
    const { db: db2 } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: ACCEPTED, error: null } });
    expect((await makePdf(db2)(get({ slug: 'pepe', token: 'tok', id: 'q1', doc: 'factura' }))).statusCode).toBe(404);
  });
});
