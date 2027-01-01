// Copias de la base para el founder (contraseña + TOTP).
//   GET /api/backup-download           → lista
//   GET /api/backup-download?f=<name>  → archivo cifrado
// El archivo solo se abre con BACKUP_PASSPHRASE (scripts/restaurar-copia.js).

const { checkAdminAuth, unauthorizedResponse } = require('./admin-auth');
const B = require('./lib/backup');

const json = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' }, body: JSON.stringify(body) });

function makeHandler({ getStore }) {
  return async (event) => {
    if (event.httpMethod !== 'GET') return json(405, { error: 'Método no permitido' });
    const auth = checkAdminAuth(event, { requireTotp: true });
    if (!auth.authorized) return unauthorizedResponse(auth.blocked);
    const store = getStore();
    const f = (event.queryStringParameters || {}).f;
    if (!f) {
      const { blobs } = await store.list();
      return json(200, { copias: blobs.map(b => b.key).filter(k => B.NAME_RE.test(k)).sort().reverse() });
    }
    if (!B.NAME_RE.test(f)) return json(400, { error: 'Archivo inválido' });
    const data = await store.get(f, { type: 'arrayBuffer' });
    if (!data) return json(404, { error: 'Esa copia ya no está' });
    const buf = Buffer.from(data);
    // Netlify no deja responder más de 6 MB (en base64, unos 4,4).
    if (buf.length > 4.4 * 1024 * 1024) return json(413, { error: 'La copia pesa demasiado para descargarla desde aquí' });
    return {
      statusCode: 200, isBase64Encoded: true, body: buf.toString('base64'),
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${f}"`, 'Cache-Control': 'private, no-store' },
    };
  };
}

exports.makeHandler = makeHandler;
exports.handler = async (event) => {
  const { getStore, connectLambda } = require('@netlify/blobs');
  if (event && event.blobs) connectLambda(event);
  return makeHandler({ getStore: () => getStore({ name: B.STORE, consistency: 'strong' }) })(event);
};
