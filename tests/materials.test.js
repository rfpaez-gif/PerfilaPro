import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { makeHandler } from '../netlify/functions/quotes.js';
import { renderQuote } from '../netlify/functions/quote-page.js';
import { fakeDb, post } from './helpers/fake-db.js';
const MAT = require('../netlify/functions/lib/materials.js');
const QT = require('../netlify/functions/lib/quotes.js');
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

const line = o => ({ a: 'Tubo', n: 10, u: 'm', p: 6.2, d: '30', i: 43.4, x: false, ...o });
const block = (o = {}) => ({
  concepto: 'Materiales', precio: 99999, vista: 'agrupado', margen: { modo: 'pct', pct: 25 },
  detalle: [{ concepto: 'Tubo', cantidad: 10, unidad: 'm', coste: 4.3417, tarifa: 6.2, pvp: 5.43 }, { concepto: 'Saco', cantidad: 2, unidad: 'kg', coste: 7.77, pvp: 9.71 }], ...o,
});
const q = (vista, extra = {}) => ({ idioma: 'es', titulo: 'Cambio del grifo', iva: 21, numero: 'PF-2026-0001', estado: 'visto', tipo: 'nota', public_token: 'a'.repeat(48), created_at: '2026-12-31T10:00:00Z',
  partidas: QT.sanitizePartidas([{ concepto: 'Mano de obra', tipo: 'mano_obra', cantidad: 2, unidad: 'h', precio: 35 }, block({ vista })]), ...extra });

describe('materiales · cuentas del albarán', () => {
  it('coste neto y tarifa por unidad; el importe manda', () => {
    expect(MAT.lineToItem(line(), 1)).toMatchObject({ cantidad: 10, unidad: 'm', coste: 4.34, tarifa: 6.2, dudoso: false });
    expect(MAT.factorDto('40+5')).toBeCloseTo(0.57);
    expect(MAT.factorDto('12,5 %')).toBeCloseTo(0.875);
    expect(MAT.factorDto('neto')).toBeNull();
  });
  it('precio por 100 unidades: se reconoce porque solo así cuadra', () => {
    expect(MAT.lineToItem(line({ n: 12, u: 'ud', p: 85, d: '40+5', i: 5.81 }), 1)).toMatchObject({ tarifa: 0.85, coste: 0.4842, dudoso: false });
  });
  it('lo que no cuadra, no se lee o es una devolución sale dudoso; sin precio, coste null', () => {
    expect(MAT.lineToItem(line({ i: 60 }), 1)).toMatchObject({ coste: 6, tarifa: null, dudoso: true });
    expect(MAT.lineToItem(line({ x: true }), 1).dudoso).toBe(true);
    expect(MAT.lineToItem(line({ n: -2 }), 1)).toMatchObject({ cantidad: 0, dudoso: true });
    expect(MAT.lineToItem(line({ p: null, i: null, d: '' }), 1)).toMatchObject({ coste: null, tarifa: null });
  });
  it('compara la suma con la del papel y quita el IVA de los tiques', () => {
    expect(MAT.parseReading({ es_albaran: true, iva_incluido: false, suma: 43.4, lineas: [line()] })).toMatchObject({ cuadra: true });
    expect(MAT.parseReading({ es_albaran: true, iva_incluido: false, suma: 60, lineas: [line()] })).toMatchObject({ cuadra: false, leido: 43.4, papel: 60 });
    const t = MAT.parseReading({ es_albaran: true, iva_incluido: true, suma: 12.1, lineas: [line({ n: 1, p: 12.1, d: '', i: 12.1 })] });
    expect(t.items[0]).toMatchObject({ coste: 10, tarifa: 10 });
    expect(t.cuadra).toBe(true);
    expect(MAT.parseReading({ es_albaran: false, lineas: [line()] })).toEqual({ ok: false, reason: 'nada' });
    expect(MAT.parseReading(null).ok).toBe(false);
  });
});

describe('materiales · lo que ve el cliente', () => {
  it('el servidor recalcula el precio del bloque', () => {
    expect(q('agrupado').partidas[1]).toMatchObject({ precio: 73.72, cantidad: 1, tipo: 'material' });
  });
  it('mismo total en las tres vistas y nunca el coste', () => {
    for (const [vista, n] of [['agrupado', 2], ['detallado', 3], ['todo', 1]]) {
      const x = q(vista);
      const lines = QT.clientLines(x);
      expect(lines).toHaveLength(n);
      expect(QT.totals({ ...x, partidas: lines }).total).toBe(QT.totals(x).total);
      expect(JSON.stringify(lines)).not.toMatch(/coste|tarifa|margen|4\.3417/);
      const { html } = renderQuote({ quote: x, card: { nombre: 'Pepe', slug: 'pepe' }, lang: 'es', preview: true });
      expect(html).not.toMatch(/4,34|7,77|margen/);
    }
    expect(QT.clientLines(q('todo'))[0].concepto).toBe('Cambio del grifo (material incluido)');
  });
  it('porcentaje de material sobre la base', () => {
    expect(MAT.materialShare(q('agrupado')).pct).toBe(51.3);
    expect(MAT.materialShare({ partidas: [] }).pct).toBe(0);
  });
});

describe('quotes · materials', () => {
  beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });
  const CARD = { data: { slug: 'pepe', nombre: 'Pepe', idioma: 'es', edit_token_expires_at: null, kit_free_used: 5 }, error: null };
  const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]).toString('base64');
  it('lee la foto sin guardar nada ni gastar cuota; rechaza lo que no es imagen', async () => {
    const { db, log } = fakeDb({ 'cards.select.single': CARD });
    const readDelivery = vi.fn(async () => ({ ok: true, items: [] }));
    const h = makeHandler(db, { readDelivery });
    const r = await h(post({ slug: 'pepe', token: 'tok', action: 'materials', foto: { base64: JPG } }));
    expect(r.statusCode).toBe(200);
    expect(readDelivery.mock.calls[0][0].image.source.media_type).toBe('image/jpeg');
    expect(log.filter(x => x.op && x.op !== 'select')).toEqual([]);
    expect((await h(post({ slug: 'pepe', token: 'tok', action: 'materials', foto: { base64: 'aG9sYQ==' } }))).statusCode).toBe(400);
    expect((await h(post({ slug: 'pepe', token: 'tok', action: 'materials' }))).statusCode).toBe(400);
  });
  it('la IA que falla no rompe nada', async () => {
    const client = { messages: { create: async () => { throw Object.assign(new Error('x'), { name: 'APIConnectionTimeoutError' }); } } };
    expect(await MAT.readDelivery({ client, image: {}, idioma: 'es' })).toEqual({ ok: false, reason: 'timeout' });
  });
});
