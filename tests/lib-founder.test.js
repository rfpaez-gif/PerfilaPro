import { describe, it, expect, afterEach } from 'vitest';
import { founderEmails, isFounderEmail } from '../netlify/functions/lib/founder.js';

describe('lib/founder', () => {
  afterEach(() => { delete process.env.FOUNDER_REPORT_EMAIL; });

  it('sin la env var no hay emails del founder', () => {
    expect(founderEmails()).toEqual([]);
    expect(isFounderEmail('yo@example.com')).toBe(false);
  });

  it('lee la lista en minúsculas y sin espacios, descartando basura', () => {
    process.env.FOUNDER_REPORT_EMAIL = ' Yo@Example.com , hola@perfilapro.es,, no-es-email ';
    expect(founderEmails()).toEqual(['yo@example.com', 'hola@perfilapro.es']);
  });

  it('compara sin mayúsculas ni espacios a los lados', () => {
    process.env.FOUNDER_REPORT_EMAIL = 'yo@example.com';
    expect(isFounderEmail('  YO@Example.COM ')).toBe(true);
    expect(isFounderEmail('otro@example.com')).toBe(false);
    expect(isFounderEmail(null)).toBe(false);
  });
});
