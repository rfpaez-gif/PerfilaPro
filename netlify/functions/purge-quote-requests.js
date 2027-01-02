// Job programado diario: borra las peticiones de presupuesto (y sus
// fotos) con más de 60 días, y las de cuentas que se han dado de baja.
//
// Minimización RGPD: la petición sirve para que el autónomo conteste.
// Pasado ese plazo no hay motivo para guardar datos ni fotos del cliente
// (fotos que pueden mostrar el interior de su casa). Ver migración 051.
//
// Schedule: diario a las 03:30 UTC (netlify.toml), tras purge-deleted.

const { createClient } = require('@supabase/supabase-js');
const Q = require('./lib/quote-requests');
const QT = require('./lib/quotes');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const BATCH = 500;

async function purgeRows(db, rows) {
  if (!rows || !rows.length) return { purged: 0, errors: 0 };
  const paths = rows.flatMap(r => Array.isArray(r.fotos) ? r.fotos : []);
  let errors = 0;
  if (paths.length) {
    const { error } = await db.storage.from(Q.BUCKET).remove(paths);
    if (error) { console.error('purge-quote-requests: fotos:', error.message); errors++; }
  }
  const { error: delErr } = await db.from('quote_requests').delete().in('id', rows.map(r => r.id));
  if (delErr) { console.error('purge-quote-requests: filas:', delErr.message); return { purged: 0, errors: errors + 1 }; }
  return { purged: rows.length, errors };
}

async function purge(db, { now = new Date() } = {}) {
  let purged = 0, errors = 0;

  // 1) Caducadas: más de 60 días.
  const { data: old, error: oldErr } = await db
    .from('quote_requests')
    .select('id, fotos')
    .lt('created_at', Q.retentionCutoff(now))
    .limit(BATCH);
  if (oldErr) { console.error('purge-quote-requests: consulta caducadas:', oldErr.message); errors++; }
  else { const r = await purgeRows(db, old); purged += r.purged; errors += r.errors; }

  // 2) De cuentas dadas de baja (soft-delete): los datos de sus clientes
  //    se van ya, sin esperar al hard-delete de purge-deleted.
  const { data: gone, error: goneErr } = await db.from('cards').select('slug').not('deleted_at', 'is', null);
  if (goneErr) { console.error('purge-quote-requests: consulta bajas:', goneErr.message); errors++; }
  else if (gone && gone.length) {
    const { data: rows, error } = await db.from('quote_requests').select('id, fotos').in('card_slug', gone.map(c => c.slug)).limit(BATCH);
    if (error) { console.error('purge-quote-requests: consulta peticiones de bajas:', error.message); errors++; }
    else { const r = await purgeRows(db, rows); purged += r.purged; errors += r.errors; }
  }

  // 3) Presupuestos y facturas proforma (lib/quotes, WORK_RETENTION_YEARS).
  //    Todo lo que no es un trabajo se va a los 365 días; los trabajos, cuando
  //    Hacienda ya no puede revisarlos. Los perfiles de ejemplo no caducan: los
  //    enlaza la portada. Un trabajo exige las dos fechas, para que una «fecha
  //    del trabajo» mal escrita (2006) no lo borre esa misma noche.
  let quotesPurged = 0;
  const dayCut = QT.retentionCutoff(now), workCut = QT.workCutoff(now);
  const del = () => db.from('quotes').delete().not('card_slug', 'like', 'demo-%').lt('created_at', dayCut);
  const passes = [
    ['presupuestos sin aceptar', () => del().eq('tipo', 'presupuesto').neq('estado', 'aceptado').neq('estado', 'anulado')],
    ['proformas sin enviar', () => del().eq('tipo', 'nota').eq('estado', 'borrador')],
    ['presupuestos anulados sin aceptar', () => del().eq('tipo', 'presupuesto').eq('estado', 'anulado').neq('estado_previo', 'aceptado')],
    ['presupuestos aceptados y anulados', () => del().eq('tipo', 'presupuesto').eq('estado', 'anulado').eq('estado_previo', 'aceptado').lt('responded_at', workCut)],
    ['presupuestos aceptados', () => del().eq('tipo', 'presupuesto').eq('estado', 'aceptado').lt('responded_at', workCut)],
    ['proformas enviadas', () => del().eq('tipo', 'nota').neq('estado', 'borrador').lt('fecha_trabajo', workCut)],
  ];
  for (const [what, run] of passes) {
    const { data, error } = await run().select('id');
    if (error) { console.error(`purge-quote-requests: ${what}:`, error.message); errors++; }
    else quotesPurged += (data || []).length;
  }
  // Contadores diarios: solo hace falta el día en curso. ai_calls no se borra
  // aquí: de ahí salen el gasto y los usos gratis.
  for (const t of ['ai_usage', 'contadores']) {
    const { error } = await db.from(t).delete().lt('dia', new Date(now.getTime() - 7 * 864e5).toISOString().slice(0, 10));
    if (error) { console.error(`purge-quote-requests: ${t}:`, error.message); errors++; }
  }
  // Sesiones y códigos de entrada caducados (062).
  for (const t of ['card_sessions', 'login_codes']) {
    const { error } = await db.from(t).delete().lt('caduca', now.toISOString());
    if (error) { console.error(`purge-quote-requests: ${t}:`, error.message); errors++; }
  }
  if (gone && gone.length) {
    const { data: goneQ, error: goneQErr } = await db.from('quotes').delete().in('card_slug', gone.map(c => c.slug)).select('id');
    if (goneQErr) { console.error('purge-quote-requests: presupuestos de bajas:', goneQErr.message); errors++; }
    else quotesPurged += (goneQ || []).length;
  }

  console.log(`purge-quote-requests: ${purged} peticiones y ${quotesPurged} presupuestos borrados, ${errors} errores`);
  return { purged, quotes_purged: quotesPurged, errors };
}

function makeHandler(db) {
  return async () => {
    const result = await purge(db);
    return { statusCode: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) };
  };
}

exports.handler = makeHandler(supabase);
exports.makeHandler = makeHandler;
exports.purge = purge;
