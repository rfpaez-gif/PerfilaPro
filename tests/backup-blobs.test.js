// La copia diaria con la biblioteca real de Netlify Blobs, conectada como en
// producción (funciones clásicas, `connectLambda`), contra un almacén de mentira.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'node:http';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const B = require('../netlify/functions/lib/backup');
const { runBackup } = require('../netlify/functions/backup-db');
const descarga = require('../netlify/functions/backup-download');

const PASS = 'una frase larga de mentira';
const dump = { version: 1, creada: '2027-01-02T02:20:00Z', estructura: { pre: 'x', post: '' }, tablas: { t: [{ a: 1 }] }, cuentas: { t: 1 } };
const guardado = new Map();
let srv, evento;

beforeAll(async () => {
  srv = http.createServer((q, r) => {
    const partes = new URL(q.url, 'http://x').pathname.split('/').filter(Boolean), clave = partes[2];
    if (q.method === 'PUT') { const b = []; q.on('data', (c) => b.push(c)); q.on('end', () => { guardado.set(clave, Buffer.concat(b)); r.end(); }); return; }
    if (q.method === 'DELETE') { guardado.delete(clave); r.statusCode = 204; return r.end(); }
    if (!clave) { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify({ blobs: [...guardado.keys()].map((key) => ({ key, etag: 'e' })), directories: [] })); }
    if (!guardado.has(clave)) { r.statusCode = 404; return r.end(); }
    r.end(guardado.get(clave));
  });
  await new Promise((ok) => srv.listen(0, ok));
  evento = { httpMethod: 'GET', headers: { 'x-nf-deploy-id': 'd', 'x-nf-site-id': 's' }, blobs: Buffer.from(JSON.stringify({ url: `http://localhost:${srv.address().port}`, token: 't' })).toString('base64') };
});
afterAll(() => { srv.close(); delete process.env.NETLIFY_BLOBS_CONTEXT; delete globalThis.netlifyBlobsContext; });

describe('copia diaria en el almacén de Netlify', () => {
  it('se guarda, se relee, se lista y se descarga', async () => {
    const db = { rpc: vi.fn(async () => ({ data: dump, error: null })) };
    const store = B.almacen(evento);
    const r = await runBackup({ db, store, pass: PASS, now: new Date('2027-01-02T02:20:00Z') });
    expect(r).toMatchObject({ name: 'perfilapro-2027-01-02.ppb', tablas: 1, filas: 1 });
    expect((await store.list()).blobs.map((b) => b.key)).toEqual([r.name]);
    expect(B.open(Buffer.from(await store.get(r.name, { type: 'arrayBuffer' })), PASS)).toEqual(dump);
    // Sin contraseña no se llega al almacén.
    expect((await descarga.handler(evento)).statusCode).toBe(401);
  });
});
