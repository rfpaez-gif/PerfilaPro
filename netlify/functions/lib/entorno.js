'use strict';

// Qué es producción. Las pruebas y los enlaces de prueba no pueden usarla.
// (La referencia del proyecto sale en las direcciones de las fotos públicas:
// no es un secreto.)
const PROD_REF = 'keurfqxfhbvchvmtegni';

const isProdUrl = url => String(url || '').includes(PROD_REF);

// Entorno de pruebas: cualquier Supabase que no sea el de producción.
const isTestEnv = (env = process.env) => !isProdUrl(env.SUPABASE_URL);

// Lo que impide publicar un enlace de prueba. [] = se puede.
function previewProblems(env) {
  const out = [];
  if (!env.SUPABASE_URL) out.push('falta SUPABASE_URL');
  else if (isProdUrl(env.SUPABASE_URL)) out.push('SUPABASE_URL es la base de producción');
  // La clave lleva dentro el proyecto al que pertenece.
  const body = String(env.SUPABASE_SERVICE_KEY || '').split('.')[1];
  if (!env.SUPABASE_SERVICE_KEY) out.push('falta SUPABASE_SERVICE_KEY');
  else if (body && Buffer.from(body, 'base64url').toString('utf8').includes(PROD_REF)) out.push('SUPABASE_SERVICE_KEY es la de producción');
  if (/^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY || '')) out.push('STRIPE_SECRET_KEY es la real');
  return out;
}

module.exports = { PROD_REF, isProdUrl, isTestEnv, previewProblems };
