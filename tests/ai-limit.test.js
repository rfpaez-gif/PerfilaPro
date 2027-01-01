// Límites, gasto e interruptor de la IA. Las reglas que viven en la base
// (ai_reserve, migración 061) se simulan aquí; se probaron en Postgres.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeDb, post } from './helpers/fake-db.js';
import { memDb } from './helpers/mem-db.js';
const LIM = require('../netlify/functions/lib/ai-limit.js');
const MAT = require('../netlify/functions/lib/materials.js');
const AI = require('../netlify/functions/lib/quote-ai.js');
const { makeHandler } = require('../netlify/functions/quotes.js');
const { makeHandler: makeControl } = require('../netlify/functions/ai-control.js');
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

const USO = { modelo: 'claude-haiku-5-5', entrada: 2000, salida: 300 };
const foto = { base64: Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4, 5, 6, 7, 8]).toString('base64') };
const CARD = { slug: 'ana', nombre: 'Ana', idioma: 'es', kit_free_used: 0, kit_until: null };
const correo = () => ({ emails: { send: vi.fn(async () => ({})) } });
const run = (db, fn, o) => LIM.conPermiso({ db, slug: 'ana', tipo: 'borrador', modelo: USO.modelo, lang: 'es', ...o }, fn);

beforeEach(() => { _resetRateLimit(); process.env.ADMIN_PASSWORD = 'admin123'; process.env.QUOTE_REQUESTS_ACTIVE = '1'; });
afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; delete process.env.ANTHROPIC_API_KEY; vi.restoreAllMocks(); });

describe('coste de cada llamada', () => {
  it('reserva el máximo y apunta lo que ha costado', async () => {
    const { db, log } = fakeDb();
    expect(await run(db, async () => ({ ok: true, uso: USO }))).toEqual({ ok: true });
    const a = db.rpc.mock.calls[0][1];
    expect(a).toMatchObject({ p_slug: 'ana', p_tipo: 'borrador', p_lim: { pago_dia: 15, pago_mes: 100, gratis_total: 15, eur_dia: 1, eur_mes: 20, eur_gratis_mes: 5 } });
    expect(log[0].patch).toEqual({ estado: 'hecha', eur: 0.00035, tokens_in: 2000, tokens_out: 300, modelo: USO.modelo });
    expect(a.p_eur).toBeGreaterThan(log[0].patch.eur);
  });
  it('si la IA rechaza la llamada no cuesta; si se corta a medias, queda el máximo', async () => {
    const a = fakeDb(); await run(a.db, async () => ({ ok: false, sin_coste: true }));
    expect(a.log[0].patch).toEqual({ estado: 'sin_coste', eur: 0 });
    const b = fakeDb(); await run(b.db, async () => ({ ok: false, reason: 'timeout' }));
    expect(b.log).toEqual([]);
  });
  it.each([['dictado', c => AI.draftFromRequest({ client: c, origen: 'dictado', texto: 'x' })], ['foto', c => MAT.readDelivery({ client: c, image: {} })]])('%s: devuelve los tokens, también si la respuesta no vale', async (_, call) => {
    const con = create => ({ messages: { create } });
    const usage = { input_tokens: 2000, output_tokens: 300 };
    expect((await call(con(async () => ({ stop_reason: 'end_turn', usage, content: [{ type: 'text', text: 'no es json' }] })))).uso).toEqual(USO);
    expect((await call(con(async () => ({ stop_reason: 'refusal', usage, content: [] })))).uso).toEqual(USO);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await call(con(async () => { throw Object.assign(new Error('x'), { status: 529 }); }))).toMatchObject({ ok: false, sin_coste: true });
    expect((await call(con(async () => { throw new Error('corte de red'); }))).sin_coste).toBeFalsy();
  });
  it('un modelo sin precio conocido se cuenta como el más caro', () => {
    expect(LIM.coste('otro', 1e6, 1e6)).toBe(60);
  });
});

describe('cuando no hay permiso', () => {
  it.each([['dia', '15 usos'], ['mes', '100 usos'], ['gratis', '15 usos gratis'], ['tope', 'no está disponible'], ['apagada', 'no está disponible']])('%s: no llama a la IA y lo explica', async (motivo, dice) => {
    const { db } = fakeDb({ 'rpc.ai_reserve': () => ({ data: { ok: false, motivo, avisos: [] }, error: null }) });
    const fn = vi.fn();
    const r = await run(db, fn);
    expect(r).toMatchObject({ ok: false, reason: 'limit', motivo });
    expect(r.texto).toContain(dice);
    expect(r.texto).toMatch(/a mano/);
    expect(fn).not.toHaveBeenCalled();
  });
  it('si la base falla, tampoco llama', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fn = vi.fn();
    expect((await run(fakeDb({ 'rpc.ai_reserve': () => ({ data: null, error: { message: 'boom' } }) }).db, fn)).ok).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });
  it('dictados y fotos gastan de la misma cuenta, y el presupuesto se crea igual', async () => {
    const t = { cards: [{ ...CARD, edit_token: 'tk', status: 'active', deleted_at: null }], quotes: [], quote_requests: [], settings: [] };
    const draft = vi.fn(async () => ({ ok: true, titulo: 'T', partidas: [], dudas: [], uso: USO }));
    const readDelivery = vi.fn(async () => ({ ok: true, items: [], uso: USO }));
    const h = makeHandler(memDb(t), { draft, readDelivery });
    const call = async b => { _resetRateLimit(); return JSON.parse((await h(post({ slug: 'ana', token: 'tk', ...b }))).body); };
    t.ai_calls = Array.from({ length: 13 }, (_, i) => ({ id: `v${i}`, card_slug: 'ana', estado: 'hecha' }));
    expect((await call({ action: 'create', ai: true, trabajo: 'x' })).ai_result).toBe('ok');
    expect(await call({ action: 'materials', foto })).toEqual({ ok: true, items: [] });
    const r = await call({ action: 'create', ai: true, trabajo: 'x' });
    expect([r.ai_result, !!r.quote.id]).toEqual(['limit', true]);
    expect(r.ai_texto).toContain('15 usos gratis');
    expect((await call({ action: 'materials', foto })).error).toContain('15 usos gratis');
    expect([draft.mock.calls.length, readDelivery.mock.calls.length]).toEqual([1, 1]);
  });
});

describe('avisos a Rafa', () => {
  const con = (nivel, log) => fakeDb({ 'rpc.ai_reserve': () => ({ data: { ok: nivel < 100, id: 'x', motivo: 'tope', avisos: [{ clave: `2027-01-mes-${nivel}`, que: 'mes', nivel, gasto: 14.2, tope: 20 }] }, error: null }) });
  it('al 70 % avisa y sigue; al 100 % avisa de que se ha parado', async () => {
    const e = correo();
    expect((await run(con(70).db, async () => ({ ok: true }), { emailClient: e })).ok).toBe(true);
    expect((await run(con(100).db, async () => ({ ok: true }), { emailClient: e })).ok).toBe(false);
    const [a, b] = e.emails.send.mock.calls.map(c => c[0]);
    expect(a.subject).toContain('70 %'); expect(a.html).toContain('14,20 € de 20,00 €');
    expect(b.subject).toContain('IA parada');
  });
  it('si el correo falla, se volverá a intentar', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { db, log } = con(70);
    await run(db, async () => ({ ok: true }), { emailClient: { emails: { send: async () => ({ error: { message: 'cupo' } }) } } });
    expect(log.find(q => q.table === 'ai_avisos')).toMatchObject({ op: 'delete', filters: [['eq', 'clave', '2027-01-mes-70']] });
  });
});

describe('interruptor', () => {
  it.each([['1', false], ['0', true], [null, true]])('apagada=%s → el editor recibe ai=%s', async (v, ai) => {
    process.env.ANTHROPIC_API_KEY = 'x';
    const { db } = fakeDb({ 'cards.select.single': { data: CARD, error: null }, 'settings.select.single': { data: v && { value: v }, error: null } });
    expect(JSON.parse((await makeHandler(db)(post({ slug: 'ana', token: 'tk', action: 'list' }))).body).ai).toBe(ai);
  });
  const db = () => { const settings = { upsert: vi.fn(async () => ({ error: null })) }, audit = { insert: vi.fn(async () => ({ error: null })) }; return { settings, audit, from: t => (t === 'settings' ? settings : audit), rpc: async () => ({ data: { apagada: true, dia: 0 }, error: null }) }; };
  const ev = (method, body, pass = 'admin123') => ({ httpMethod: method, body: JSON.stringify(body), headers: { 'x-admin-password': pass, 'x-forwarded-for': `7.7.7.${Math.random()}` } });
  it('solo el founder; apaga, deja rastro y devuelve el gasto', async () => {
    const d = db(), h = makeControl(d);
    expect((await h(ev('POST', { encendida: false }, 'mala'))).statusCode).toBe(401);
    expect((await h(ev('POST', { encendida: 'no' }))).statusCode).toBe(400);
    expect(d.settings.upsert).not.toHaveBeenCalled();
    const r = await h(ev('POST', { encendida: false }));
    expect(d.settings.upsert).toHaveBeenCalledWith([{ key: 'ia_apagada', value: '1' }], { onConflict: 'key' });
    expect(d.audit.insert.mock.calls[0][0]).toMatchObject({ action: 'ia_apagar' });
    expect(JSON.parse(r.body)).toMatchObject({ apagada: true, limites: { eur_dia: 1, eur_mes: 20 } });
  });
});
