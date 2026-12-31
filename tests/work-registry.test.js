import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeHandler } from '../netlify/functions/quotes.js';
import { makeHandler as makeXls } from '../netlify/functions/quote-registry.js';
import { fakeDb, post, get } from './helpers/fake-db.js';
const QT = require('../netlify/functions/lib/quotes.js');
const REG = require('../netlify/functions/lib/registry.js');
const { crc32 } = require('../netlify/functions/lib/xlsx-mini.js');
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

const CARD = { data: { slug: 'pepe', nombre: 'Pepe', idioma: 'es', edit_token_expires_at: null, datos_fiscales: { nombre: 'José Ruiz', nif: '12345678Z', direccion: 'C/ Mayor 1' } }, error: null };
const L = (precio) => [{ concepto: 'X', tipo: 'otro', cantidad: 1, unidad: 'ud', precio }];
const base = { card_slug: 'pepe', iva: 21, idioma: 'es', created_at: '2026-12-30T10:00:00Z' };
const Q = [
  { ...base, id: 'p1', numero: 'P-2026-0001', tipo: 'presupuesto', estado: 'enviado', partidas: L(10), public_token: 'a'.repeat(48) },
  { ...base, id: 'p2', numero: 'P-2026-0002', tipo: 'presupuesto', estado: 'aceptado', partidas: L(200), responded_at: '2026-12-31T23:30:00Z', cliente_nombre: '=1+1 <Bar>', public_token: 'b'.repeat(48) },
  { ...base, id: 'n1', numero: 'PF-2026-0001', tipo: 'nota', estado: 'visto', fecha_trabajo: '2026-12-29', partidas: L(100), cliente_nombre: 'Ana', public_token: 'c'.repeat(48) },
  { ...base, id: 'n2', numero: 'PF-2026-0002', tipo: 'nota', estado: 'borrador', fecha_trabajo: '2026-12-28', partidas: L(50), public_token: 'd'.repeat(48) },
];
const body = (b) => post(Object.assign({ slug: 'pepe', token: 'tok' }, b));

describe('registro de trabajos', () => {
  beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });

  it('una fila por trabajo: fuera los presupuestos sin aceptar; fecha de España', () => {
    const r = REG.buildRows(Q);
    expect(r.map(x => [x.numero, x.fecha, x.estado])).toEqual([
      ['P-2026-0002', '2027-01-01', 'por_facturar'], ['PF-2026-0001', '2026-12-29', 'por_facturar'], ['PF-2026-0002', '2026-12-28', 'borrador'],
    ]);
    expect(r[1]).toMatchObject({ base: 100, iva: 21, total: 121 });
  });

  it('estados: gestoría y facturada cierran el trabajo; volver atrás lo abre y conserva los datos fiscales', () => {
    const f1 = QT.setRegistroEstado({ ...Q[2], factura: { cliente_nif: 'B12345678' } }, 'gestoria');
    expect(f1).toMatchObject({ cliente_nif: 'B12345678' });
    expect(QT.registroEstado({ ...Q[2], factura: f1 })).toBe('gestoria');
    expect(QT.isLocked({ ...Q[2], factura: f1 })).toBe(true);
    const f2 = QT.setRegistroEstado({ ...Q[2], factura: f1 }, 'facturada', '<b>F-7</b>');
    expect(f2.numero_oficial).toBe('F-7');
    const f3 = QT.setRegistroEstado({ ...Q[2], factura: f2 }, 'por_facturar');
    expect(f3).toEqual({ cliente_nif: 'B12345678' });
    expect(QT.isLocked({ ...Q[2], factura: f3 })).toBe(false);
  });

  it('registry_mark guarda solo trabajos del autónomo ya enviados', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quotes.select': { data: [Q[1], Q[2]], error: null } });
    expect((await makeHandler(db)(body({ action: 'registry_mark', ids: ['p2', 'n1'], estado: 'gestoria' }))).statusCode).toBe(200);
    const ups = log.filter(q => q.op === 'update');
    expect(ups).toHaveLength(2);
    ups.forEach((u) => { expect(u.patch.factura.gestoria_at).toBeTruthy(); expect(u.filters).toContainEqual(['eq', 'card_slug', 'pepe']); });
    const { db: d2, log: l2 } = fakeDb({ 'cards.select.single': CARD, 'quotes.select': { data: [Q[3]], error: null } });
    expect((await makeHandler(d2)(body({ action: 'registry_mark', ids: ['n2'], estado: 'gestoria' }))).statusCode).toBe(409);
    expect((await makeHandler(d2)(body({ action: 'registry_mark', ids: ['n2'], estado: 'oculta' }))).statusCode).toBe(400);
    expect(l2).toEqual([]);
  });

  it('lo que está en la gestoría no se borra, y preparar el NIF no pierde el estado', async () => {
    const q = { ...Q[2], factura: { gestoria_at: '2026-12-30T10:00:00Z' } };
    const { db, log } = fakeDb({ 'cards.select.single': CARD, 'quotes.select.single': { data: q, error: null } });
    expect((await makeHandler(db)(body({ action: 'delete', id: 'n1' }))).statusCode).toBe(409);
    expect(log).toEqual([]);
    await makeHandler(db)(body({ action: 'invoice', id: 'n1', fiscal: CARD.data.datos_fiscales, factura: { cliente_nombre: 'Ana' } }));
    expect(log.find(x => x.table === 'quotes').patch.factura).toMatchObject({ gestoria_at: '2026-12-30T10:00:00Z', emisor: { nif: '12345678Z' } });
  });

  it('Excel: sin borradores, con enlace al PDF; token malo → 401', async () => {
    const { db } = fakeDb({ 'cards.select.single': CARD, 'quotes.select': { data: Q, error: null } });
    const res = await makeXls(db)(get({ slug: 'pepe', token: 'tok' }));
    expect(res.statusCode).toBe(200);
    expect(res.headers['Cache-Control']).toContain('no-store');
    const z = Buffer.from(res.body, 'base64').toString('utf8');
    expect(z.slice(0, 2)).toBe('PK');
    expect(z).toContain('José Ruiz');
    expect(z).toContain(`/api/quote-pdf?t=${'c'.repeat(48)}`);
    expect(z).toContain('=1+1 &lt;Bar&gt;</t>');
    expect(z).not.toContain('PF-2026-0002');
    expect(z).not.toContain('P-2026-0001<');
    const one = Buffer.from((await makeXls(db)(get({ slug: 'pepe', token: 'tok', ids: 'n1' }))).body, 'base64').toString('utf8');
    expect(one).not.toContain('P-2026-0002');
    expect((await makeXls(fakeDb().db)(get({ slug: 'pepe', token: 'x' }))).statusCode).toBe(401);
    expect(crc32(Buffer.from('123456789'))).toBe(0xCBF43926);
  });
});
