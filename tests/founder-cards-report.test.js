import { vi, describe, it, expect, afterEach } from 'vitest';
import { makeHandler, buildReportEmail } from '../netlify/functions/founder-cards-report.js';
import { fakeDb } from './helpers/fake-db.js';

const CARDS = [
  { slug: 'pepe-fontanero', nombre: 'Pepe fontanero', email: 'yo@example.com', plan: 'pro', status: 'active', created_at: '2026-05-18T10:00:00Z', kit_until: '2099-12-31T23:59:59Z', kit_source: 'prueba' },
  { slug: 'k', nombre: 'K <b>', email: 'yo@example.com', plan: 'base', status: 'active', created_at: '2026-06-09T10:00:00Z' },
];

describe('founder-cards-report', () => {
  afterEach(() => { delete process.env.FOUNDER_REPORT_EMAIL; });

  it('sin FOUNDER_REPORT_EMAIL no hace nada', async () => {
    const email = { emails: { send: vi.fn() } };
    const res = await makeHandler(fakeDb().db, email)();
    expect(JSON.parse(res.body).sent).toBe(false);
    expect(email.emails.send).not.toHaveBeenCalled();
  });

  it('busca por email sin distinguir mayúsculas, cuenta visitas y ordena de menos a más', async () => {
    process.env.FOUNDER_REPORT_EMAIL = 'Yo@Example.com';
    const { db } = fakeDb({
      'cards.select': (q) => ({ data: q.filters.some(f => f[0] === 'ilike' && f[2] === 'yo@example.com') ? CARDS.map(c => ({ ...c })) : [], error: null }),
      'visits.select': (q) => {
        const slug = q.filters.find(f => f[0] === 'eq')[2];
        return slug === 'pepe-fontanero' ? { data: [{ visited_at: '2026-11-28T10:00:00Z' }], count: 8, error: null } : { data: [], count: 0, error: null };
      },
    });
    const email = { emails: { send: vi.fn(async () => ({})) } };
    const res = await makeHandler(db, email)();
    expect(JSON.parse(res.body)).toEqual({ sent: true, cards: 2 });
    const msg = email.emails.send.mock.calls[0][0];
    expect(msg.to).toEqual(['yo@example.com']);
    expect(msg.subject).toMatch(/\(2, 1 sin visitas\)$/);
    expect(msg.html.indexOf('/c/k')).toBeLessThan(msg.html.indexOf('/c/pepe-fontanero'));
    expect(msg.html).toContain('K &lt;b&gt;');
    expect(msg.html).toContain('Kit ilimitado');
  });

  it('el email dice que no borra nada', () => {
    const { html } = buildReportEmail({ cards: [], siteUrl: 'https://perfilapro.es' });
    expect(html).toContain('no borra nada');
  });
});
