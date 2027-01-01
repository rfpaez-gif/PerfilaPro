import { describe, it, expect } from 'vitest';
const QT = require('../netlify/functions/lib/quotes.js');
const AI = require('../netlify/functions/lib/quote-ai.js');
import { fakeDb } from './helpers/fake-db.js';

describe('sanitizePartidas', () => {
  it('limpia, acota y descarta líneas sin concepto', () => {
    const out = QT.sanitizePartidas([
      { concepto: ' <b>Grifo</b>  monomando ', tipo: 'material', cantidad: '1,5', unidad: 'ud', precio: '62,456', estimado: true },
      { concepto: '', precio: 10 },
      { concepto: 'Raro', tipo: 'hack', unidad: 'kg', cantidad: -3, precio: 'abc' },
      null,
    ]);
    expect(out).toEqual([
      { concepto: 'Grifo monomando', tipo: 'material', cantidad: 1.5, unidad: 'ud', precio: 62.46, estimado: true },
      { concepto: 'Raro', tipo: 'otro', cantidad: 0, unidad: 'ud', precio: 0, estimado: false },
    ]);
  });
  it('máximo 40 líneas', () => {
    expect(QT.sanitizePartidas(Array.from({ length: 60 }, () => ({ concepto: 'x', precio: 1 })))).toHaveLength(40);
  });
});

describe('totals', () => {
  it('base, IVA y total redondeados', () => {
    const t = QT.totals({ iva: 21, partidas: [{ cantidad: 1, precio: 62 }, { cantidad: 2, precio: 6.5 }, { cantidad: 1.5, precio: 38 }, { cantidad: 1, precio: 15 }] });
    expect(t).toEqual({ base: 147, iva_pct: 21, iva: 30.87, total: 177.87 });
  });
  it('IVA desconocido cae al 21 % y 0 % vale', () => {
    expect(QT.totals({ iva: 7, partidas: [{ cantidad: 1, precio: 100 }] }).total).toBe(121);
    expect(QT.totals({ iva: 0, partidas: [{ cantidad: 1, precio: 100 }] }).total).toBe(100);
  });
});

describe('sanitizePatch', () => {
  it('solo campos permitidos, limpios', () => {
    const p = QT.sanitizePatch({ titulo: '<i>Grifo</i>', iva: 10, cliente_telefono: '+34 655 96 37 31', notas: 'a\n\n\n\nb', estado: 'aceptado', public_token: 'x', validez_dias: 999 });
    expect(p).toEqual({ titulo: 'Grifo', iva: 10, cliente_telefono: '+34655963731', notas: 'a\n\nb', validez_dias: 365 });
  });
  it('un IVA no permitido se ignora', () => {
    expect(QT.sanitizePatch({ iva: 16 })).toEqual({});
  });
});

describe('nextNumero', () => {
  it('sigue la serie del año del autónomo', async () => {
    const { db } = fakeDb({ 'quotes.select': { data: [{ numero: 'P-2026-0002' }, { numero: 'P-2026-0007' }], error: null } });
    expect(await QT.nextNumero(db, 'ana', new Date('2026-05-01'))).toBe('P-2026-0008');
  });
  it('primero del año', async () => {
    const { db } = fakeDb();
    expect(await QT.nextNumero(db, 'ana', new Date('2027-01-02'))).toBe('P-2027-0001');
  });
});

describe('textos', () => {
  it('mensaje de WhatsApp con total y enlace', () => {
    const t = QT.waSendText({ card: { nombre: 'Pepe Ruiz', idioma: 'es' }, quote: { cliente_nombre: 'Rafa Páez', iva: 21, partidas: [{ cantidad: 1, precio: 100 }] }, url: 'https://perfilapro.es/q/abc' });
    expect(t).toMatch(/^Hola Rafa, soy Pepe\. Te paso el presupuesto: 121,00\s€ con IVA\. .*https:\/\/perfilapro\.es\/q\/abc$/);
  });
  it('email de respuesta escapa lo que escribe el cliente', () => {
    const { subject, html } = QT.buildResponseEmail({
      card: { idioma: 'es' }, quote: { numero: 'P-2026-0001', cliente_nombre: 'Eva <b>', cliente_telefono: '34644888999', iva: 21, partidas: [] },
      accepted: false, nota: '<script>x</script>caro', editUrl: 'https://perfilapro.es/es/presupuestos?id=1',
    });
    expect(subject).toBe('Eva <b> ha dicho «ahora no» al presupuesto');
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('https://wa.me/34644888999');
  });
});

describe('quote-ai · draftFromRequest', () => {
  const okClient = (json, extra = {}) => ({ messages: { create: async (params) => { okClient.last = params; return Object.assign({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }] }, extra); } } });

  it('sin clave ni cliente → off', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    expect(await AI.draftFromRequest({ texto: 'x' })).toMatchObject({ ok: false, reason: 'off' });
  });
  it('sin texto ni fotos → empty', async () => {
    expect(await AI.draftFromRequest({ client: okClient({}), texto: '', images: [] })).toMatchObject({ ok: false, reason: 'empty' });
  });
  it('pide salida estructurada a Haiku con las fotos antes del texto y marca todo como estimado', async () => {
    const c = okClient({ titulo: 'Cambiar grifo', partidas: [{ concepto: 'Grifo monomando', tipo: 'material', cantidad: 1, unidad: 'ud', precio: 62 }], dudas: ['¿Qué grifo tiene ahora?', '', '<b>x</b>'] });
    const img = { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } };
    const r = await AI.draftFromRequest({ client: c, images: [img], texto: 'gotea', oficio: 'Fontanero', zona: 'Orihuela', idioma: 'es' });
    expect(r.ok).toBe(true);
    expect(r.partidas[0]).toMatchObject({ concepto: 'Grifo monomando', precio: 62, estimado: true });
    expect(r.dudas).toEqual(['¿Qué grifo tiene ahora?', 'x']);
    const p = okClient.last;
    expect(p.model).toBe('claude-haiku-5-5');
    expect(p.output_config.format.type).toBe('json_schema');
    expect(p.output_config.effort).toBe('low');
    expect(p.messages[0].content[0]).toBe(img);
    expect(p.messages[0].content[1].text).toContain('gotea');
    expect(p.system).toContain('Fontanero');
  });
  it('negativa del modelo → refusal; JSON roto → error; timeout → timeout', async () => {
    expect((await AI.draftFromRequest({ client: okClient({}, { stop_reason: 'refusal' }), texto: 'x' })).reason).toBe('refusal');
    const bad = { messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{no' }] }) } };
    expect((await AI.draftFromRequest({ client: bad, texto: 'x' })).reason).toBe('error');
    class APIConnectionTimeoutError extends Error {}
    const slow = { messages: { create: async () => { const e = new APIConnectionTimeoutError('t'); e.name = 'APIConnectionTimeoutError'; throw e; } } };
    expect((await AI.draftFromRequest({ client: slow, texto: 'x' })).reason).toBe('timeout');
  });
  it('loadImages descarga del bucket y descarta extensiones raras', async () => {
    const { db } = fakeDb();
    const imgs = await AI.loadImages(db, 'QuoteRequests', ['a/1.jpg', 'a/2.gif', 'a/3.png', 'a/4.webp', 'a/5.jpg']);
    expect(imgs.map(i => i.source.media_type)).toEqual(['image/jpeg', 'image/png', 'image/webp']);
  });
});
