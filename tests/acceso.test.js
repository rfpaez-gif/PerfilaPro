import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { makeHandler } = require('../netlify/functions/acceso');
const A = require('../netlify/functions/lib/acceso');
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit');

const TOK = 'a'.repeat(64);
const pronto = (d) => new Date(Date.now() + d * 864e5).toISOString();
const ana = (o = {}) => ({ slug: 'ana', nombre: 'Ana', email: 'Ana@Ejemplo.es', idioma: 'es', foto_url: null, edit_token: TOK, edit_token_expires_at: pronto(5), card_kind: 'autonomo', organization_id: null, status: 'active', deleted_at: null, ...o });

// Base en memoria con lo justo de supabase-js, más las dos funciones SQL.
function base(cards, { max = 99 } = {}) {
  const t = { cards, card_sessions: [], login_codes: [] };
  const from = (n) => {
    const f = []; let op = 'select', val;
    const hechas = () => t[n].filter((r) => f.every((x) => x(r)));
    const corre = () => {
      if (op === 'insert') { t[n].push({ vista: new Date().toISOString(), ...val }); return { error: null }; }
      if (op === 'upsert') { t[n] = t[n].filter((r) => r.clave !== val.clave); t[n].push({ ...val }); return { error: null }; }
      if (op === 'update') { hechas().forEach((r) => Object.assign(r, val)); return { error: null }; }
      if (op === 'delete') { const d = hechas(); t[n] = t[n].filter((r) => !d.includes(r)); return { error: null }; }
      return { data: hechas().map((r) => ({ ...r })), error: null };
    };
    const q = {
      select: () => q, order: () => q, limit: () => q,
      insert: (v) => { op = 'insert'; val = v; return q; }, upsert: (v) => { op = 'upsert'; val = v; return q; },
      update: (v) => { op = 'update'; val = v; return q; }, delete: () => { op = 'delete'; return q; },
      eq: (c, v) => { f.push((r) => r[c] === v); return q; }, neq: (c, v) => { f.push((r) => r[c] !== v); return q; },
      is: (c, v) => { f.push((r) => (r[c] ?? null) === v); return q; }, in: (c, v) => { f.push((r) => v.includes(r[c])); return q; },
      not: (c, _o, v) => { f.push((r) => !String(r[c]).startsWith(v.replace('%', ''))); return q; },
      ilike: (c, v) => { f.push((r) => String(r[c]).toLowerCase() === v.replace(/\\_/g, '_')); return q; },
      maybeSingle: async () => { const r = corre(); return { data: r.data[0] || null, error: null }; },
      then: (ok, ko) => Promise.resolve(corre()).then(ok, ko),
    };
    return q;
  };
  const usos = {};
  const rpc = async (n, p) => {
    if (n === 'contar') { usos[p.p_clave] = (usos[p.p_clave] || 0) + 1; return { data: usos[p.p_clave] <= Math.min(max, p.p_max) ? usos[p.p_clave] : 0, error: null }; }
    const c = t.login_codes.find((x) => x.clave === p.p_clave && new Date(x.caduca) > new Date() && x.intentos < p.p_max);
    if (!c) return { data: false, error: null };
    c.intentos++;
    const ok = c.huella === p.p_huella;
    if (ok && p.p_gastar) t.login_codes = t.login_codes.filter((x) => x !== c);
    return { data: ok, error: null };
  };
  return { t, from, rpc };
}
function montar(cards, o) {
  const db = base(cards, o), mail = { emails: { send: vi.fn(async () => ({})) } }, h = makeHandler(db, mail);
  const pide = async (body, cookie) => {
    const r = await h({ httpMethod: 'POST', headers: { 'x-nf-client-connection-ip': '1.1.1.1', ...(cookie ? { cookie: `otra=1; ${A.COOKIE}=${cookie}` } : {}) }, body: JSON.stringify(body) });
    const set = r.headers && r.headers['Set-Cookie'];
    return { s: r.statusCode, j: JSON.parse(r.body), set, cookie: set && (/pp_sesion=([0-9a-f]{64})/.exec(set) || [])[1] };
  };
  const codigo = () => /\d{6}/.exec(mail.emails.send.mock.calls.at(-1)[0].subject)[0];
  return { db, mail, pide, codigo };
}
const entra = async (m, extra = {}) => { await m.pide({ action: 'codigo', email: 'ana@ejemplo.es' }); return m.pide({ action: 'verificar', email: 'ana@ejemplo.es', codigo: m.codigo(), ...extra }); };

describe('entrar con un código', () => {
  beforeEach(() => _resetRateLimit());

  it('manda el código, abre sesión y la cookie no la puede leer la página', async () => {
    const m = montar([ana()]);
    const r = await entra(m);
    expect(r).toMatchObject({ s: 200, j: { slug: 'ana', token: TOK, nombre: 'Ana' } });
    expect(r.set).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    expect(r.set).toContain('Path=/api/acceso');
    expect(JSON.stringify(m.db.t.card_sessions)).not.toContain(r.cookie); // en la base, solo la huella
    expect(JSON.stringify(r.j)).not.toContain('@');
    expect(await m.pide({ action: 'entrar' }, r.cookie)).toMatchObject({ s: 200, j: { token: TOK } });
  });

  it('el código no queda escrito en la base y solo vale una vez', async () => {
    const m = montar([ana()]);
    await m.pide({ action: 'codigo', email: 'ana@ejemplo.es' });
    expect(JSON.stringify(m.db.t.login_codes)).not.toContain(m.codigo());
    const v = { action: 'verificar', email: 'ana@ejemplo.es', codigo: m.codigo() };
    expect((await m.pide(v)).s).toBe(200);
    expect((await m.pide(v)).s).toBe(401);
  });

  it('un email sin cuenta responde igual y no manda nada', async () => {
    const m = montar([ana(), ana({ slug: 'equipo', email: 'x@x.es', organization_id: 1 }), ana({ slug: 'demo-uno', email: 'd@x.es' }), ana({ slug: 'baja', email: 'b@x.es', deleted_at: pronto(-1) }), ana({ slug: 'menor', email: 'm@x.es', card_kind: 'player' })]);
    const si = await m.pide({ action: 'codigo', email: 'ana@ejemplo.es' });
    m.mail.emails.send.mockClear();
    for (const e of ['nadie@x.es', 'x@x.es', 'd@x.es', 'b@x.es', 'm@x.es']) expect(await m.pide({ action: 'codigo', email: e })).toEqual(si);
    expect(m.mail.emails.send).not.toHaveBeenCalled();
    for (const e of ['%@x.es', 'a*@x.es', '', null, 'a\\@x.es']) expect((await m.pide({ action: 'codigo', email: e })).s).toBe(400);
  });

  it('a los 5 fallos el código deja de valer, aunque luego se acierte', async () => {
    const m = montar([ana()]);
    await m.pide({ action: 'codigo', email: 'ana@ejemplo.es' });
    const malo = m.codigo() === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await m.pide({ action: 'verificar', email: 'ana@ejemplo.es', codigo: malo })).s).toBe(401);
    expect((await m.pide({ action: 'verificar', email: 'ana@ejemplo.es', codigo: m.codigo() })).s).toBe(401);
  });

  it('caduca a los 10 minutos y hay tope de correos al día', async () => {
    const m = montar([ana()]);
    await m.pide({ action: 'codigo', email: 'ana@ejemplo.es' });
    m.db.t.login_codes[0].caduca = pronto(-1);
    expect((await m.pide({ action: 'verificar', email: 'ana@ejemplo.es', codigo: m.codigo() })).s).toBe(401);
    for (let i = 0; i < 12; i++) await m.pide({ action: 'codigo', email: 'ana@ejemplo.es' });
    expect(m.mail.emails.send).toHaveBeenCalledTimes(A.MAX_CODIGOS_DIA);
  });

  it('con dos perfiles en el mismo email pide elegir, y solo deja los suyos', async () => {
    const m = montar([ana(), ana({ slug: 'ana-2', nombre: 'Ana 2' }), ana({ slug: 'otro', email: 'otro@x.es' })]);
    const r = await entra(m);
    expect(r.j).toEqual({ ok: true, perfiles: [{ slug: 'ana', nombre: 'Ana' }, { slug: 'ana-2', nombre: 'Ana 2' }] });
    expect(r.cookie).toBeUndefined();
    const v = { action: 'verificar', email: 'ana@ejemplo.es', codigo: m.codigo() };
    expect((await m.pide({ ...v, slug: 'otro' })).j.token).toBeUndefined();
    expect((await m.pide({ ...v, slug: 'ana-2' })).j.slug).toBe('ana-2');
  });
});

describe('sesión del aparato', () => {
  beforeEach(() => _resetRateLimit());

  it('móvil y ordenador a la vez; «cerrar en los demás» echa al otro y cambia el enlace', async () => {
    const m = montar([ana()]);
    const movil = (await entra(m)).cookie, pc = (await entra(m)).cookie;
    expect((await m.pide({ action: 'entrar' }, movil)).s).toBe(200);
    const r = await m.pide({ action: 'otros' }, pc);
    expect(r.j.token).not.toBe(TOK);
    expect((await m.pide({ action: 'entrar' }, movil)).s).toBe(401);
    expect((await m.pide({ action: 'entrar' }, pc)).j.token).toBe(r.j.token);
    expect((await m.pide({ action: 'recordar', slug: 'ana', token: TOK })).s).toBe(401); // enlace viejo
  });

  it('salir cierra solo este aparato y borra la cookie', async () => {
    const m = montar([ana()]);
    const movil = (await entra(m)).cookie, pc = (await entra(m)).cookie;
    expect((await m.pide({ action: 'salir' }, pc)).set).toContain('Max-Age=0');
    expect((await m.pide({ action: 'entrar' }, pc)).s).toBe(401);
    expect((await m.pide({ action: 'entrar' }, movil)).s).toBe(200);
  });

  it('con el enlace caducado, la sesión saca uno nuevo; una sesión caducada no entra', async () => {
    const m = montar([ana({ edit_token_expires_at: pronto(-1) })]);
    const c = (await entra(m)).cookie;
    const j = (await m.pide({ action: 'entrar' }, c)).j;
    expect(j.token).not.toBe(TOK);
    expect(m.db.t.cards[0].edit_token).toBe(j.token);
    m.db.t.card_sessions[0].caduca = pronto(-1);
    expect((await m.pide({ action: 'entrar' }, c)).s).toBe(401);
  });

  it('se alarga al usarla, una vez al día como mucho', async () => {
    const m = montar([ana()]);
    const c = (await entra(m)).cookie, s = m.db.t.card_sessions[0];
    expect((await m.pide({ action: 'entrar' }, c)).set).toBeUndefined();
    s.vista = pronto(-2); s.caduca = pronto(3);
    expect((await m.pide({ action: 'entrar' }, c)).cookie).toBe(c);
    expect(new Date(s.caduca) - Date.now()).toBeGreaterThan(179 * 864e5);
  });

  it('recordar exige un enlace vigente', async () => {
    const m = montar([ana(), ana({ slug: 'viejo', edit_token_expires_at: pronto(-1) })]);
    expect((await m.pide({ action: 'recordar', slug: 'ana', token: TOK })).cookie).toBeTruthy();
    for (const b of [{ slug: 'viejo', token: TOK }, { slug: 'ana', token: 'b'.repeat(64) }, { slug: 'ana' }, { slug: {}, token: TOK }]) expect((await m.pide({ action: 'recordar', ...b })).s).toBe(401);
  });

  it('una cuenta dada de baja no entra aunque le quede la sesión', async () => {
    const m = montar([ana()]);
    const c = (await entra(m)).cookie;
    m.db.t.cards[0].deleted_at = pronto(0);
    expect((await m.pide({ action: 'entrar' }, c)).s).toBe(401);
  });
});

describe('páginas', () => {
  it('es y ca: «Entrar» en la portada, icono y la misma plantilla', () => {
    const lee = (f) => readFileSync(`public/${f}`, 'utf8');
    for (const l of ['es', 'ca']) {
      expect(lee(`${l}/index.html`)).toContain(`href="/${l}/entrar"`);
      const m = JSON.parse(lee(`app-${l}.webmanifest`));
      expect(m).toMatchObject({ short_name: 'PerfilaPro', display: 'standalone', start_url: `/${l}/presupuestos` });
      for (const i of m.icons) expect(readFileSync('public' + i.src).subarray(1, 4).toString()).toBe('PNG');
      for (const f of ['presupuestos', 'entrar']) expect(lee(`${l}/${f}.html`)).toContain(`/app-${l}.webmanifest`);
    }
    const js = (s) => s.slice(s.lastIndexOf('<script>'));
    expect(js(lee('es/entrar.html'))).toBe(js(lee('ca/entrar.html')));
  });
});
