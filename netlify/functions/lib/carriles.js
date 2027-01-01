'use strict';

// PerfilaPro se queda en presupuestos, proformas y mini web. Clubes, equipos,
// agentes, directorio, planes de tarjeta y experimentos están apagados: el
// código y los datos siguen, pero nadie entra. `CARRILES_ANTIGUOS=1` los
// devuelve; las páginas sueltas, además, quitando su bloque de netlify.toml.
//
// stripe-webhook NO pasa por aquí: si llega un cobro antiguo, hay que apuntarlo.

const encendidos = () => process.env.CARRILES_ANTIGUOS === '1';

// { pagina: true } para lo que se abre en el navegador: lleva a la portada.
// { cron: true } para las programadas: no hacen nada.
function apagado(handler, { pagina = false, cron = false } = {}) {
  return async (event, context) => {
    if (encendidos()) return handler(event, context);
    if (cron) return { statusCode: 200, body: 'apagado' };
    if (pagina) {
      const lang = /^\/ca(\/|$)/.test(event?.path || '') ? 'ca' : 'es';
      return { statusCode: 302, headers: { Location: `/${lang}/`, 'Cache-Control': 'no-store' }, body: '' };
    }
    return {
      statusCode: 410,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: JSON.stringify({ error: 'Funcionalidad no disponible' }),
    };
  };
}

module.exports = { apagado, encendidos };
