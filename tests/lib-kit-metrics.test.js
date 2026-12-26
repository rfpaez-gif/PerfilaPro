import { describe, it, expect } from 'vitest';
const { computeKitFunnel } = require('../netlify/functions/lib/kit-metrics.js');

const now = new Date('2027-01-20T12:00:00Z');
const d = (s) => new Date(s).toISOString();

describe('computeKitFunnel', () => {
  it('cuenta altas, primer creado, primer enviado y segundo en 7 días', () => {
    const cards = [
      { slug: 'ana', email: 'a@x.es' }, { slug: 'bea', email: 'b@x.es' }, { slug: 'carlos', email: 'c@x.es' },
      { slug: 'dani', email: 'd@x.es' }, { slug: 'eva', email: 'e@x.es' },
      { slug: 'demo-pintor', email: 'z@x.es' },                       // ejemplo
      { slug: 'club', card_kind: 'player', email: 'p@x.es' },         // cantera
      { slug: 'emp', organization_id: 'o1', email: 'q@x.es' },        // equipo
      { slug: 'yo', email: 'Founder@X.es' },                          // founder
      { slug: 'baja', email: 'f@x.es', deleted_at: d('2027-01-01') },
    ];
    const quotes = [
      { card_slug: 'ana', created_at: d('2027-01-01'), sent_at: d('2027-01-01') },
      { card_slug: 'ana', created_at: d('2027-01-05'), sent_at: null },        // 2º en 4 días
      { card_slug: 'bea', created_at: d('2027-01-01'), sent_at: null },
      { card_slug: 'bea', created_at: d('2027-01-15'), sent_at: null },        // 2º a los 14 días
      { card_slug: 'carlos', created_at: d('2027-01-18'), sent_at: d('2027-01-18') }, // aún dentro de los 7
      { card_slug: 'demo-pintor', created_at: d('2027-01-01'), sent_at: d('2027-01-01') },
      { card_slug: 'yo', created_at: d('2027-01-01'), sent_at: d('2027-01-01') },
    ];
    expect(computeKitFunnel(cards, quotes, { now, founders: ['founder@x.es'] })).toEqual({
      altas: 5, primer_creado: 3, primer_enviado: 2, segundo_7d: 1, segundo_pendientes: 1,
    });
  });

  it('sin datos, todo a cero', () => {
    expect(computeKitFunnel([], [], { now, founders: [] })).toMatchObject({ altas: 0, primer_creado: 0, primer_enviado: 0, segundo_7d: 0 });
  });
});
