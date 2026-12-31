import { describe, it, expect } from 'vitest';
const { siteUrlFor } = require('../netlify/functions/lib/site-url.js');

describe('siteUrlFor', () => {
  const real = siteUrlFor({ headers: {} });
  it('la vista previa se queda en la vista previa', () => {
    expect(siteUrlFor({ headers: { host: 'deploy-preview-204--perfilapro.netlify.app' } })).toBe('https://deploy-preview-204--perfilapro.netlify.app');
  });
  it('cualquier otro host se ignora (no se puede falsear el enlace de un email)', () => {
    for (const host of ['perfilapro.es', 'malo.com', 'deploy-preview-1--perfilapro.netlify.app.malo.com', 'deploy-preview-1--otro.netlify.app', 'x@deploy-preview-1--perfilapro.netlify.app']) {
      expect(siteUrlFor({ headers: { host } })).toBe(real);
    }
    expect(siteUrlFor(undefined)).toBe(real);
  });
});
