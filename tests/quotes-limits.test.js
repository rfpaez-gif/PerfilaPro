import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { makeHandler } from '../netlify/functions/quotes.js';
import { makeHandler as makeRespond } from '../netlify/functions/quote-respond.js';
import { makeHandler as makePage } from '../netlify/functions/quote-page.js';
import { memDb } from './helpers/mem-db.js';
import { post, get } from './helpers/fake-db.js';
const QT = require('../netlify/functions/lib/quotes.js');
const { cleanForPdf } = require('../netlify/functions/lib/pdf-text.js');
const { buildQuotePDF, buildInvoiceProposalPDF } = require('../netlify/functions/lib/quote-pdf.js');
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');
const path = require('path');

const FONTS = path.join(__dirname, '../netlify/functions/lib/fonts');
const TK = 'b'.repeat(48);
const LINE = { concepto: 'Grifo', tipo: 'material', cantidad: 1, unidad: 'ud', precio: 100, estimado: false };
const card = (o) => ({ slug: 'ana', edit_token: 't', status: 'active', nombre: 'Ana Gil', idioma: 'es', whatsapp: '34600111222', kit_until: null, kit_free_used: 0, ...o });
const quote = (o) => ({ id: 'q', card_slug: 'ana', public_token: TK, numero: 'P-2026-0001', cliente_nombre: 'Eva', partidas: [LINE], iva: 21, validez_dias: 30, estado: 'enviado', idioma: 'es', sent_at: '2026-12-01T10:00:00Z', created_at: '2026-11-01T10:00:00Z', updated_at: 'T0', ...o });
const call = (h, b) => h(post({ slug: 'ana', token: 't', ...b })).then(r => ({ status: r.statusCode, ...JSON.parse(r.body) }));
const setup = (c, qs = []) => { const t = { cards: [card(c)], quotes: qs, quote_requests: [] }; const db = memDb(t); return { t, db, h: makeHandler(db) }; };

beforeEach(() => { _resetRateLimit(); process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; vi.useRealTimers(); });
const at = (iso) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)); };

describe('caducidad', () => {
  it('vale hasta el final del último día, hora de España', () => {
    const q = quote();
    expect(QT.validUntil(q)).toBe('2026-12-31');
    expect(QT.isExpired(q, new Date('2026-12-31T22:59:00Z'))).toBe(false);
    expect(QT.isExpired(q, new Date('2026-12-31T23:01:00Z'))).toBe(true);
    // Enviado de madrugada: cuenta el día de España, no el de UTC.
    expect(QT.validUntil(quote({ sent_at: '2026-12-01T23:30:00Z' }))).toBe('2027-01-01');
    // Cruza el cambio de hora sin perder un día.
    expect(QT.validUntil(quote({ sent_at: '2027-03-10T10:00:00Z' }))).toBe('2027-04-09');
  });
  it('no caducan borradores, aceptados ni facturas proforma', () => {
    const late = new Date('2028-01-01');
    for (const o of [{ estado: 'borrador' }, { estado: 'aceptado' }, { tipo: 'nota' }]) expect(QT.isExpired(quote(o), late)).toBe(false);
  });
  it('el cliente no puede aceptarlo y la página se lo explica; al reenviarlo, sí', async () => {
    at('2027-01-05T10:00:00Z');
    const { t, db, h } = setup({}, [quote()]);
    const respond = () => makeRespond(db, null)(post({ t: TK, action: 'aceptar', v: QT.clientVersion(t.quotes[0]) }));
    const page = async () => (await makePage(db)({ ...get({}), path: `/q/${TK}` })).body;
    const r = await respond();
    expect(r.statusCode).toBe(409);
    expect(JSON.parse(r.body).expired).toBe(true);
    expect(t.quotes[0].estado).toBe('enviado');
    let html = await page();
    expect(html).toContain('caducó el 31 de diciembre de 2026');
    expect(html).not.toContain('data-a="ask"');
    expect((await call(h, { action: 'list' })).quotes[0].caducado).toBe(true);

    const s = await call(h, { action: 'sent', id: 'q' });
    expect(s.quote).toMatchObject({ caducado: false, valido_hasta: '2027-02-04' });
    html = await page();
    expect(html).toContain('data-a="ask"');
    expect((await respond()).statusCode).toBe(200);
    expect(t.quotes[0].estado).toBe('aceptado');
  });
  it('reenviar uno en vigor no alarga el plazo', async () => {
    at('2026-12-20T10:00:00Z');
    const { h } = setup({}, [quote()]);
    expect((await call(h, { action: 'sent', id: 'q' })).quote.valido_hasta).toBe('2026-12-31');
  });
});

describe('borrar', () => {
  it('solo un borrador; lo enviado o aceptado se anula', async () => {
    const { t, h } = setup({}, [quote({ estado: 'aceptado' }), quote({ id: 'q2', numero: 'P-2026-0002', estado: 'borrador' }), quote({ id: 'q3', numero: 'P-2026-0003' })]);
    expect((await call(h, { action: 'delete', id: 'q3' })).status).toBe(409);
    expect((await call(h, { action: 'delete', id: 'q' })).status).toBe(409);
    expect((await call(h, { action: 'delete', id: 'q2' })).status).toBe(200);
    expect(t.quotes.map(q => q.id)).toEqual(['q', 'q3']);
  });
  it('si el cliente acepta justo mientras se borra, no se borra', async () => {
    const { t, db } = setup({}, [quote()]);
    const from = db.from; let reads = 0;
    db.from = (n) => { if (n === 'quotes' && ++reads === 2) t.quotes[0].estado = 'aceptado'; return from(n); };
    expect((await call(makeHandler(db), { action: 'delete', id: 'q' })).status).toBe(409);
    expect(t.quotes).toHaveLength(1);
  });
});

describe('altas a la vez', () => {
  it('con 4 gastados, cinco toques a la vez crean uno solo', async () => {
    const { t, h } = setup({ kit_free_used: 4 });
    const r = await Promise.all(Array.from({ length: 5 }, () => call(h, { action: 'create' })));
    expect(r.map(x => x.status).sort()).toEqual([200, 402, 402, 402, 402]);
    expect(t.quotes).toHaveLength(1);
    expect(t.cards[0].kit_free_used).toBe(5);
  });
  it('cinco a la vez desde cero: los cinco, con números distintos', async () => {
    const { t, h } = setup({});
    const r = await Promise.all(Array.from({ length: 5 }, () => call(h, { action: 'create' })));
    expect(r.every(x => x.status === 200)).toBe(true);
    expect(t.quotes.map(q => q.numero.slice(-4)).sort()).toEqual(['0001', '0002', '0003', '0004', '0005']);
    expect(t.cards[0].kit_free_used).toBe(5);
  });
  it('si no se llega a guardar, no gasta ningún gratis', async () => {
    const { t, h } = setup({ kit_free_used: 2 });
    t.failInsert = true;
    expect((await call(h, { action: 'create' })).status).toBe(500);
    expect(t.cards[0].kit_free_used).toBe(2);
  });
});

describe('texto en los PDF', () => {
  const clean = (s) => cleanForPdf({ s }, FONTS);
  it('quita emojis y respeta lo demás', () => {
    expect(clean('🔧 Cambiar grifo 👨‍👩‍👧 ya 🇪🇸 1️⃣')).toEqual({ clean: { s: 'Cambiar grifo ya 1' }, needsInter: false });
    const ok = 'Peña · 20 m² × 3,50 € «Çà» – l’Hospitalet ©\nSegunda línea';
    expect(clean(ok)).toEqual({ clean: { s: ok }, needsInter: false });
    expect(clean('Pen\u0303a').clean.s).toBe('Peña');
  });
  it('usa Inter para letras que Helvetica no tiene y quita las que no tiene ninguna', () => {
    expect(clean('Ionuț Łukasz')).toEqual({ clean: { s: 'Ionuț Łukasz' }, needsInter: true });
    expect(clean('Ana 漢字')).toEqual({ clean: { s: 'Ana' }, needsInter: false });
  });
  it('los dos PDF salen con emojis y con nombres de fuera', async () => {
    const raw = (b) => b.toString('latin1');
    const q = quote({ titulo: '🔧 Baño', cliente_nombre: 'Ionuț' });
    expect(raw(await buildQuotePDF({ quote: q, card: card() }))).toMatch(/Inter/);
    expect(raw(await buildQuotePDF({ quote: quote({ titulo: '🔧 Baño' }), card: card() }))).not.toMatch(/Inter/);
    expect(raw(await buildInvoiceProposalPDF({ quote: q, card: card(), fiscal: { nombre: 'Ana 🎨' }, factura: {} }))).toMatch(/^%PDF/);
  });
});
