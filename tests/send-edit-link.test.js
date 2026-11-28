import { vi, describe, it, expect, beforeEach } from 'vitest';
import { makeHandler, buildEditLinkEmail } from '../netlify/functions/send-edit-link.js';
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

// --- Mocks ---

const mockSingle = vi.fn();
const mockEqUpdate = vi.fn();
const mockFrom = vi.fn();

const mockEmailSend = vi.fn();
const mockEmail = { emails: { send: mockEmailSend } };
const mockDb = { from: mockFrom };

// Reusable chainable builder — every method returns itself so
// any depth of .eq().eq().select().single() works.
function makeBuilder() {
  const b = {
    select: vi.fn(),
    eq: vi.fn(),
    is: vi.fn(),
    single: mockSingle,
    update: vi.fn(),
  };
  b.select.mockReturnValue(b);
  b.eq.mockReturnValue(b);
  b.is.mockReturnValue(b);
  b.update.mockReturnValue({ eq: mockEqUpdate });
  return b;
}

// --- Helpers ---

function buildEvent({ method = 'POST', body = {}, ip = '1.2.3.4' } = {}) {
  return {
    httpMethod: method,
    body:       typeof body === 'string' ? body : JSON.stringify(body),
    headers:    { 'x-forwarded-for': ip },
  };
}

const baseCard = { slug: 'ana-electricista', nombre: 'Ana López' };

// --- Tests ---

describe('send-edit-link handler', () => {
  let handler;

  beforeEach(() => {
    vi.clearAllMocks();
    _resetRateLimit();
    process.env.SITE_URL = 'https://perfilapro.es';

    mockSingle.mockResolvedValue({ data: baseCard, error: null });
    mockEqUpdate.mockResolvedValue({ error: null });
    mockEmailSend.mockResolvedValue({});

    mockFrom.mockImplementation(() => makeBuilder());

    handler = makeHandler(mockDb, mockEmail);
  });

  it('devuelve 405 para métodos que no sean POST', async () => {
    const res = await handler(buildEvent({ method: 'GET' }));
    expect(res.statusCode).toBe(405);
  });

  it('devuelve 400 si falta el email', async () => {
    const res = await handler(buildEvent({ body: {} }));
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toContain('Email');
  });

  it('devuelve 400 si el body no es JSON válido', async () => {
    const res = await handler({ httpMethod: 'POST', body: 'not-json' });
    expect(res.statusCode).toBe(400);
  });

  it('devuelve 200 y envía email si la tarjeta existe', async () => {
    let capturedBuilder;
    mockFrom.mockImplementation(() => {
      capturedBuilder = makeBuilder();
      return capturedBuilder;
    });
    const res = await handler(buildEvent({ body: { email: 'ana@test.com' } }));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).ok).toBe(true);
    expect(capturedBuilder.update).toHaveBeenCalled();
    expect(mockEmailSend).toHaveBeenCalledOnce();

    const emailArgs = mockEmailSend.mock.calls[0][0];
    expect(emailArgs.to).toBe('ana@test.com');
    expect(emailArgs.html).toContain('/es/editar');
    expect(emailArgs.html).toContain('ana-electricista');
  });

  it('guarda el token con expiración de 7 días', async () => {
    let capturedBuilder;
    mockFrom.mockImplementation(() => {
      capturedBuilder = makeBuilder();
      return capturedBuilder;
    });
    await handler(buildEvent({ body: { email: 'ana@test.com' } }));

    const updateArgs = capturedBuilder.update.mock.calls[0][0];
    expect(updateArgs.edit_token).toBeDefined();
    expect(typeof updateArgs.edit_token).toBe('string');
    expect(updateArgs.edit_token.length).toBe(64); // 32 bytes hex
    expect(updateArgs.edit_token_expires_at).toBeDefined();
    const expiry = new Date(updateArgs.edit_token_expires_at);
    const diffDays = (expiry - Date.now()) / (1000 * 60 * 60 * 24);
    expect(diffDays).toBeGreaterThan(6.9);
    expect(diffDays).toBeLessThan(7.1);
  });

  it("next='peticiones' lleva el enlace a la vista de peticiones", async () => {
    mockSingle.mockResolvedValue({ data: { ...baseCard, email: 'ana@example.com' }, error: null });
    await handler(buildEvent({ body: { slug: 'ana-electricista', next: 'peticiones' } }));
    expect(mockEmailSend.mock.calls[0][0].html).toMatch(/editar\?slug=ana-electricista&(amp;)?token=[0-9a-f]{64}#peticiones/);
  });

  it('devuelve 200 aunque el email no exista (previene enumeración)', async () => {
    mockSingle.mockResolvedValue({ data: null, error: { message: 'not found' } });
    const res = await handler(buildEvent({ body: { email: 'noexiste@test.com' } }));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).ok).toBe(true);
    expect(mockEmailSend).not.toHaveBeenCalled();
  });

  it('no falla si el cliente de email lanza error', async () => {
    mockEmailSend.mockRejectedValue(new Error('SMTP error'));
    const res = await handler(buildEvent({ body: { email: 'ana@test.com' } }));
    expect(res.statusCode).toBe(200);
  });

  it('normaliza el email a minúsculas', async () => {
    const builders = [];
    mockFrom.mockImplementation(() => {
      const b = makeBuilder();
      builders.push(b);
      return b;
    });
    await handler(buildEvent({ body: { email: 'ANA@TEST.COM' } }));
    // builders[0] is the SELECT chain, builders[1] is the UPDATE chain
    const eqCalls = builders[0].eq.mock.calls;
    const emailArg = eqCalls.find(([field]) => field === 'email')?.[1];
    expect(emailArg).toBe('ana@test.com');
  });

  it('devuelve 429 al superar el límite por IP (5 requests / 10 min)', async () => {
    const ip = '9.9.9.9';
    for (let i = 0; i < 5; i++) {
      const res = await handler(buildEvent({ body: { email: 'ana@test.com' }, ip }));
      expect(res.statusCode).toBe(200);
    }
    const blocked = await handler(buildEvent({ body: { email: 'ana@test.com' }, ip }));
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['Retry-After']).toBeDefined();
  });
});

describe('buildEditLinkEmail', () => {
  it('incluye el nombre y la URL de edición', () => {
    const html = buildEditLinkEmail({ nombre: 'Juan García', editUrl: 'https://perfilapro.es/es/editar?slug=juan&token=abc' });
    expect(html).toContain('Juan');
    expect(html).toContain('https://perfilapro.es/es/editar?slug=juan&token=abc');
    expect(html).toContain('7 días');
  });

  it('funciona sin nombre', () => {
    const html = buildEditLinkEmail({ nombre: '', editUrl: 'https://example.com' });
    expect(html).toContain('Hola');
  });

  it('renderiza en catalán cuando idioma=ca', () => {
    const html = buildEditLinkEmail({
      nombre: 'Jordi Puig',
      editUrl: 'https://perfilapro.es/ca/editar?slug=jordi&token=abc',
      idioma: 'ca',
    });
    expect(html).toContain('Edita el teu perfil');
    expect(html).toContain('Editar el meu perfil');
    expect(html).toContain('7 dies');
    expect(html).toContain('lang="ca"');
    expect(html).toContain('/ca/terminos');
  });

  it('default a español cuando idioma es desconocido o falta', () => {
    const html = buildEditLinkEmail({ nombre: 'Ana', editUrl: 'https://example.com', idioma: 'fr' });
    expect(html).toContain('Edita tu perfil');
    expect(html).toContain('lang="es"');
  });
});

describe('send-edit-link · idioma', () => {
  let handler;
  let captured;

  beforeEach(() => {
    vi.clearAllMocks();
    _resetRateLimit();
    process.env.SITE_URL = 'https://perfilapro.es';
    captured = null;
    mockSingle.mockResolvedValue({
      data: { ...baseCard, idioma: 'ca' },
      error: null,
    });
    mockEqUpdate.mockResolvedValue({ error: null });
    mockEmailSend.mockImplementation((args) => {
      captured = args;
      return Promise.resolve({});
    });
    mockFrom.mockImplementation(() => makeBuilder());
    handler = makeHandler(mockDb, mockEmail);
  });

  it('envía email en catalán cuando cards.idioma=ca', async () => {
    const res = await handler(buildEvent({ body: { email: 'jordi@test.com' } }));
    expect(res.statusCode).toBe(200);
    expect(captured).toBeTruthy();
    expect(captured.html).toContain('Edita el teu perfil');
    expect(captured.html).toContain('/ca/editar');
    expect(captured.subject).toMatch(/enllaç per editar/i);
  });
});
