'use strict';

// URL base de los enlaces. En una vista previa de Netlify (deploy-preview-N)
// los enlaces se quedan en ella: si no, el alta y los presupuestos de prueba
// saltan a perfilapro.es, que lleva otra versión. Solo se acepta ese host
// exacto; cualquier otro Host se ignora.
const PREVIEW = /^deploy-preview-\d+--perfilapro\.netlify\.app$/;

function siteUrlFor(event) {
  const h = (event && event.headers) || {};
  const host = String(h.host || h.Host || '').toLowerCase();
  if (PREVIEW.test(host)) return `https://${host}`;
  return process.env.SITE_URL || process.env.URL || 'https://perfilapro.es';
}

module.exports = { siteUrlFor };
