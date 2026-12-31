'use strict';

// Kit del Autónomo · Fase 2a · borrador de presupuesto con IA.
//
// Lee la petición del cliente (texto + hasta 4 fotos) y propone líneas con
// precio. Es un BORRADOR: todos los precios vuelven marcados como
// estimados y el autónomo los revisa antes de enviar nada. Si la IA no
// está configurada, tarda demasiado o se niega, el llamador sigue con un
// borrador vacío: el presupuesto nunca depende de la IA.
//
// Modelo: Claude Haiku 5.5 por coste (≈0,1 céntimos por presupuesto con
// 4 fotos), cambiable con QUOTE_AI_MODEL. Clave: ANTHROPIC_API_KEY.

const { sanitizePartidas, TIPOS, UNIDADES } = require('./quotes');

const DEFAULT_MODEL = 'claude-haiku-5-5';
// Netlify corta las funciones síncronas a los 10 s: dejamos margen para
// descargar las fotos y guardar. Si la IA no llega, borrador vacío.
const TIMEOUT_MS = 7500;
const MAX_IMAGES = 4;
const MEDIA_BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

function isAiConfigured() {
  return !!process.env.ANTHROPIC_API_KEY;
}

function aiModel() {
  return process.env.QUOTE_AI_MODEL || DEFAULT_MODEL;
}

// Salida estructurada: el modelo solo puede devolver este JSON.
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['titulo', 'partidas', 'dudas'],
  properties: {
    titulo: { type: 'string', description: 'Título corto del trabajo, máx. 8 palabras' },
    partidas: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['concepto', 'tipo', 'cantidad', 'unidad', 'precio'],
        properties: {
          concepto: { type: 'string' },
          tipo: { type: 'string', enum: TIPOS },
          cantidad: { type: 'number' },
          unidad: { type: 'string', enum: UNIDADES },
          precio: { type: 'number', description: 'Precio unitario en euros, SIN IVA' },
        },
      },
    },
    dudas: {
      type: 'array',
      items: { type: 'string' },
      description: 'Hasta 3 preguntas cortas que el profesional debería hacer al cliente antes de cerrar el precio',
    },
  },
};

function systemPrompt({ oficio, zona, idioma, tipo }) {
  const lang = idioma === 'ca' ? 'catalán' : 'español';
  if (tipo === 'nota') {
    return [
      `Ayudas a un profesional autónomo en España${oficio ? ` (${oficio})` : ''}${zona ? `, que trabaja en ${zona}` : ''}, a preparar la nota de un trabajo que YA HA HECHO, a partir de lo que él mismo cuenta y, a veces, fotos.`,
      'Propón las líneas que cobraría por lo hecho: materiales con su cantidad, mano de obra en horas y desplazamiento si el trabajo es a domicilio.',
      'Si él indica un precio, una cantidad o unas horas, respétalos tal cual. Los precios van SIN IVA: si dice que un precio lleva el IVA incluido, descuéntalo al 21 %. En lo que no indique, usa precios unitarios orientativos de mercado en España, en euros.',
      'No añadas trabajos que no haya mencionado ni que las fotos no justifiquen. Describe lo hecho como trabajo terminado («Cambio de grifo», «Instalación de enchufe»), nunca como propuesta.',
      'Deja «dudas» siempre vacío. Si lo enviado no tiene que ver con un trabajo de este oficio, devuelve las partidas vacías.',
      `Escribe los conceptos y el título en ${lang}, con palabras sencillas, como los escribiría el propio profesional.`,
    ].join('\n');
  }
  return [
    `Ayudas a un profesional autónomo en España${oficio ? ` (${oficio})` : ''}${zona ? `, que trabaja en ${zona}` : ''}, a preparar el borrador de un presupuesto a partir de lo que le ha enviado un cliente: una descripción y, a veces, fotos.`,
    'Propón las líneas que ese profesional cobraría por este trabajo: materiales con su cantidad, mano de obra en horas y desplazamiento si el trabajo es a domicilio.',
    'Usa precios unitarios orientativos de mercado en España, en euros y SIN IVA. Redondea a precios que un profesional pondría (por ejemplo 38, 62,50, 15).',
    'No añadas trabajos que el cliente no haya pedido ni que las fotos no justifiquen. Si falta información para saber el alcance, haz una propuesta prudente y apunta en «dudas» lo que el profesional debería preguntar.',
    'Si lo enviado no tiene que ver con un trabajo de este oficio, devuelve las partidas vacías y explícalo en una duda.',
    `Escribe los conceptos, el título y las dudas en ${lang}, con palabras sencillas, como las escribiría el propio profesional.`,
  ].join('\n');
}

function userText({ texto, urgencia, direccion, tipo }) {
  const parts = [];
  if (tipo === 'nota') parts.push(texto ? `Lo que cuenta el profesional: «${texto}»` : 'El profesional no ha escrito descripción; básate en las fotos.');
  else parts.push(texto ? `Lo que pide el cliente: «${texto}»` : 'El cliente no ha escrito descripción; básate en las fotos.');
  if (urgencia === 'urgente') parts.push('El cliente dice que es urgente.');
  if (direccion) parts.push('Es un trabajo a domicilio.');
  return parts.join('\n');
}

// Descarga las fotos del bucket privado y las prepara como bloques de imagen.
async function loadImages(db, bucket, paths) {
  const out = [];
  for (const path of (paths || []).slice(0, MAX_IMAGES)) {
    try {
      const { data, error } = await db.storage.from(bucket).download(path);
      if (error || !data) continue;
      const buf = Buffer.from(await data.arrayBuffer());
      const ext = String(path).split('.').pop().toLowerCase();
      const media = MEDIA_BY_EXT[ext];
      if (!media || !buf.length) continue;
      out.push({ type: 'image', source: { type: 'base64', media_type: media, data: buf.toString('base64') } });
    } catch (_) { /* una foto que falla no tumba el borrador */ }
  }
  return out;
}

function makeClient(timeout = TIMEOUT_MS) {
  const Anthropic = require('@anthropic-ai/sdk');
  const C = Anthropic.default || Anthropic;
  return new C({ timeout, maxRetries: 0 });
}

// Devuelve {ok:true, titulo, partidas, dudas, model, ms} o {ok:false, reason}.
// reason: 'off' | 'empty' | 'refusal' | 'timeout' | 'error'
async function draftFromRequest({ client, images, texto, urgencia, direccion, oficio, zona, idioma, tipo }) {
  if (!client && !isAiConfigured()) return { ok: false, reason: 'off' };
  if (!texto && !(images && images.length)) return { ok: false, reason: 'empty' };
  const c = client || makeClient();
  const model = aiModel();
  const t0 = Date.now();
  try {
    const res = await c.messages.create({
      model,
      max_tokens: 4000,
      system: systemPrompt({ oficio, zona, idioma, tipo }),
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [...(images || []), { type: 'text', text: userText({ texto, urgencia, direccion, tipo }) }] }],
    });
    if (res.stop_reason === 'refusal') return { ok: false, reason: 'refusal' };
    const block = (res.content || []).find(b => b.type === 'text');
    if (!block) return { ok: false, reason: 'error' };
    let parsed;
    try { parsed = JSON.parse(block.text); } catch (_) { return { ok: false, reason: 'error' }; }
    const partidas = sanitizePartidas(parsed.partidas).map(p => Object.assign(p, { estimado: true }));
    const dudas = tipo === 'nota' ? [] : (Array.isArray(parsed.dudas) ? parsed.dudas : [])
      .map(d => String(d || '').replace(/<[^>]*>/g, '').trim().slice(0, 200)).filter(Boolean).slice(0, 3);
    const titulo = String(parsed.titulo || '').replace(/<[^>]*>/g, '').trim().slice(0, 120);
    return { ok: true, titulo, partidas, dudas, model, ms: Date.now() - t0 };
  } catch (err) {
    const name = err && (err.name || (err.constructor && err.constructor.name)) || '';
    const reason = /Timeout/i.test(name) ? 'timeout' : 'error';
    console.error('quote-ai:', reason, err && err.message);
    return { ok: false, reason };
  }
}

module.exports = { draftFromRequest, loadImages, isAiConfigured, aiModel, makeClient, systemPrompt, userText, SCHEMA, DEFAULT_MODEL };
