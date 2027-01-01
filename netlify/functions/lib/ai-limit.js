'use strict';

// Límites y gasto de la IA (migración 061). Cada llamada pide permiso antes,
// reservando lo máximo que puede costar, y al acabar apunta lo que ha costado
// de verdad. Si la base no contesta, no se llama a la IA: se sigue a mano.
//
// Un uso = una llamada: un dictado (con sus fotos) o una foto de materiales.
// Lo que la IA no llega a atender no gasta uso.

const { founderEmails } = require('./founder');
const { CONTACT_EMAIL } = require('./kit');

const LIMITES = { pago_dia: 15, pago_mes: 100, gratis_total: 15, eur_dia: 1, eur_mes: 20, eur_gratis_mes: 5 };

// Dólares por millón de tokens [entrada, salida]. Se cuenta 1 $ = 1 €, sin IVA.
const PRECIOS = { 'claude-haiku-5-5': [0.10, 0.50], 'claude-haiku-4-5': [1, 5], 'claude-sonnet-5-6': [2, 10] };
const SIN_PRECIO = [10, 50]; // un modelo que no está en la lista se cuenta como el más caro
const coste = (modelo, entrada, salida) => {
  const [e, s] = PRECIOS[modelo] || SIN_PRECIO;
  return (entrada * e + salida * s) / 1e6;
};
// Lo más que puede costar: instrucciones y texto, fotos grandes y respuesta entera.
const MAX_SALIDA = { borrador: 6000, foto: 8000 };
const costeMaximo = (modelo, tipo, fotos) => coste(modelo, 6000 + fotos * 6000, MAX_SALIDA[tipo]);

const TEXTO = {
  es: {
    dia: 'Has llegado a los 15 usos de la ayuda con IA de hoy. Sigue a mano; mañana vuelve a estar disponible.',
    mes: 'Has llegado a los 100 usos de la ayuda con IA de este mes. Sigue a mano; el mes que viene vuelve a estar disponible.',
    gratis: 'Has gastado los 15 usos gratis de la ayuda con IA. Puedes seguir a mano.',
    otro: 'La ayuda con IA no está disponible ahora. Puedes seguir a mano.',
  },
  ca: {
    dia: 'Has arribat als 15 usos de l’ajuda amb IA d’avui. Continua a mà; demà torna a estar disponible.',
    mes: 'Has arribat als 100 usos de l’ajuda amb IA d’aquest mes. Continua a mà; el mes que ve torna a estar disponible.',
    gratis: 'Has gastat els 15 usos gratuïts de l’ajuda amb IA. Pots continuar a mà.',
    otro: 'L’ajuda amb IA no està disponible ara. Pots continuar a mà.',
  },
};
const texto = (motivo, lang) => { const t = TEXTO[lang === 'ca' ? 'ca' : 'es']; return t[motivo] || t.otro; };

const QUE = { dia: 'de hoy', mes: 'de este mes', gratis: 'de este mes para las cuentas gratis' };
const eur = n => `${Number(n).toFixed(2).replace('.', ',')} €`;
function buildAviso(a) {
  const corte = a.nivel === 100;
  return {
    subject: corte ? `IA parada: se ha llegado al tope ${QUE[a.que]}` : `IA: gastado el 70 % del tope ${QUE[a.que]}`,
    html: `<p>Gasto en IA ${QUE[a.que]}: ${eur(a.gasto)} de ${eur(a.tope)}.</p>`
      + (corte ? '<p>La IA se ha parado. La app sigue funcionando a mano. Vuelve sola cuando empiece el siguiente periodo.</p>' : '<p>Al llegar al 100 % se para sola y la app sigue a mano.</p>')
      + '<p>Puedes ver el gasto o apagar la IA en el panel de administración.</p>',
  };
}

// Aviso a Rafa. Si el correo falla, se olvida que se mandó para repetirlo.
async function avisar(db, emailClient, avisos) {
  for (const a of avisos || []) {
    try {
      if (!emailClient) throw new Error('sin correo configurado');
      const to = founderEmails();
      const r = await emailClient.emails.send({ from: 'PerfilaPro <hola@perfilapro.es>', to: to.length ? to : [CONTACT_EMAIL], ...buildAviso(a) });
      if (r && r.error) throw new Error(r.error.message);
    } catch (err) {
      console.error('ai-limit: aviso:', err.message);
      await db.from('ai_avisos').delete().eq('clave', a.clave).then(() => {}, () => {});
    }
  }
}

// Llama a la IA si hay permiso. `run` devuelve su resultado con `uso`
// ({modelo, entrada, salida}) si la IA ha contestado, o `sin_coste` si no ha
// llegado a atender. Sin ninguno de los dos (se ha cortado a medias) queda
// apuntado el máximo reservado.
async function conPermiso({ db, emailClient, slug, tipo, fotos = 0, modelo, lang }, run) {
  let permiso;
  try {
    const { data, error } = await db.rpc('ai_reserve', { p_slug: slug, p_tipo: tipo, p_fotos: fotos, p_eur: costeMaximo(modelo, tipo, fotos), p_lim: LIMITES });
    if (error) throw new Error(error.message);
    permiso = data || {};
  } catch (err) {
    console.error('ai-limit:', err.message);
    permiso = { ok: false, motivo: 'error' };
  }
  const aviso = avisar(db, emailClient, permiso.avisos);
  if (permiso.ok !== true) {
    await aviso;
    return { ok: false, reason: 'limit', motivo: permiso.motivo, texto: texto(permiso.motivo, lang) };
  }
  const { uso, sin_coste: sinCoste, ...res } = await run();
  const fin = sinCoste ? { estado: 'sin_coste', eur: 0 }
    : uso ? { estado: 'hecha', eur: coste(uso.modelo, uso.entrada, uso.salida), tokens_in: uso.entrada, tokens_out: uso.salida, modelo: uso.modelo } : null;
  if (fin) {
    const { error } = await db.from('ai_calls').update(fin).eq('id', permiso.id);
    if (error) console.error('ai-limit: gasto sin ajustar:', error.message);
  }
  await aviso;
  return res;
}

// Para no ofrecer la IA cuando el founder la ha apagado.
async function apagada(db) {
  try {
    const { data } = await db.from('settings').select('value').eq('key', 'ia_apagada').maybeSingle();
    return !!data && data.value === '1';
  } catch (_) { return false; }
}

// Uso de una respuesta de la API.
const usoDe = (modelo, res) => {
  const u = (res && res.usage) || {};
  return { modelo, entrada: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), salida: u.output_tokens || 0 };
};
// La API ha rechazado la llamada: no se cobra. Un corte de red o un tiempo
// agotado sí se puede haber cobrado.
const rechazada = err => typeof (err && err.status) === 'number';

module.exports = { LIMITES, PRECIOS, coste, costeMaximo, texto, buildAviso, avisar, conPermiso, apagada, usoDe, rechazada };
