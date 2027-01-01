'use strict';

// Lo que dicta el autónomo manda. La IA ordena el dictado en líneas; aquí se
// comprueba, sin IA, qué precios ha dicho de verdad. Un precio que no está en
// el texto sale siempre como orientativo, aunque la IA asegure lo contrario.

const { r2 } = require('./money');

const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, ' ');

const UNITS = {
  cero: 0, zero: 0, un: 1, uno: 1, una: 1, dos: 2, dues: 2, tres: 3, cuatro: 4, quatre: 4, cinco: 5, cinc: 5, seis: 6, sis: 6, siete: 7, set: 7, ocho: 8, vuit: 8, nueve: 9, nou: 9,
  diez: 10, deu: 10, once: 11, onze: 11, doce: 12, dotze: 12, trece: 13, tretze: 13, catorce: 14, catorze: 14, quince: 15, quinze: 15, dieciseis: 16, setze: 16, diecisiete: 17, disset: 17, dieciocho: 18, divuit: 18, diecinueve: 19, dinou: 19,
  veintiuno: 21, veintiun: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
const TENS = { veinte: 20, vint: 20, treinta: 30, trenta: 30, cuarenta: 40, quaranta: 40, cincuenta: 50, cinquanta: 50, sesenta: 60, seixanta: 60, setenta: 70, setanta: 70, ochenta: 80, vuitanta: 80, noventa: 90, noranta: 90 };
const HUNDREDS = { cien: 100, ciento: 100, cent: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400, cuatrocientas: 400, quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700, ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900 };
// Número seguido de una medida: es una cantidad o un tamaño, no un precio.
const MEDIDA = /^(litros?|litres?|l|metros?|metres?|m|m2|m²|cm|mm|centimetros?|milimetros?|kilos?|kg|vatios?|w|kw|amperios?|a|horas?|hores?|h|personas?|plantas?|anos?|anys?|dias?|dies|meses|mesos|semanas?)$/;

function digits(t) {
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
  return /^\d+([.,]\d+)?$/.test(t) ? Number(t.replace(',', '.')) : null;
}

// Números que aparecen en el texto, en cifra o en letra, con la palabra que
// llevan detrás. «mil doscientos con cincuenta» → 1200,5. «dos y media» → 2,5.
function numbersIn(text) {
  const src = plain(text);
  const ms = [...src.matchAll(/\d+(?:[.,]\d+)*|m²|[a-zñç]+\d?|€/g)], toks = ms.map(m => m[0]);
  // Palabra de al lado, vacía si hay un signo de puntuación en medio.
  const juntas = a => !!ms[a] && !!ms[a + 1] && !/[,.;:\n]/.test(src.slice(ms[a].index + toks[a].length, ms[a + 1].index));
  const out = [];
  let i = 0;
  const readWord = () => {
    // Centenas, decenas y unidades hasta 999, o una cifra suelta.
    let v = null;
    const d = digits(toks[i]);
    if (d !== null) { i++; return d; }
    if (toks[i] in HUNDREDS) { v = HUNDREDS[toks[i++]]; }
    // Catalán: «dos-cents», «tres-cents».
    else if (toks[i] in UNITS && /^cent[s]?$|^centes$/.test(toks[i + 1] || '')) { v = UNITS[toks[i]] * 100; i += 2; }
    if (toks[i] in TENS) {
      v = (v || 0) + TENS[toks[i++]];
      if (/^(y|i)$/.test(toks[i] || '') && UNITS[toks[i + 1]] >= 1 && UNITS[toks[i + 1]] <= 9) { v += UNITS[toks[i + 1]]; i += 2; }
      else if (UNITS[toks[i]] >= 1 && UNITS[toks[i]] <= 9) v += UNITS[toks[i++]];
    } else if (toks[i] in UNITS) v = (v || 0) + UNITS[toks[i++]];
    return v;
  };
  while (i < toks.length) {
    const start = i;
    let v = toks[i] === 'mil' ? 1 : readWord();
    if (v === null) { i = start + 1; continue; }
    if (toks[i] === 'mil') {
      i++; v *= 1000;
      const at = i, rest = i < toks.length ? readWord() : null;
      if (rest !== null && rest < 1000) v += rest; else i = at;
    }
    const alts = [v];
    const nx = toks[i] || '', nx2 = toks[i + 1] || '';
    if (/^(y|i)$/.test(nx) && /^(medi[oa]|mig|mitja)$/.test(nx2)) { alts[0] = v + 0.5; i += 2; }
    else if (/^(y|i)$/.test(nx) && /^(cuarto|quart)$/.test(nx2)) { alts[0] = v + 0.25; i += 2; }
    else if (/^(horas?|hores?|euros?|metros?|metres?)$/.test(nx) && /^(y|i)$/.test(nx2) && /^(medi[oa]|mig|mitja|cuarto|quart)$/.test(toks[i + 2] || '')) {
      alts[0] = v + (/^(cuarto|quart)$/.test(toks[i + 2]) ? 0.25 : 0.5); i += 3;
    } else if (/^(con|coma|amb)$/.test(nx) || (/^(euros?|€)$/.test(nx) && /^(con|y|amb|i)$/.test(nx2))) {
      // Céntimos: «con cincuenta», «siete coma cinco», «siete euros con cincuenta».
      const at = i;
      i += /^(euros?|€)$/.test(nx) ? 2 : 1;
      const c = i < toks.length ? readWord() : null;
      if (c !== null && Number.isInteger(c) && c >= 0 && c < 100 && !MEDIDA.test(toks[i] || '')) alts[0] = v + (nx === 'coma' && c < 10 ? c / 10 : c / 100);
      else i = at;
    }
    out.push({ value: r2(alts[0]), next: toks[i] || '', prev: juntas(start - 1) ? toks[start - 1] : '', pegado: juntas(i - 1) ? toks[i] : '' });
  }
  return out;
}

const GRATIS = /gratis|sin cobrar|sense cobrar|regal|de franc|\bno (se |te |le |li |l |la |lo |els? |les? )*(cobro|cobrare|cobrar|cobra)\b|invita/;

// «tres enchufes», «y 2 focos», «una ventana»: el número cuenta cosas, no es
// un precio. «a 3», «por 3» y «3 euros» sí lo son. «mano de obra 90 materiales
// 30» también: detrás de otro nombre, solo los números pequeños son cantidades.
const EURO = /^(€|euros?|eurs?|pavos)$/;
const TRAS_PRECIO = /^(a|por|per|vale|valen|val|valdran?|cuestan?|costa|costaran?|cobro|cobrare|son|total|precio|preu)$/;
const TRAS_VERBO = /(ar|er|ir|re)$|^(y|i|de|d|con|amb|los|las|els|les|otros|otras|hay)$/;
const NO_COSA = /^(mas|menos|menys|los|las|els|les|unos|unas|dos|tres|seis|entonces|pues|cada|centimos|centims|despues|gracias)$/;
function esCantidad({ value, next, prev, pegado }) {
  if (EURO.test(next)) return false;
  if (value === 1) return true;
  if (TRAS_PRECIO.test(prev) || !/[a-zñç]s$/.test(pegado) || NO_COSA.test(pegado)) return false;
  return !prev || TRAS_VERBO.test(prev) || (value <= 20 && !/s$/.test(prev));
}

// ¿Ha dicho el autónomo este precio? Vale el precio por unidad o el importe de
// la línea («tres enchufes por 75»).
function precioDicho(text, precio, cantidad) {
  if (precio === null || precio === undefined) return false;
  if (precio === 0) return GRATIS.test(plain(text));
  // Ni teléfonos ni números de la calle («plaza Nueva, 60 euros» sí es un precio).
  const limpio = String(text || '').replace(/(\+34[ .]?)?\b[6789]\d{2}(?:[ .]?\d{3}){2}\b|\b[6789]\d{2}(?:[ .]?\d{2}){3}\b/g, ' ')
    .replace(/(?:\bcalle|\bc\/|\bcarrer|\bavenida|\bavda|\bavinguda|\bplaza|\bplaça|\bcamino|\bcamí|\bpaseo|\bpasseig)[^,.;\d]{1,60},?\s*(?:n[úu]mero |n[ºo.]* ?)?\d+(?![\d.,]*\s*(?:€|euros?\b|m[áa]s iva|\+ ?iva))/gi, ' ');
  const dichos = numbersIn(limpio).filter(n => !MEDIDA.test(n.next) && n.value < 1e7);
  // Si cantidad y precio coinciden («3 a 3 euros»), el número tiene que estar dos veces.
  if (precio === cantidad && dichos.filter(n => n.value === r2(precio)).length < 2 && !dichos.some(n => n.value === r2(precio) && EURO.test(n.next))) return false;
  const nums = dichos.filter(n => !esCantidad(n)).map(n => n.value);
  const ok = v => nums.some(n => Math.abs(n - v) < 0.005);
  return ok(r2(precio)) || (cantidad > 0 && ok(r2(precio * cantidad)));
}

// Datos del cliente: solo si están tal cual en el dictado.
function clienteDicho(text, cliente) {
  const c = cliente || {};
  const squash = s => plain(s).replace(/[^a-z0-9ñç]/g, '');
  const all = squash(text), digitsAll = String(text || '').replace(/\D/g, '');
  const txt = (v, max) => {
    const s = typeof v === 'string' ? v.replace(/<[^>]*>/g, '').trim().slice(0, max) : '';
    return s && all.includes(squash(s)) ? s : null;
  };
  const tel = typeof c.telefono === 'string' ? c.telefono.replace(/\D/g, '') : '';
  return {
    cliente_nombre: txt(c.nombre, 80),
    cliente_direccion: txt(c.direccion, 160),
    cliente_telefono: tel.length >= 9 && digitsAll.includes(tel) ? tel : null,
  };
}

// IVA pedido de viva voz: {iva} si vale, {malo} si no existe, {} si no lo dice.
function ivaDicho(text, ivas) {
  const m = plain(text).match(/\biva\s+(?:del?|al|de un|d un)?\s*(.{1,40})/);
  const n = m && numbersIn(m[1])[0];
  if (!n || !/^\s*(el |un )?[\wñç]+/.test(m[1])) return {};
  const first = plain(m[1]).match(/\d+(?:[.,]\d+)*|[a-zñç]+/);
  if (!first || (digits(first[0]) === null && !(first[0] in UNITS) && !(first[0] in TENS))) return {};
  return ivas.includes(n.value) ? { iva: n.value } : { malo: n.value };
}

const pideDescuento = text => /descuent|descompt|rebaj|rebaix/.test(plain(text));

module.exports = { numbersIn, precioDicho, clienteDicho, ivaDicho, pideDescuento, plain };
