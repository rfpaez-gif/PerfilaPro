// El recorrido del cliente: mini web → «Pedir presupuesto con fotos» → envío.
// La página se ejecuta de verdad (su script, sacado del HTML) contra el
// endpoint real con una base simulada: ejemplo y perfil real, en es y ca.
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const card = require('../netlify/functions/card.js');
const quoteRequest = require('../netlify/functions/quote-request.js');
const Q = require('../netlify/functions/lib/quote-requests.js');
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(40, 1)]).toString('base64');
const mk = (slug, idioma, email) => ({
  slug, idioma, email, nombre: 'Javier Ruiz', tagline: 'Electricista', zona: 'Girona', whatsapp: '34600000000',
  servicios: ['Averías · 30€', 'Boletines'], status: 'active', plan: 'base', deleted_at: null, public_card: true,
  card_kind: 'autonomo', organization_id: null, edit_token: 'tok', edit_token_expires_at: null,
});
const CARDS = [mk('demo-luz', 'es', 'f@x.es'), mk('demo-luz-ca', 'ca', 'f@x.es'), mk('luz-real', 'es', 'es@x.es'), mk('llum-real', 'ca', 'ca@x.es')];

function fakeDb() {
  const calls = { inserts: [], uploads: [] };
  const from = (table) => {
    let slug; const b = {};
    for (const m of ['select', 'is', 'in', 'gte']) b[m] = () => b;
    b.eq = (c, v) => { if (c === 'slug') slug = v; return b; };
    b.single = b.maybeSingle = async () => ({ data: CARDS.find(c => c.slug === slug) || null, error: null });
    b.insert = async (row) => { if (table !== 'visits') calls.inserts.push(row); return { error: null }; };
    return b;
  };
  return { calls, db: { from, rpc: async () => ({ data: 1, error: null }), storage: { from: () => ({ upload: async (p) => { calls.uploads.push(p); return { error: null }; } }) } } };
}

const verCard = async (slug) => (await card.makeHandler(fakeDb().db)({ path: `/c/${slug}`, queryStringParameters: { slug }, headers: {} })).body;
const tick = () => new Promise(r => setTimeout(r, 5));

// Navegador mínimo: lo justo para el script de la página.
async function abrir(lang, slug, handler) {
  const html = readFileSync(`public/${lang}/presupuesto.html`, 'utf8');
  const src = html.match(/<script>\s*(\(function \(\) \{[\s\S]*?)<\/script>/)[1];
  const nodo = () => ({ innerHTML: '', value: '', on: {}, addEventListener(t, f) { (this.on[t] = this.on[t] || []).push(f); }, querySelector: () => null, click() {} });
  const els = { app: nodo(), fCam: nodo(), fGal: nodo() };
  const llamadas = [];
  const ctx = {
    document: {
      documentElement: { lang: html.match(/<html lang="(\w+)"/)[1] }, body: { scrollHeight: 0 }, getElementById: id => els[id] || null,
      createElement: () => ({ getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,' + JPEG }),
    },
    location: { search: `?c=${slug}` }, URLSearchParams, scrollTo() {}, setTimeout,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    Image: class { constructor() { this.width = 10; this.height = 10; } set src(_) { setTimeout(() => this.onload(), 0); } },
    fetch: async (url, o = {}) => {
      llamadas.push(o.method || 'GET');
      const r = await handler({ httpMethod: o.method || 'GET', body: o.body, headers: {}, queryStringParameters: Object.fromEntries(new URL(url, 'https://x').searchParams) });
      return { ok: r.statusCode < 300, json: async () => JSON.parse(r.body) };
    },
  };
  ctx.window = ctx;
  vm.runInNewContext(src, ctx);
  await tick();
  const emit = (t, e) => els.app.on[t].forEach(f => f(e));
  return {
    llamadas, html: () => els.app.innerHTML,
    escribe: (id, value) => emit('input', { target: { id, value } }),
    marca: () => emit('change', { target: { id: 'ack', checked: true } }),
    servicio: (i) => emit('click', { target: { closest: () => ({ dataset: { serv: String(i) } }) } }),
    foto: async (n) => { els.fGal.on.change[0]({ target: { files: Array(n).fill({}), value: '' } }); await tick(); await tick(); },
    envia: async () => { emit('submit', { preventDefault() {} }); await tick(); await tick(); },
  };
}
async function rellena(p) {
  p.servicio(0); p.escribe('texto', 'Salta el diferencial'); p.escribe('nombre', 'Marisa');
  p.escribe('telefono', '644888999'); p.escribe('direccion', 'Salt'); p.marca();
}

describe('recorrido del cliente', () => {
  let email, f, handler;
  beforeEach(() => {
    _resetRateLimit();
    process.env.QUOTE_REQUESTS_ACTIVE = '1';
    email = { emails: { send: vi.fn(async () => ({})) } };
    f = fakeDb();
    handler = quoteRequest.makeHandler(f.db, email, { track: async () => {}, newId: () => 'r1' });
  });
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });

  describe.each(CARDS.map(c => [c.slug, c.idioma]))('mini web %s', (slug, lang) => {
    it('el botón abre el formulario de ese profesional y solo la franja lleva al alta', async () => {
      const html = await verCard(slug);
      expect(html).toMatch(new RegExp(`href="/${lang}/presupuesto\\?c=${slug}"[^>]*data-pp-quote`));
      const alta = [...html.matchAll(/<a [^>]*href="[^"]*#alta"[^>]*>/g)].map(m => m[0]);
      expect(alta).toHaveLength(slug.startsWith('demo-') ? 1 : 0);
      expect(/>Perfil (de ejemplo|d’exemple)</.test(html)).toBe(slug.startsWith('demo-'));
      alta.forEach(a => expect(a).toContain('class="pp-demo-strip"'));
    });
  });

  it('textos de la franja', async () => {
    const plano = async s => (await verCard(s)).match(/<a class="pp-demo-strip"[\s\S]*?<\/a>/)[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    expect(await plano('demo-luz')).toBe('¿Eres profesional? Haz tu primer presupuesto →');
    expect(await plano('demo-luz-ca')).toBe('Ets professional? Fes el teu primer pressupost →');
  });

  it('con el interruptor apagado el botón no sale, tampoco en los ejemplos', async () => {
    delete process.env.QUOTE_REQUESTS_ACTIVE;
    for (const c of CARDS) expect(await verCard(c.slug)).not.toContain('data-pp-quote>');
  });

  it.each([
    ['es', 'demo-luz', 'perfil de ejemplo', 'Esto es un ejemplo. Así recibirías tú la petición.'],
    ['ca', 'demo-luz-ca', 'perfil d’exemple', 'Això és un exemple. Així rebries tu la petició.'],
  ])('ejemplo en %s: avisa, no envía ni guarda nada y al final ofrece el alta', async (lang, slug, aviso, final) => {
    const p = await abrir(lang, slug, handler);
    expect(p.html()).toContain(aviso);
    expect(p.html()).not.toContain('#alta');
    await rellena(p); await p.foto(2); await p.envia();
    expect(p.html()).toContain(final);
    expect(p.html()).toContain(`href="/${lang}/?via=demo-quote#alta"`);
    expect(p.html()).toContain('Salta el diferencial');
    expect(p.llamadas).toEqual(['GET']);
    expect([f.calls.inserts.length, f.calls.uploads.length, email.emails.send.mock.calls.length]).toEqual([0, 0, 0]);
  });

  it.each([
    ['es', 'luz-real', 'es@x.es', 0, 'Servicio: Averías. Salta el diferencial'],
    ['es', 'luz-real', 'es@x.es', 2, 'Servicio: Averías. Salta el diferencial'],
    ['ca', 'llum-real', 'ca@x.es', 0, 'Servei: Averías. Salta el diferencial'],
    ['ca', 'llum-real', 'ca@x.es', 2, 'Servei: Averías. Salta el diferencial'],
  ])('perfil real en %s (%s → %s, %i fotos): llega al profesional correcto', async (lang, slug, to, fotos, texto) => {
    const p = await abrir(lang, slug, handler);
    expect(p.html()).toContain('Enviar a Javier');
    expect(p.html()).not.toMatch(/exempl|ejemplo/);
    await rellena(p); if (fotos) await p.foto(fotos); await p.envia();
    expect(p.html()).toContain('role="status"');
    expect(p.html()).not.toContain('#alta');
    expect(f.calls.inserts).toHaveLength(1);
    expect(f.calls.inserts[0]).toMatchObject({ card_slug: slug, direccion: 'Salt', texto, idioma: lang });
    expect(f.calls.uploads).toHaveLength(fotos);
    expect(email.emails.send.mock.calls.map(c => c[0].to)).toEqual([to]);
  });

  it('pide elegir servicio y la población', async () => {
    const p = await abrir('es', 'luz-real', handler);
    await p.envia();
    expect(p.html()).toContain('Elige qué necesitas.');
    await rellena(p); p.escribe('direccion', ' '); await p.envia();
    expect(p.html()).toContain('Pon tu población.');
    expect(p.llamadas).toEqual(['GET']);
  });

  it('no deja pasar de 4 fotos', async () => {
    const p = await abrir('es', 'luz-real', handler);
    await p.foto(6);
    expect(p.html().match(/data-del=/g)).toHaveLength(4);
  });

  it('un servicio que no es del profesional se ignora; «Otra cosa» no añade nada', () => {
    expect(Q.textWithService(CARDS[2], 'Otra cosa', 'Hola')).toBe('Hola');
    expect(Q.textWithService(CARDS[2], 'Boletines', null)).toBe('Servicio: Boletines.');
    expect(Q.serviceNames({ servicios: ['Aire 3x1', 'Pintura - 12,50 €/h', '<b>x</b>', 'x'] })).toEqual(['Aire 3x1', 'Pintura', 'x']);
  });

  it('las dos páginas son la misma plantilla', () => {
    const n = l => readFileSync(`public/${l}/presupuesto.html`, 'utf8').replace(/<html lang="\w+">/, '').replace(/<title>.*<\/title>/, '');
    expect(n('es')).toBe(n('ca'));
  });
});
