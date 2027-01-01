// Gasto de la IA e interruptor, para el founder (contraseña + TOTP).
//   GET  /api/ai-control              → gasto, topes y si está encendida
//   POST /api/ai-control {encendida}  → la enciende o la apaga, al momento
// El interruptor es la fila 'ia_apagada' de settings; la mira ai_reserve
// (migración 061) antes de cada llamada.

const { createClient } = require('@supabase/supabase-js');
const { checkAdminAuth, unauthorizedResponse } = require('./admin-auth');
const { isAiConfigured } = require('./lib/quote-ai');
const { LIMITES } = require('./lib/ai-limit');

const json = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' }, body: JSON.stringify(body) });

function makeHandler(db) {
  async function resumen() {
    const { data, error } = await db.rpc('ai_resumen');
    if (error) { console.error('ai-control:', error.message); return json(500, { error: 'No se ha podido leer el gasto' }); }
    return json(200, { ...data, limites: LIMITES, configurada: isAiConfigured() });
  }
  return async (event) => {
    if (!['GET', 'POST'].includes(event.httpMethod)) return json(405, { error: 'Método no permitido' });
    const auth = checkAdminAuth(event, { requireTotp: true });
    if (!auth.authorized) return unauthorizedResponse(auth.blocked);
    if (event.httpMethod === 'POST') {
      let body;
      try { body = JSON.parse(event.body || '{}'); } catch { return json(400, { error: 'JSON inválido' }); }
      if (typeof body.encendida !== 'boolean') return json(400, { error: 'Parámetros inválidos' });
      const value = body.encendida ? '0' : '1';
      const { error } = await db.from('settings').upsert([{ key: 'ia_apagada', value }], { onConflict: 'key' });
      if (error) return json(500, { error: 'No se ha podido cambiar' });
      const ip = ((event.headers || {})['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
      const { error: logErr } = await db.from('admin_audit_log').insert({ action: body.encendida ? 'ia_encender' : 'ia_apagar', entity_slug: 'ia', field: 'ia_apagada', new_value: value, ip });
      if (logErr) console.error('ai-control: audit:', logErr.message);
    }
    return resumen();
  };
}

exports.handler = makeHandler(createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY));
exports.makeHandler = makeHandler;
