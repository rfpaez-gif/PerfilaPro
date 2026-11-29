import { describe, it, expect } from 'vitest';
const KIT = require('../netlify/functions/lib/kit.js');

const NOW = new Date('2026-11-29T10:00:00Z');

describe('kitStatus', () => {
  it('sin Kit: 5 gratis, se van gastando', () => {
    expect(KIT.kitStatus({ kit_free_used: 0 }, NOW)).toMatchObject({ active: false, free_left: 5, can_create: true });
    expect(KIT.kitStatus({ kit_free_used: 4 }, NOW)).toMatchObject({ free_left: 1, can_create: true });
    expect(KIT.kitStatus({ kit_free_used: 5 }, NOW)).toMatchObject({ free_left: 0, can_create: false });
    expect(KIT.kitStatus({ kit_free_used: 9 }, NOW).free_left).toBe(0);
    expect(KIT.kitStatus({}, NOW).can_create).toBe(true);
  });
  it('con Kit vigente: ilimitado aunque haya gastado los gratis', () => {
    const s = KIT.kitStatus({ kit_free_used: 5, kit_until: '2027-01-01', kit_source: 'manual' }, NOW);
    expect(s).toMatchObject({ active: true, source: 'manual', can_create: true, free_left: null, unlimited: false });
  });
  it('Kit caducado vuelve a la cuota gratis', () => {
    expect(KIT.kitStatus({ kit_free_used: 5, kit_until: '2026-01-01', kit_source: 'manual' }, NOW).can_create).toBe(false);
  });
  it('tarjeta de prueba: ilimitada', () => {
    const s = KIT.kitStatus({ kit_free_used: 50, kit_until: KIT.PRUEBA_UNTIL, kit_source: 'prueba' }, NOW);
    expect(s).toMatchObject({ active: true, unlimited: true, can_create: true });
  });
});

describe('kitPatch', () => {
  it('prueba, quitar y meses', () => {
    expect(KIT.kitPatch({}, { mode: 'prueba' }, NOW)).toEqual({ kit_until: KIT.PRUEBA_UNTIL, kit_source: 'prueba' });
    expect(KIT.kitPatch({}, { mode: 'quitar' }, NOW)).toEqual({ kit_until: null, kit_source: null });
    expect(KIT.kitPatch({}, { mode: 'meses', months: 2 }, NOW)).toEqual({ kit_until: '2027-01-29T10:00:00.000Z', kit_source: 'manual' });
  });
  it('meses se suman al final del Kit vigente, no desde hoy', () => {
    const p = KIT.kitPatch({ kit_until: '2027-01-15T00:00:00Z', kit_source: 'manual' }, { mode: 'meses', months: 1 }, NOW);
    expect(p.kit_until).toBe('2027-02-15T00:00:00.000Z');
    const fromPrueba = KIT.kitPatch({ kit_until: KIT.PRUEBA_UNTIL, kit_source: 'prueba' }, { mode: 'meses', months: 1 }, NOW);
    expect(fromPrueba.kit_until).toBe('2026-12-29T10:00:00.000Z');
  });
  it('rechaza modos y meses raros', () => {
    expect(KIT.kitPatch({}, { mode: 'gratis' }, NOW)).toBe(null);
    expect(KIT.kitPatch({}, { mode: 'meses', months: 0 }, NOW)).toBe(null);
    expect(KIT.kitPatch({}, { mode: 'meses', months: 99 }, NOW)).toBe(null);
  });
});
