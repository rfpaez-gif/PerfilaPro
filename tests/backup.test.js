import { describe, it, expect, vi, afterEach } from 'vitest';
const B = require('../netlify/functions/lib/backup.js');
const { makeHandler } = require('../netlify/functions/backup-db.js');
const { makeHandler: makeDownload } = require('../netlify/functions/backup-download.js');
const { previewProblems, isTestEnv, PROD_REF } = require('../netlify/functions/lib/entorno.js');

const PASS = 'una frase larga para las copias';
const PROD = { SUPABASE_URL: `https://${PROD_REF}.supabase.co`, BACKUP_PASSPHRASE: PASS };
const dump = (o) => ({ version: 1, creada: '2027-01-01T02:20:00Z', estructura: { pre: 'CREATE TABLE public.cards (slug text);', post: '' }, cuentas: { cards: 2 }, secuencias: { s: [3, true] }, tablas: { cards: [{ slug: "l'ana" }, { slug: 'luis\\' }] }, ...o });
function memStore(init = {}) {
  const m = new Map(Object.entries(init));
  return { m, set: async (k, v) => { m.set(k, v); }, get: async k => m.get(k) || null, delete: async (k) => { m.delete(k); }, list: async () => ({ blobs: [...m.keys()].map(key => ({ key })) }) };
}
const dbWith = r => ({ rpc: async () => r });
afterEach(() => { vi.restoreAllMocks(); delete process.env.FOUNDER_REPORT_EMAIL; });

describe('copia cifrada', () => {
  it('se abre con la frase y solo con ella; un byte cambiado se nota', () => {
    const c = B.seal(dump(), PASS);
    expect(c.includes(Buffer.from('ana'))).toBe(false);
    expect(B.open(c, PASS)).toEqual(dump());
    expect(() => B.open(c, `${PASS}x`)).toThrow('frase');
    c[c.length - 1] ^= 1;
    expect(() => B.open(c, PASS)).toThrow('dañado');
    expect(() => B.seal(dump(), 'corta')).toThrow('20 caracteres');
  });
  it('si faltan filas, no vale', () => {
    expect(() => B.check(dump({ cuentas: { cards: 3 } }))).toThrow('cards');
  });
});

describe('backup-db', () => {
  const run = async (o = {}) => {
    const store = o.store || memStore(), send = vi.fn(async () => ({}));
    process.env.FOUNDER_REPORT_EMAIL = 'delivered@resend.dev';
    vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {});
    const r = await makeHandler({ db: dbWith(o.r || { data: dump(), error: null }), getStore: () => store, emailClient: { emails: { send } }, env: o.env || PROD })();
    return { r, store, send };
  };
  it('guarda la de hoy y borra las de más de 30 días, solo las suyas', async () => {
    const hoy = B.keyName(new Date()), hace = n => B.keyName(Date.now() - n * 864e5);
    const { r, store, send } = await run({ store: memStore({ [hace(31)]: 'x', [hace(29)]: 'x', otra: 'x' }) });
    expect(r.statusCode).toBe(200);
    expect([...store.m.keys()].sort()).toEqual([hace(29), hoy, 'otra'].sort());
    expect(send).not.toHaveBeenCalled();
  });
  it.each([
    ['la base falla', { r: { data: null, error: { message: 'timeout' } } }],
    ['llega incompleta', { r: { data: dump({ cuentas: { cards: 9 } }), error: null } }],
    ['falta la frase', { env: { ...PROD, BACKUP_PASSPHRASE: '' } }],
  ])('%s: avisa y no borra las antiguas', async (_, o) => {
    const vieja = B.keyName(Date.now() - 90 * 864e5);
    const { r, store, send } = await run({ ...o, store: memStore({ [vieja]: 'x' }) });
    expect(r.statusCode).toBe(500);
    expect([...store.m.keys()]).toEqual([vieja]);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('en pruebas no hace nada', async () => {
    const { store } = await run({ env: { SUPABASE_URL: 'https://otra.supabase.co' } });
    expect(store.m.size).toBe(0);
  });
});

it('descargar exige contraseña de administración', async () => {
  const h = makeDownload({ getStore: () => memStore() });
  expect((await h({ httpMethod: 'GET', headers: {}, queryStringParameters: {} })).statusCode).toBe(401);
});

describe('seguros contra producción', () => {
  const jwt = ref => `x.${Buffer.from(JSON.stringify({ ref })).toString('base64url')}.y`;
  const ok = { SUPABASE_URL: 'https://pruebas.supabase.co', SUPABASE_SERVICE_KEY: jwt('pruebas'), STRIPE_SECRET_KEY: 'sk_test_x' };
  it('un enlace de prueba no se publica con la base, la clave o el Stripe reales', () => {
    expect(previewProblems(ok)).toEqual([]);
    expect(previewProblems({})).toHaveLength(2);
    for (const o of [{ SUPABASE_URL: PROD.SUPABASE_URL }, { SUPABASE_SERVICE_KEY: jwt(PROD_REF) }, { STRIPE_SECRET_KEY: 'sk_live_x' }, { STRIPE_SECRET_KEY: 'rk_live_x' }]) expect(previewProblems({ ...ok, ...o })).toHaveLength(1);
    expect(isTestEnv(PROD)).toBe(false);
  });
  it('una prueba que llame a la base real se para', () => {
    expect(() => fetch(`${PROD.SUPABASE_URL}/rest/v1/cards`)).toThrow('producción');
  });
});
