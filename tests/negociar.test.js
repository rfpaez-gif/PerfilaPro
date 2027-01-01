// Ajustar el precio a lo acordado con el cliente y calcular hasta dónde se
// puede bajar. El navegador hace la cuenta y el servidor la comprueba.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
const QT = require('../netlify/functions/lib/quotes.js');
const M = require('../netlify/functions/lib/money.js');
const MAT = require('../netlify/functions/lib/materials.js');
import { memDb } from './helpers/mem-db.js';
import { post } from './helpers/fake-db.js';
const { makeHandler: quotes } = require('../netlify/functions/quotes.js');
const { makeHandler: pagina } = require('../netlify/functions/quote-page.js');

function editor(lang) {
  const html = readFileSync(`public/${lang}/presupuestos.html`, 'utf8');
  const cut = (a, b) => { const i = html.indexOf(a); expect(i, a).toBeGreaterThan(0); return html.slice(i, html.indexOf(b, i)); };
  return new Function(`${cut('  // Importes: igual que lib/money.js', '  function eur(')}\n${cut('  function sinDto(q)', '  function margenMin(')}\nreturn { baseFor, minBase, negociar };`)();
}
const ED = { es: editor('es'), ca: editor('ca') };
const linea = (precio, extra) => ({ concepto: 'Obra', tipo: 'mano_obra', cantidad: 1, unidad: 'servicio', precio, estimado: false, ...extra });
const dto = precio => ({ concepto: 'Descuento acordado', tipo: 'descuento', cantidad: 1, unidad: 'servicio', precio, estimado: false });

describe('cifra acordada', () => {
  it('nunca se pasa, y se queda como mucho a un céntimo', () => {
    const peor = {};
    for (const iva of [0, 4, 10, 21]) for (let c = 1; c < 3000000; c += 97) {
      const cifra = c / 100, b = M.baseFor(cifra, iva, true);
      const falta = Math.round((cifra - QT.r2(b + QT.r2(b * iva / 100))) * 100);
      if (falta < 0 || falta > 1) throw new Error(`${cifra} al ${iva} %: ${falta} céntimos`);
      if (ED.es.baseFor(cifra, iva, true) !== b || ED.ca.baseFor(cifra, iva, true) !== b) throw new Error(`el editor no da lo mismo: ${cifra}`);
      peor[falta] = 1;
    }
    expect(peor).toEqual({ 0: 1, 1: 1 });
    expect(M.baseFor(121, 21, true)).toBe(100);
    expect(M.baseFor(18500, 21, false)).toBe(18500);
  });

  it('20.000 € → 18.500 €, con IVA y sin él', () => {
    for (const [con, precio] of [[true, 16528.93], [false, 20000]]) {
      const q = { partidas: [linea(precio)], iva: 21 };
      const r = ED.es.negociar(q, 18500, con, null);
      const t = QT.totals({ iva: 21, partidas: QT.sanitizePartidas([...q.partidas, dto(-QT.r2(r.bruto - r.base))]) });
      expect(con ? t.total : t.base).toBe(18500);
    }
  });
});

describe('límite', () => {
  const q = { iva: 21, partidas: [linea(12000, { coste: 9000 }), linea(8000, { coste: 6280 })] };
  it('el ejemplo de Rafa: cuesta 15.280 €, quiere ganar el 20 %, límite 19.100 €', () => {
    for (const l of ['es', 'ca']) {
      const r = ED[l].negociar(q, 18500, false, 20);
      expect(r).toMatchObject({ coste: 15280, limite: 19100, contra: 19100, base: 18500, ganas: 3220, baja: true });
      expect(r.pct).toBeCloseTo(17.4, 1);
    }
  });
  it('un límite por encima del precio no se ofrece; cobrarlo siempre deja el margen', () => {
    expect(ED.es.negociar(q, 18500, false, 30).contra).toBe(20000);
    for (let c = 1; c < 50000; c += 7) for (const p of [0, 15, 20, 33, 90]) {
      const b = M.minBase(c / 100, p);
      expect(ED.ca.minBase(c / 100, p)).toBe(b);
      if (b * (1 - p / 100) < c / 100 - 1e-6) throw new Error(`${c} ${p}`);
    }
  });
  it('si falta un coste no hay límite; 0 es un coste', () => {
    const f = x => ({ iva: 21, partidas: [linea(100, { coste: 50 }), linea(50, x)] });
    expect(ED.es.negociar(f({}), 120, false, 20)).toMatchObject({ faltan: 1, coste: null, limite: null });
    expect(ED.es.negociar(f({ coste: 0 }), 120, false, 20)).toMatchObject({ faltan: 0, coste: 50, limite: 62.5 });
  });
  it('los albaranes ponen su coste, salvo que falte alguno', () => {
    const d = coste => ({ concepto: 'x', cantidad: 2, unidad: 'ud', coste, tarifa: null, pvp: 20 });
    const b = (...ds) => ({ iva: 21, partidas: [MAT.sanitizeBlock({ concepto: 'M', detalle: ds })] });
    expect(ED.es.negociar(b(d(10), d(5)), 0, false, 0).coste).toBe(30);
    expect(ED.es.negociar(b(d(10), d(null)), 0, false, 0).coste).toBe(null);
  });
  it('otra oferta se cuenta desde el precio sin descuento', () => {
    const con = { ...q, partidas: [...q.partidas, dto(-1500)] };
    expect(ED.es.negociar(con, 19000, false, 20)).toMatchObject({ bruto: 20000, base: 19000, coste: 15280 });
  });
});

describe('el servidor no se fía', () => {
  it('un solo descuento, al final, y nunca más que el trabajo', () => {
    const r = QT.sanitizePartidas([dto(-30), linea(100), dto(-50)]);
    expect(r.map(p => [p.tipo, p.precio])).toEqual([['mano_obra', 100], ['descuento', -30]]);
    expect(QT.totals({ iva: 21, partidas: QT.sanitizePartidas([linea(100), dto(-999)]) }).total).toBe(0);
    expect(QT.sanitizePartidas([dto(-30)])).toEqual([]);
    for (const x of ['abc', null, NaN, 0]) expect(QT.sanitizePartidas([linea(100), dto(x)])).toHaveLength(1);
    expect(QT.sanitizePartidas([linea(-100)])[0].precio).toBe(0);
    expect(QT.sanitizePartidas([...Array(45).fill(linea(1)), dto(-5)])).toHaveLength(41);
  });
  it('en las tres vistas de materiales, el cliente ve el descuento y cuadra', () => {
    const b = MAT.sanitizeBlock({ concepto: 'M', detalle: [{ concepto: 'a', cantidad: 2, coste: 7.77, pvp: 50 }] });
    for (const vista of ['agrupado', 'detallado', 'todo']) {
      const q = { iva: 21, titulo: 'T', partidas: QT.sanitizePartidas([{ ...b, vista }, linea(100), dto(-20)]) };
      const ls = QT.clientLines(q);
      expect(ls[ls.length - 1]).toMatchObject({ tipo: 'descuento', precio: -20 });
      expect(QT.r2(ls.reduce((a, p) => a + QT.lineTotal(p), 0))).toBe(180);
      expect(QT.totals(q).base).toBe(180);
    }
  });
});

describe('privacidad y mensaje', () => {
  const partidas = QT.sanitizePartidas([linea(1000, { coste: 777.77 }), dto(-100)]);
  const quote = { id: 'q', card_slug: 'ana', numero: 'P-2027-0001', estado: 'visto', tipo: 'presupuesto', iva: 21, partidas, public_token: 'a'.repeat(48), sent_at: new Date().toISOString(), idioma: 'es', cliente_nombre: 'Luis' };
  it('el coste se guarda, pero no sale en lo que ve el cliente', async () => {
    expect(partidas[0].coste).toBe(777.77);
    expect(JSON.stringify(QT.clientLines(quote))).not.toMatch(/coste|777/);
    process.env.QUOTE_REQUESTS_ACTIVE = '1';
    const tabla = t => { const o = { select: () => o, eq: () => o, in: () => o, is: () => o, update: () => o, maybeSingle: async () => ({ data: t === 'quotes' ? quote : { slug: 'ana', nombre: 'Ana', status: 'active', whatsapp: '34600000000' } }), then: r => r({ data: [] }) }; return o; };
    const res = await pagina({ from: tabla })({ httpMethod: 'GET', path: `/q/${quote.public_token}`, queryStringParameters: { t: quote.public_token, token: quote.public_token }, headers: {} });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Descuento acordado');
    expect(res.body).toMatch(/1\.?089,00/);
    expect(res.body).not.toMatch(/777|coste/);
  });
  it('cambiar un coste no invalida lo que el cliente está viendo; cambiar el precio, sí', () => {
    const v = QT.clientVersion(quote);
    expect(QT.clientVersion({ ...quote, partidas: [{ ...partidas[0], coste: 1 }, partidas[1]] })).toBe(v);
    expect(QT.clientVersion({ ...quote, partidas: [partidas[0]] })).not.toBe(v);
  });
  it('el WhatsApp dice que es el nuevo precio', () => {
    const card = { nombre: 'Ana', idioma: 'es' };
    expect(QT.waSendText({ card, quote, url: 'u' })).toMatch(/con el nuevo precio: 1\.?089,00/);
    expect(QT.waSendText({ card, quote: { ...quote, partidas: [partidas[0]] }, url: 'u' })).not.toContain('nuevo precio');
  });
});

describe('reenviar tras un «ahora no»', () => {
  const base = { id: 'q', card_slug: 'ana', public_token: 'b'.repeat(48), numero: 'P-1', partidas: [linea(100), dto(-10)], iva: 21, validez_dias: 30, estado: 'rechazado', idioma: 'es', sent_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: 'T0' };
  const setup = () => { process.env.QUOTE_REQUESTS_ACTIVE = '1'; const t = { cards: [{ slug: 'ana', edit_token: 't', status: 'active', nombre: 'Ana', idioma: 'es' }], quotes: [{ ...base }], quote_requests: [] }; return { t, db: memDb(t) }; };
  const send = db => quotes(db)(post({ slug: 'ana', token: 't', action: 'sent', id: 'q' }));
  it('vuelve a quedar pendiente de respuesta', async () => {
    const { t, db } = setup();
    expect((await send(db)).statusCode).toBe(200);
    expect(t.quotes[0].estado).toBe('enviado');
  });
  it('si el cliente acepta justo entonces, la aceptación no se pisa', async () => {
    const { t, db } = setup();
    let n = 0;
    const carrera = { ...db, from: (x) => { const o = db.from(x); if (x !== 'quotes' || n++) return o; const u = o.select; o.select = (...a) => { const r = u.apply(o, a); const m = r.maybeSingle; r.maybeSingle = async () => { const v = await m.call(r); const copia = { ...v, data: v.data && { ...v.data } }; t.quotes[0].estado = 'aceptado'; return copia; }; return r; }; return o; } };
    expect((await send(carrera)).statusCode).toBe(409);
    expect(t.quotes[0].estado).toBe('aceptado');
  });
});
