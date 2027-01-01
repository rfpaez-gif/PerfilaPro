'use strict';

// Límite diario de IA por tarjeta, guardado en la base (migración 059): no
// depende de la IP ni de qué servidor atienda. Si la base no contesta, no se
// llama a la IA: el presupuesto se hace a mano.

const MAX = { borrador: 20, foto: 40 };

const TEXTO = {
  es: 'Has llegado al límite de hoy para la ayuda con IA. Puedes seguir a mano; mañana vuelve a estar disponible.',
  ca: 'Has arribat al límit d’avui per a l’ajuda amb IA. Pots continuar a mà; demà torna a estar disponible.',
};

async function useAi(db, slug, tipo) {
  const { data, error } = await db.rpc('ai_use', { p_slug: slug, p_tipo: tipo, p_max: MAX[tipo] });
  if (error) { console.error('ai-limit:', error.message); return false; }
  return data === true;
}

module.exports = { MAX, TEXTO, useAi };
