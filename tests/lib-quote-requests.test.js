import { describe, it, expect, afterEach } from 'vitest';
const Q = require('../netlify/functions/lib/quote-requests.js');

const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(40, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.alloc(40, 1)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(30, 1)]);

const base = (over = {}) => Object.assign({
  nombre: 'Marisa Gómez', telefono: '644 888 999', direccion: 'C/ San Agustín 7, Orihuela',
  texto: 'Gotea el grifo del lavabo.', urgencia: 'semana', info_ack: true, fotos: [],
}, over);

const card = (over = {}) => Object.assign({
  slug: 'mohamed-alami', status: 'active', deleted_at: null, public_card: true, card_kind: 'autonomo',
  organization_id: null, email: 'mohamed@example.com',
}, over);

describe('isQuoteActive', () => {
  afterEach(() => { delete process.env.QUOTE_REQUESTS_ACTIVE; });
  it('solo con "1"', () => {
    expect(Q.isQuoteActive()).toBe(false);
    process.env.QUOTE_REQUESTS_ACTIVE = 'true';
    expect(Q.isQuoteActive()).toBe(false);
    process.env.QUOTE_REQUESTS_ACTIVE = '1';
    expect(Q.isQuoteActive()).toBe(true);
  });
});

describe('cardAcceptsQuotes', () => {
  it('acepta un autónomo activo con email', () => {
    expect(Q.cardAcceptsQuotes(card())).toBe(true);
    expect(Q.cardAcceptsQuotes(card({ status: 'free', card_kind: undefined }))).toBe(true);
  });
  it('rechaza demo, organización, jugador, oculta, sin email, borrada o inactiva', () => {
    expect(Q.cardAcceptsQuotes(card({ slug: 'demo-paco' }))).toBe(false);
    expect(Q.cardAcceptsQuotes(card({ organization_id: 'org-1' }))).toBe(false);
    expect(Q.cardAcceptsQuotes(card({ card_kind: 'player' }))).toBe(false);
    expect(Q.cardAcceptsQuotes(card({ public_card: false }))).toBe(false);
    expect(Q.cardAcceptsQuotes(card({ email: '' }))).toBe(false);
    expect(Q.cardAcceptsQuotes(card({ deleted_at: '2026-01-01' }))).toBe(false);
    expect(Q.cardAcceptsQuotes(card({ status: 'expired' }))).toBe(false);
    expect(Q.cardAcceptsQuotes(null)).toBe(false);
  });
});

describe('sniffImage', () => {
  it('reconoce jpeg, png y webp por su firma', () => {
    expect(Q.sniffImage(JPEG)).toBe('image/jpeg');
    expect(Q.sniffImage(PNG)).toBe('image/png');
    expect(Q.sniffImage(WEBP)).toBe('image/webp');
  });
  it('rechaza lo que no es imagen aunque diga serlo', () => {
    expect(Q.sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe(null);
    expect(Q.sniffImage(Buffer.from('GIF89a......'))).toBe(null);
    expect(Q.sniffImage(Buffer.alloc(3))).toBe(null);
  });
});

describe('validateQuoteRequest', () => {
  it('honeypot relleno → spam', () => {
    expect(Q.validateQuoteRequest(base({ website: 'http://spam' }))).toEqual({ spam: true });
  });
  it('normaliza y limpia una petición válida', () => {
    const r = Q.validateQuoteRequest(base({ nombre: '  <b>Marisa</b>  Gómez ', texto: '<script>x</script>Gotea' }));
    expect(r.value.nombre).toBe('Marisa Gómez');
    expect(r.value.telefono).toBe('34644888999');
    expect(r.value.texto).toBe('xGotea');
    expect(r.value.urgencia).toBe('semana');
    expect(r.value.idioma).toBe('es');
  });
  it('urgencia desconocida → semana', () => {
    expect(Q.validateQuoteRequest(base({ urgencia: 'ayer' })).value.urgencia).toBe('semana');
  });
  it('exige nombre, teléfono válido, contenido y la casilla de información', () => {
    expect(Q.validateQuoteRequest(base({ nombre: ' ' })).error).toMatch(/nombre/i);
    expect(Q.validateQuoteRequest(base({ telefono: '123' })).error).toMatch(/teléfono/i);
    expect(Q.validateQuoteRequest(base({ texto: '', fotos: [] })).error).toMatch(/necesitas/);
    expect(Q.validateQuoteRequest(base({ info_ack: 'true' })).error).toMatch(/casilla/);
  });
  it('mensajes en catalán', () => {
    expect(Q.validateQuoteRequest(base({ idioma: 'ca', nombre: '' })).error).toBe('Posa el teu nom.');
  });
  it('acepta solo con fotos (sin texto)', () => {
    const r = Q.validateQuoteRequest(base({ texto: '', fotos: [{ base64: JPEG.toString('base64') }, { base64: 'data:image/png;base64,' + PNG.toString('base64') }] }));
    expect(r.value.fotos.map(f => f.ext)).toEqual(['jpg', 'png']);
    expect(r.value.texto).toBe(null);
  });
  it('rechaza más de 4 fotos, archivos que no son imagen y fotos de más de 1 MB', () => {
    const f = { base64: JPEG.toString('base64') };
    expect(Q.validateQuoteRequest(base({ fotos: [f, f, f, f, f] })).error).toMatch(/4 fotos/);
    expect(Q.validateQuoteRequest(base({ fotos: [{ base64: Buffer.from('hola mundo, no soy foto').toString('base64') }] })).error).toMatch(/foto/);
    const big = Buffer.concat([JPEG, Buffer.alloc(Q.MAX_FOTO_BYTES)]);
    expect(Q.validateQuoteRequest(base({ fotos: [{ base64: big.toString('base64') }] })).error).toMatch(/foto/);
  });
});

describe('fotoPath y retentionCutoff', () => {
  it('ruta dentro del bucket por slug e id', () => {
    expect(Q.fotoPath('ana', 'abc', 0, 'jpg')).toBe('ana/abc/1.jpg');
  });
  it('corte a 60 días', () => {
    expect(Q.retentionCutoff(new Date('2026-03-02T00:00:00Z'))).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('editUrlFor', () => {
  it('con token vigente lleva el token y el ancla', () => {
    const u = Q.editUrlFor({ slug: 'ana', idioma: 'ca', edit_token: 'tok', edit_token_expires_at: null }, 'https://perfilapro.es');
    expect(u).toBe('https://perfilapro.es/ca/editar?slug=ana&token=tok#peticiones');
  });
  it('con token caducado no lo expone', () => {
    const u = Q.editUrlFor({ slug: 'ana', edit_token: 'tok', edit_token_expires_at: '2000-01-01' }, 'https://perfilapro.es');
    expect(u).toBe('https://perfilapro.es/es/editar?slug=ana#peticiones');
  });
});

describe('buildQuoteNotifyEmail', () => {
  it('escapa lo que escribe el cliente y no incluye las fotos', () => {
    const { subject, html } = Q.buildQuoteNotifyEmail({
      card: { nombre: 'Mohamed Alami', idioma: 'es' },
      req: { nombre: 'Eva <img>', telefono: '34644888999', texto: '<script>alert(1)</script>', urgencia: 'urgente', fotos: ['a/b/1.jpg'] },
      editUrl: 'https://perfilapro.es/es/editar?slug=x#peticiones',
    });
    expect(subject).toBe('Eva <img> te pide presupuesto');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('1 foto adjunta');
    expect(html).toContain('Urgente');
    expect(html).not.toContain('a/b/1.jpg');
    expect(html).toContain('https://wa.me/34644888999');
    expect(html).toContain('+34 644 88 89 99');
  });
  it('en catalán', () => {
    const { subject } = Q.buildQuoteNotifyEmail({ card: { nombre: 'Jordi', idioma: 'ca' }, req: { nombre: 'Eva', telefono: '34644888999', urgencia: 'semana', fotos: [] }, editUrl: 'x' });
    expect(subject).toBe('Eva et demana pressupost');
  });
});
