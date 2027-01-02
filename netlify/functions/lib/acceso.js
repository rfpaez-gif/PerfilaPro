'use strict';

// Entrar en PerfilaPro (migración 062). El aparato guarda una sesión larga en
// una cookie que la página no puede leer. Esa sesión solo sirve para pedir el
// edit_token de siempre, así que el resto de funciones no cambia.

const crypto = require('crypto');
const { buildEmailLayout, COLORS } = require('./email-layout');

const COOKIE = 'pp_sesion';
const SESION_MS = 180 * 864e5;
const CODIGO_MS = 10 * 60 * 1000;
const MAX_INTENTOS = 5;      // por código
const MAX_CODIGOS_DIA = 8;   // por email
const MAX_CORREOS_DIA = 60;  // entre todos

const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
// Con la clave del servidor: un código de 6 cifras no se puede sacar de la base.
const hmac = s => crypto.createHmac('sha256', process.env.SUPABASE_SERVICE_KEY || '').update(String(s)).digest('hex');

// «%», «*» y «\» tienen un sentido especial al buscar: no se admiten.
function emailLimpio(v) {
  const e = String(v || '').trim().toLowerCase();
  return e.length <= 200 && /^[^\s@%*\\,()"]+@[^\s@%*\\,()"]+\.[^\s@%*\\,()"]+$/.test(e) ? e : null;
}
const claveDe = email => hmac('email:' + email);
const huellaCodigo = (email, codigo) => hmac('codigo:' + email + ':' + codigo);
const nuevoCodigo = () => String(crypto.randomInt(0, 1e6)).padStart(6, '0');

function leerCookie(event) {
  const h = (event && event.headers) || {};
  const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([0-9a-f]{64})(?:;|$)').exec(h.cookie || h.Cookie || '');
  return m ? m[1] : null;
}
function ponerCookie(valor) {
  const edad = valor ? Math.floor(SESION_MS / 1000) : 0;
  return `${COOKIE}=${valor || ''}; Path=/api/acceso; Max-Age=${edad}; HttpOnly; Secure; SameSite=Strict`;
}

const T = {
  es: { asunto: c => `${c} es tu código para entrar en PerfilaPro`, titulo: 'Tu código para entrar', texto: 'Escríbelo en la pantalla donde lo has pedido. Vale durante 10 minutos.', pie: 'Si no lo has pedido tú, no hagas nada: sin el código nadie puede entrar. No se lo des a nadie.' },
  ca: { asunto: c => `${c} és el teu codi per entrar a PerfilaPro`, titulo: 'El teu codi per entrar', texto: 'Escriu-lo a la pantalla on l’has demanat. Val durant 10 minuts.', pie: 'Si no l’has demanat tu, no facis res: sense el codi ningú pot entrar. No el donis a ningú.' },
};
function correoCodigo({ codigo, idioma, siteUrl }) {
  const lang = idioma === 'ca' ? 'ca' : 'es', t = T[lang];
  const bodyHtml = `
    <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:${COLORS.ink}">${t.texto}</p>
    <p style="margin:0 0 22px;font-size:36px;font-weight:700;letter-spacing:8px;color:${COLORS.ink}">${codigo}</p>
    <p style="margin:0;font-size:13px;line-height:1.5;color:${COLORS.inkSoft}">${t.pie}</p>`;
  return { subject: t.asunto(codigo), html: buildEmailLayout({ preheader: t.texto, title: t.titulo, bodyHtml, siteUrl, idioma: lang }) };
}

module.exports = { COOKIE, SESION_MS, CODIGO_MS, MAX_INTENTOS, MAX_CODIGOS_DIA, MAX_CORREOS_DIA, sha, emailLimpio, claveDe, huellaCodigo, nuevoCodigo, leerCookie, ponerCookie, correoCodigo };
