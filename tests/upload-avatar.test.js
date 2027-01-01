import { vi, describe, it, expect, beforeEach } from 'vitest';
import { makeHandler } from '../netlify/functions/upload-avatar.js';
import { fakeDb, post } from './helpers/fake-db.js';
const { _resetRateLimit } = require('../netlify/functions/lib/rate-limit.js');

const JPG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(20)]);
const b64 = b => b.toString('base64');
const OK = { data: { slug: 'pepe', edit_token_expires_at: null }, error: null };

function setup(card = OK) {
  const f = fakeDb({ 'cards.select.single': card });
  const upload = vi.fn(async () => ({ error: null }));
  f.db.storage.from = vi.fn(() => ({ upload, getPublicUrl: n => ({ data: { publicUrl: `https://x.supabase.co/storage/${n}` } }) }));
  return { h: makeHandler(f.db), upload, db: f.db };
}

describe('upload-avatar', () => {
  beforeEach(() => _resetRateLimit());

  it('sube la foto del dueño del enlace', async () => {
    const { h, upload } = setup();
    const res = await h(post({ slug: 'pepe', token: 't', base64: b64(JPG), contentType: 'image/jpeg' }));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).url).toMatch(/pepe-\d+\.jpg$/);
    expect(upload.mock.calls[0][2]).toMatchObject({ contentType: 'image/jpeg', upsert: false });
  });

  it('sin token, con token malo o caducado no sube nada', async () => {
    const a = setup();
    expect((await a.h(post({ slug: 'pepe', base64: b64(JPG) }))).statusCode).toBe(400);
    const b = setup({ data: null, error: null });
    expect((await b.h(post({ slug: 'pepe', token: 'x', base64: b64(JPG) }))).statusCode).toBe(401);
    const c = setup({ data: { slug: 'pepe', edit_token_expires_at: '2020-01-01' }, error: null });
    expect((await c.h(post({ slug: 'pepe', token: 't', base64: b64(JPG) }))).statusCode).toBe(401);
    for (const s of [a, b, c]) expect(s.upload).not.toHaveBeenCalled();
  });

  it('mira el archivo, no lo que dice ser; máximo 2 MB', async () => {
    const { h, upload } = setup();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
    expect((await h(post({ slug: 'pepe', token: 't', base64: b64(svg), contentType: 'image/jpeg' }))).statusCode).toBe(400);
    const big = Buffer.concat([JPG, Buffer.alloc(2 * 1024 * 1024)]);
    expect((await h(post({ slug: 'pepe', token: 't', base64: b64(big) }))).statusCode).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it('límite de llamadas', async () => {
    const { h } = setup();
    let last;
    for (let i = 0; i < 21; i++) last = await h(post({ slug: 'pepe', token: 't', base64: b64(JPG) }));
    expect(last.statusCode).toBe(429);
  });
});
