import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { apagado } = require('../netlify/functions/lib/carriles');

const F = 'netlify/functions/';
const fuente = (n) => readFileSync(`${F}${n}.js`, 'utf8');
const conCierre = readdirSync(F).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3))
  .filter((n) => /^exports\.handler = require\('\.\/lib\/carriles'\)\.apagado\(/m.test(fuente(n)));

// Lo que usa un autónomo para sus presupuestos y su mini web, más lo que hay
// que seguir atendiendo: cobros antiguos, derechos RGPD, copias y purgas.
const VIVAS = ['acceso', 'quotes', 'quote-page', 'quote-pdf', 'quote-registry', 'quote-request', 'quote-requests', 'quote-respond',
  'kit-checkout', 'kit-portal', 'register-free', 'edit-card', 'send-edit-link', 'card', 'perfil-publico', 'upload-avatar',
  'stripe-webhook', 'export-data', 'delete-account', 'backup-db', 'purge-deleted', 'purge-quote-requests', 'ai-control',
  'admin-data', 'admin-actions', 'admin-invoices', 'resend-invoice', 'resend-kit', 'legal-settings', 'download-card', 'share-image'];

describe('carriles apagados', () => {
  const antes = process.env.CARRILES_ANTIGUOS;
  beforeEach(() => { delete process.env.CARRILES_ANTIGUOS; });
  afterEach(() => { if (antes === undefined) delete process.env.CARRILES_ANTIGUOS; else process.env.CARRILES_ANTIGUOS = antes; });

  it('apagado: no llama a la función; encendido: la llama', async () => {
    const h = vi.fn(async () => ({ statusCode: 200 }));
    expect((await apagado(h)({ path: '/api/x' })).statusCode).toBe(410);
    expect(await apagado(h, { pagina: true })({ path: '/ca/inscripcion/x' })).toMatchObject({ statusCode: 302, headers: { Location: '/ca/' } });
    expect((await apagado(h, { pagina: true })({ path: '/e/x' })).headers.Location).toBe('/es/');
    expect((await apagado(h, { cron: true })({})).statusCode).toBe(200);
    for (const v of ['', '0', 'true']) { process.env.CARRILES_ANTIGUOS = v; await apagado(h)({}); }
    expect(h).not.toHaveBeenCalled();
    process.env.CARRILES_ANTIGUOS = '1';
    expect((await apagado(h)({})).statusCode).toBe(200);
  });

  it('las 47 funciones de otros carriles responden apagadas de verdad', async () => {
    expect(conCierre).toHaveLength(47);
    for (const n of conCierre) {
      const r = await require(`../netlify/functions/${n}`).handler({ path: `/.netlify/functions/${n}`, httpMethod: 'POST', headers: {}, body: '{}' });
      expect([410, 302, 200], n).toContain(r.statusCode);
      if (r.statusCode === 200) expect(r.body, n).toBe('apagado');
    }
  });

  it('nada de presupuestos queda apagado', () => {
    for (const n of VIVAS) { expect(conCierre, n).not.toContain(n); fuente(n); }
  });

  it('las páginas vivas no enlazan a lo apagado', () => {
    for (const l of ['es', 'ca']) for (const f of readdirSync(`public/${l}`)) {
      if (/^(clubes|clubs|onboarding)\.html$/.test(f)) continue;
      expect(readFileSync(`public/${l}/${f}`, 'utf8'), `${l}/${f}`).not.toMatch(/href="\/(directorio|panel|agente|admin-orgs|#empresa|es\/clubes|ca\/clubs|es\/empresas)/);
    }
  });
});
