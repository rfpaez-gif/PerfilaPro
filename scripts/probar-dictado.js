'use strict';
// Prueba el dictado contra la IA de verdad: 30 frases, tres pasadas seguidas.
// Se da por bueno con 0 fallos de regla y 27 de 30 en cada pasada.
//   ANTHROPIC_API_KEY=… node scripts/probar-dictado.js
// No toca ninguna base de datos ni usa datos de nadie.
const AI = require('../netlify/functions/lib/quote-ai');
const { totals } = require('../netlify/functions/lib/quotes');
const { FRASES } = require('./frases-dictado');

const PASADAS = Number(process.env.PASADAS || 3);
const lineas = r => r.partidas.map(p => `${p.cantidad} × ${p.precio}${p.estimado ? ' (sin decir)' : ''} ${p.concepto}`).join(' | ') || '(nada)';

const gasto = { n: 0, entrada: 0, salida: 0, ms: [] };
// El cliente de siempre, apuntando lo que gasta cada llamada.
function contador() {
  const c = AI.makeClient();
  return { messages: { create: async (p) => {
    const t0 = Date.now();
    const res = await c.messages.create(p);
    gasto.n++; gasto.entrada += res.usage.input_tokens; gasto.salida += res.usage.output_tokens; gasto.ms.push(Date.now() - t0);
    return res;
  } } };
}

async function dictar(f) {
  const r = await AI.draftFromRequest({ client: contador(), origen: 'dictado', texto: f.texto, idioma: f.idioma, tipo: 'presupuesto' });
  if (!r.ok) throw new Error(`la IA no ha contestado (${r.reason})`);
  return r;
}

async function enGrupos(items, n, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += n) out.push(...await Promise.all(items.slice(i, i + n).map(fn)));
  return out;
}

async function pasada(k) {
  const res = await enGrupos(FRASES, 5, async (f) => {
    try { const r = await dictar(f); return { f, r, fallos: f.check(r) }; } catch (e) { return { f, fallos: [e.message] }; }
  });
  // 30: la frase 2 diez veces, mismos importes.
  const dos = FRASES[1];
  const sumas = await enGrupos(Array(10).fill(dos), 5, f => dictar(f).then(r => totals({ partidas: r.partidas, iva: 21 }).total, e => e.message));
  res.push({ f: { n: 30, texto: 'La frase 2, diez veces' }, fallos: new Set(sumas).size === 1 && typeof sumas[0] === 'number' ? [] : [`importes distintos: ${[...new Set(sumas)].join(', ')}`] });
  const mal = res.filter(x => x.fallos.length);
  console.log(`\nPasada ${k}: ${30 - mal.length}/30`);
  mal.forEach(x => console.log(`  ${x.f.n}. ${x.f.texto.slice(0, 90)}\n     ${x.fallos.join('; ')}${x.r ? `\n     → ${lineas(x.r).slice(0, 600)}` : ''}`));
  return { bien: 30 - mal.length, reglas: mal.filter(x => x.fallos.some(m => m.startsWith('REGLA'))).length };
}

(async () => {
  if (!process.env.ANTHROPIC_API_KEY) { console.error('Falta ANTHROPIC_API_KEY.'); process.exit(2); }
  const r = [];
  for (let k = 1; k <= PASADAS; k++) r.push(await pasada(k));
  const ms = gasto.ms.sort((x, y) => x - y);
  // Haiku 5.5: 0,10 $ el millón de tokens de entrada y 0,50 $ el de salida.
  const usd = (gasto.entrada * 0.10 + gasto.salida * 0.50) / 1e6;
  if (gasto.n) console.log(`\n${gasto.n} borradores: ${usd.toFixed(4)} $ (${(usd / gasto.n).toFixed(5)} $ cada uno; ${Math.round(gasto.entrada / gasto.n)} tokens de entrada y ${Math.round(gasto.salida / gasto.n)} de salida). Mitad en menos de ${(ms[ms.length >> 1] / 1000).toFixed(1)} s; el más lento, ${(ms[ms.length - 1] / 1000).toFixed(1)} s.`);
  const ok = r.every(x => x.reglas === 0 && x.bien >= 27);
  console.log(`\nModelo ${AI.aiModel()}. ${ok ? 'SUPERADO' : 'NO SUPERADO'}`);
  process.exit(ok ? 0 : 1);
})();
