// Dictado del autónomo: lo que dice va tal cual; lo que no dice, nunca sale
// como dicho. La IA se sustituye por respuestas escritas a mano: esto prueba
// el filtro. Las 30 frases contra la IA real, en scripts/probar-dictado.js.
import { describe, it, expect, vi } from 'vitest';
const D = require('../netlify/functions/lib/dictado.js');
const AI = require('../netlify/functions/lib/quote-ai.js');
const QT = require('../netlify/functions/lib/quotes.js');
const { FRASES } = require('../scripts/frases-dictado.js');

const P = (concepto, cantidad, precio, precio_dicho = true, o = {}) => ({ concepto, tipo: 'otro', unidad: 'ud', cantidad, precio, precio_dicho, ...o });
const R = (partidas, o = {}) => ({ titulo: 'T', cliente: { nombre: null, telefono: null, direccion: null }, iva_incluido: false, dudas: [], partidas, ...o });
const con = (json) => ({ messages: { create: vi.fn(async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }] })) } });
const dicta = (texto, json, o) => AI.draftFromRequest({ client: con(json), origen: 'dictado', texto, idioma: 'es', ...o });
const DUDA = { dudas: ['¿Qué hay que hacer?'] };

describe('números dictados', () => {
  it.each([
    ['tres enchufes a 25 euros', [3, 25]], ['Dos horas y media a 30 la hora', [2.5, 30]], ['Una hora y cuarto a 32 euros', [1.25, 32]],
    ['Mil doscientos euros', [1200]], ['mil doscientos con cincuenta', [1200.5]], ['1.250,50 €', [1250.5]], ['dos mil trescientos cuarenta y uno', [2341]],
    ['treinta y cinco euros con noventa', [35.9]], ['siete coma cinco', [7.5]], ['dos-cents cinquanta euros', [250]], ['quaranta-cinc', [45]], ['veintidós', [22]],
  ])('%s', (t, n) => expect(D.numbersIn(t).map(x => x.value)).toEqual(n));
});

// Respuesta correcta de la IA a cada frase → el criterio de la frase se cumple.
const BIEN = [
  R([P('Enchufe', 3, 25)]), R([P('Material', 1, 450), P('Mano de obra', 1, 200)]), R([P('Mano de obra', 2.5, 30)]), R([P('Mano de obra', 1.25, 32)]),
  R([P('Termo de 80 litros', 1, 220, false)]), R([P('Grifo de la cocina', 1, null, false)]), R([P('Calentador', 1, 600)], { iva_incluido: true }), R([P('Calentador', 1, 600)]),
  R([P('Pintar', 85, 7.5)]), R([P('Pintar salón', 1, 300, false)]), R([P('Alicatar', 14, 28)]), R([P('Reforma del baño', 1, 1200)]), R([P('Reforma del baño', 1, 1200.5)]),
  R([P('Desatascar', 1, 90)], DUDA), R([P('Pintar la puerta', 1, 200), P('Descuento', 1, -50)]), R([P('Arreglar la persiana', 1, 60), P('Visita', 1, 0)]),
  R([P('Enchufe', 1, 25, false)], { cliente: { nombre: 'Mari Carmen Peña', telefono: null, direccion: 'calle Mayor 14, tercero B' } }),
  R([P('Enchufe', 1, 25, false)], { cliente: { nombre: null, telefono: '600 000 014', direccion: null } }),
  R([P('Encimera de granito 2,40 × 0,62', 1.49, 180)]), R([P('Mantenimiento de piscina', 3, 60)]), R([P('Podar palmeras', 4, 45), P('Retirar los restos', 1, 40, false)]),
  R([P('Canviar aixeta', 2, 40)]), R([P('Diferencial', 1, 60, false), P('Magneto', 1, 20, false), P('Downlight', 2, 15, false)]), R([], DUDA), R([], DUDA),
  R([P('Plato de ducha', 1, 900)]), R([P('Cerradura', 1, 90)]), R([P('Pintar la valla', 1, 300)]),
  R(FRASES[28].texto.split(', ').map((c, i) => P(c.replace(/ \d+ euros$/, ''), 1, 10 + i))),
];

describe('las frases del protocolo', () => {
  it.each(FRASES.map((f, i) => [f.n, f, BIEN[i]]))('%i', async (_, f, json) => {
    const r = await dicta(f.texto, json, { idioma: f.idioma });
    expect(f.check(r.ok ? r : { partidas: [], dudas: [], cliente: {} })).toEqual([]);
  });
});

describe('si la IA se equivoca', () => {
  it.each([
    ['Poner un termo de 80 litros', P('Termo', 1, 80)], ['Cambiar el grifo', P('Grifo', 1, 65)], ['Calle Mayor 14, cambiar el grifo', P('Grifo', 1, 14)],
    ['Cambiar el grifo. Su teléfono es 600 000 014', P('Grifo', 1, 600)], ['Cambiar el grifo, tel. 612 34 56 78', P('Grifo', 1, 612)],
    ['Cambiar el grifo', P('Grifo', 1, 0)], ['Cambiar el grifo', P('Grifo', 1, null)],
  ])('%s: un precio no dicho sale sin confirmar', async (t, p) => {
    expect((await dicta(t, R([p]))).partidas[0].estimado).toBe(true);
  });
  it('«plaza Nueva, 60 euros»: 60 sale como dicho', async () => {
    expect((await dicta('Reparar persiana en plaza Nueva, 60 euros', R([P('Reparar persiana', 1, 60)]))).partidas[0]).toMatchObject({ precio: 60, estimado: false });
  });
  it.each([[1, 3], [3, 3], [3, 1]])('«Cambiar tres enchufes»: 3 no es un precio (cantidad %i, precio %i)', async (n, p) => {
    expect((await dicta('Cambiar tres enchufes', R([P('Enchufe', n, p)]))).partidas[0].estimado).toBe(true);
  });
  it.each([
    // texto, precio, cantidad, ¿dicho?
    ['Persiana en calle Mayor 14, 60 euros', 60, 1, true], ['Persiana en calle Mayor 14, 60 euros', 14, 1, false], ['Plaza Nueva, 60,50 €', 60.5, 1, true], ['Plaza Nueva 60', 60, 1, false],
    ['tres enchufes a 3 euros', 3, 3, true], ['tres enchufes por 75', 25, 3, true], ['canviar tres endolls', 3, 1, false], ['cambiar 15 enchufes', 15, 15, false],
    ['mano de obra 90 materiales 30', 90, 1, true], ['tornillos 5 tacos 3', 5, 1, true], ['120 las dos puertas', 120, 1, true], ['pintar 2 puertas y 1 ventana a 80', 1, 1, false],
  ])('cantidad o precio: %s → %d', (t, p, n, si) => expect(D.precioDicho(t, p, n)).toBe(si));
  it('un precio dicho que la IA no reconoce como dicho sigue sin confirmar', async () => {
    expect((await dicta('Grifo 40 euros', R([P('Grifo', 1, 40, false)]))).partidas[0].estimado).toBe(true);
  });
  it('no cuela datos del cliente inventados', async () => {
    const r = await dicta('Para Ana, cambiar el grifo', R([P('Grifo', 1, null, false)], { cliente: { nombre: 'Ana García', telefono: '600111222', direccion: 'Calle Sol 1' } }));
    expect(r.cliente).toEqual({ cliente_nombre: null, cliente_telefono: null, cliente_direccion: null });
  });
  it('avisa si el IVA incluido no se puede repartir exacto', async () => {
    const r = await dicta('Siete enchufes a 10 euros, IVA incluido', R([P('Enchufe', 7, 10)], { iva_incluido: true }));
    expect(QT.totals({ partidas: r.partidas, iva: 21 }).total).not.toBe(70);
    expect(r.dudas[0]).toContain('70,00 €');
  });
});

it('lo que pide el cliente sigue siendo siempre estimado, y cada caso lleva sus instrucciones', async () => {
  const c = con({ titulo: 'T', partidas: [P('Grifo', 1, 25)], dudas: [] });
  const r = await AI.draftFromRequest({ client: c, origen: 'cliente', texto: 'Un grifo por 25 euros', idioma: 'es' });
  expect(r.partidas[0].estimado).toBe(true);
  expect(r).not.toHaveProperty('iva');
  expect(JSON.stringify(c.messages.create.mock.calls[0][0].messages)).toContain('Lo que pide el cliente');
  const d = con(R([P('Grifo', 1, 25)]));
  await AI.draftFromRequest({ client: d, origen: 'dictado', texto: 'Un grifo por 25 euros', idioma: 'es' });
  const arg = d.messages.create.mock.calls[0][0];
  expect(JSON.stringify(arg.messages)).toContain('Lo que dicta el profesional');
  expect(JSON.stringify(arg.messages)).not.toContain('cliente');
  expect(arg.system).toContain('SUS PRECIOS Y CANTIDADES MANDAN');
});
