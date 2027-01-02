// Copia diaria de la base, cifrada. Cada madrugada pide a la base todas las
// filas en una sola lectura (backup_export, migración 060), comprueba que han
// llegado todas, cifra la copia y la guarda en Netlify Blobs: otra empresa
// que la de la base. Se guardan 30 días. Nunca pasa por GitHub.
//
// Env: BACKUP_PASSPHRASE (20 caracteres o más; la crea y la guarda el
// founder). Sin ella no se hace copia y se avisa por email.
// Descargar: botón «Copias» de admin.html (backup-download.js).
// Restaurar: scripts/restaurar-copia.js.
// No incluye las fotos de los buckets ni los secretos de Netlify.
// Schedule: 02:20 UTC (netlify.toml).

const { createClient } = require('@supabase/supabase-js');
const { Resend } = require('resend');
const { founderEmails } = require('./lib/founder');
const { isTestEnv } = require('./lib/entorno');
const B = require('./lib/backup');

async function runBackup({ db, store, pass, now = new Date(), espera = 2000 }) {
  const { data, error } = await db.rpc('backup_export');
  if (error) throw new Error(`La base no ha dado la copia: ${error.message}`);
  const info = B.check(data);
  const sealed = B.seal(data, pass);
  const name = B.keyName(now);
  await store.set(name, sealed, { metadata: { creada: data.creada, ...info } });

  // Se lee lo guardado y se abre: una copia que no se abre no es una copia.
  // Puede tardar unos segundos en aparecer: se reintenta antes de dar error.
  let back = null;
  for (let i = 0; i < 4 && !back; i++) {
    if (i) await new Promise(r => setTimeout(r, espera));
    back = await store.get(name, { type: 'arrayBuffer' });
  }
  if (!back) throw new Error('La copia se ha guardado, pero no se ha podido releer');
  B.check(B.open(Buffer.from(back), pass));

  const cut = B.keyName(now.getTime() - B.KEEP_DAYS * 864e5);
  const { blobs } = await store.list();
  const old = blobs.map(b => b.key).filter(k => B.NAME_RE.test(k) && k < cut);
  for (const k of old) await store.delete(k);
  return { name, bytes: sealed.length, borradas: old.length, ...info };
}

async function notify(emailClient, to, message) {
  if (!emailClient || !to.length) return;
  await emailClient.emails.send({
    from: 'PerfilaPro <hola@perfilapro.es>', to,
    subject: 'La copia diaria de PerfilaPro ha fallado',
    html: `<p>La copia de la base de hoy no se ha hecho.</p><p>Motivo: ${String(message).replace(/[&<>]/g, '')}</p><p>Las copias anteriores siguen guardadas.</p>`,
  });
}

function makeHandler({ db, getStore, emailClient, env = process.env }) {
  return async () => {
    if (isTestEnv(env)) return { statusCode: 200, body: 'Entorno de pruebas: sin copia' };
    try {
      const r = await runBackup({ db, store: getStore(), pass: env.BACKUP_PASSPHRASE });
      console.log('backup-db:', JSON.stringify(r));
      return { statusCode: 200, body: 'ok' };
    } catch (err) {
      console.error('backup-db:', err.message);
      await notify(emailClient, founderEmails(), err.message).catch(e => console.error('backup-db: aviso:', e.message));
      return { statusCode: 500, body: 'error' };
    }
  };
}

exports.runBackup = runBackup;
exports.makeHandler = makeHandler;
exports.handler = async (event) => {
  return makeHandler({
    db: createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY),
    getStore: () => B.almacen(event),
    emailClient: process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null,
  })(event);
};
