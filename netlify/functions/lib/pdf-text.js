'use strict';

// Texto que escribe la gente, listo para un PDF. Las fuentes básicas del PDF
// (Helvetica) solo tienen letras de Europa occidental: un emoji o una «Ł»
// salían como símbolos raros. Los emojis se quitan; si queda alguna letra que
// Helvetica no tiene, el documento entero usa Inter.

const path = require('path');
const PDFDocument = require('pdfkit');
const { FONTS } = require('./pdf-fonts');

const EMOJI = /(?![©®™])[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu;
// Lo que sabe escribir Helvetica (WinAnsi).
const WIN_ANSI = /^[\n\x20-\x7E\xA0-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/;

let inter = null;
// Letras que tiene Inter. Si el archivo no está, devuelve null: el PDF sale
// igual, sin esas letras.
function interFont(fontsDir) {
  if (!inter) {
    try {
      inter = new PDFDocument({ autoFirstPage: false }).font(path.join(fontsDir, FONTS['PP-Sans']))._font.font;
    } catch (err) { console.error('pdf-text: no se puede abrir Inter:', err.message); }
  }
  return inter;
}

// Copia `value` con todos sus textos limpios. Devuelve también si hace falta Inter.
function cleanForPdf(value, fontsDir) {
  let needsInter = false;
  const str = (s) => {
    let t = s.normalize('NFC').replace(EMOJI, '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\u202F\u2009]/g, '\u00A0')
      .replace(/[\x00-\x09\x0B-\x1F\x7F-\x9F\u200B-\u200F\u2028-\u202E\u2060\uFEFF]/g, '');
    if (!WIN_ANSI.test(t)) {
      const f = interFont(fontsDir);
      t = Array.from(t).filter(c => (f ? c === '\n' || f.hasGlyphForCodePoint(c.codePointAt(0)) : WIN_ANSI.test(c))).join('');
      if (!WIN_ANSI.test(t)) needsInter = true;
    }
    return t === s ? t : t.replace(/ {2,}/g, ' ').replace(/ +$/gm, '').trim();
  };
  const walk = (v) => {
    if (typeof v === 'string') return str(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  const clean = walk(value);
  return { clean, needsInter };
}

// Fuentes del documento: 'Texto' y 'Texto-Bold'.
function setFonts(doc, needsInter, fontsDir) {
  doc.registerFont('Texto', needsInter ? path.join(fontsDir, FONTS['PP-Sans']) : 'Helvetica');
  doc.registerFont('Texto-Bold', needsInter ? path.join(fontsDir, FONTS['PP-Sans-Bold']) : 'Helvetica-Bold');
}

module.exports = { cleanForPdf, setFonts };
