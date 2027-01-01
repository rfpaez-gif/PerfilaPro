'use strict';
// Mide lo que cuesta leer fotos con la IA de verdad, con albaranes inventados.
//   ANTHROPIC_API_KEY=… node scripts/medir-fotos.js
// Nueve llamadas, unos céntimos. No toca ninguna base de datos.
const fs = require('fs');
const path = require('path');
const AI = require('../netlify/functions/lib/quote-ai');
const MAT = require('../netlify/functions/lib/materials');
const LIM = require('../netlify/functions/lib/ai-limit');

const foto = n => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(path.join(__dirname, 'fotos-prueba', `albaran-${n}.jpg`)).toString('base64') } });
const corto = foto('corto'), largo = foto('largo');
const CASOS = [
  ['Albarán de 6 líneas', 'foto', 1, () => MAT.readDelivery({ image: corto, idioma: 'es' })],
  ['Albarán de 40 líneas', 'foto', 1, () => MAT.readDelivery({ image: largo, idioma: 'es' })],
  ['Presupuesto con 4 fotos', 'borrador', 4, () => AI.draftFromRequest({ origen: 'dictado', texto: 'Cambiar el grifo del lavabo, 60 euros', images: [corto, largo, corto, largo], idioma: 'es' })],
];

(async () => {
  if (!process.env.ANTHROPIC_API_KEY) { console.error('Falta ANTHROPIC_API_KEY.'); process.exit(2); }
  let total = 0, mal = 0;
  for (const [nombre, tipo, fotos, run] of CASOS) {
    const t0 = Date.now(), rs = await Promise.all([1, 2, 3].map(run)), max = LIM.costeMaximo(AI.aiModel(), tipo, fotos);
    for (const r of rs) {
      if (!r.uso) { mal++; console.log(`${nombre}: sin respuesta (${r.reason})`); continue; }
      const c = LIM.coste(r.uso.modelo, r.uso.entrada, r.uso.salida); total += c;
      if (c > max || !r.ok) mal++;
      console.log(`${nombre}: ${c.toFixed(5)} $ (${r.uso.entrada} tokens de entrada, ${r.uso.salida} de salida; reserva ${max.toFixed(5)})${r.items ? ` · ${r.items.length} artículos, cuadra: ${r.cuadra}` : ''}${r.ok ? '' : ` · FALLO ${r.reason}`}`);
    }
    console.log(`  los tres a la vez: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  console.log(`Total: ${total.toFixed(4)} $`);
  process.exit(mal ? 1 : 0);
})();
