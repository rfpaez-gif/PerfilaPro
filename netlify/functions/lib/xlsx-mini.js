'use strict';

// Escritor mínimo de .xlsx (una hoja), sin dependencias: textos, números,
// fechas, fórmulas SUM con su valor y enlaces. Los textos van como
// inlineStr, así que un «=…» escrito por un usuario nunca es una fórmula.
//
// Celda: null | texto | número | {v, s?} | {f, v, s?} | {date:'AAAA-MM-DD'} | {v, link}

const STYLES = { base: 0, title: 1, head: 2, date: 3, money: 4, moneyBold: 5, link: 6, bold: 7, moneyStrike: 8 };

const xml = s => String(s).replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
  .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const col = i => String.fromCharCode(65 + i); // hasta la Z: de sobra aquí
const serial = d => Math.round(Date.parse(`${d}T00:00:00Z`) / 864e5) + 25569;

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(buf) { let c = 0xFFFFFFFF; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

// ZIP sin comprimir: válido y suficiente para unos cientos de filas.
function zip(files) {
  const parts = []; const central = []; let off = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name); const data = Buffer.from(text, 'utf8'); const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(off, 42);
    parts.push(h, n, data); central.push(c, n); off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';

const STYLES_XML = `${HEAD}<styleSheet xmlns="${NS}"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;€&quot;"/></numFmts>`
  + '<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font><font><strike/><sz val="11"/><color rgb="FF6B7280"/><name val="Calibri"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F9F0"/></patternFill></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + `<cellXfs count="9">${[[0, 0, 0], [0, 1, 0], [0, 2, 2], [164, 0, 0], [165, 0, 0], [165, 2, 0], [0, 3, 0], [0, 2, 0], [165, 4, 0]].map(([n, f, l]) => `<xf numFmtId="${n}" fontId="${f}" fillId="${l}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>`).join('')}</cellXfs>`
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

function buildXlsx({ name, widths = [], rows, freeze }) {
  const links = [];
  const body = rows.map((cells, ri) => `<row r="${ri + 1}">${cells.map((raw, ci) => {
    if (raw == null || raw === '') return '';
    const c = typeof raw === 'object' ? raw : { v: raw };
    const ref = col(ci) + (ri + 1);
    const s = STYLES[c.s] || (c.date ? STYLES.date : c.link ? STYLES.link : 0);
    if (c.link) links.push([ref, c.link]);
    if (c.date) return `<c r="${ref}" s="${s}"><v>${serial(c.date)}</v></c>`;
    if (c.f) return `<c r="${ref}" s="${s}"><f>${xml(c.f)}</f><v>${c.v}</v></c>`;
    if (typeof c.v === 'number') return `<c r="${ref}" s="${s}"><v>${c.v}</v></c>`;
    return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(c.v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const pane = freeze ? `<pane ySplit="${freeze - 1}" topLeftCell="A${freeze}" activePane="bottomLeft" state="frozen"/>` : '';
  const sheet = `${HEAD}<worksheet xmlns="${NS}" xmlns:r="${REL}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>`
    + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData>`
    + (links.length ? `<hyperlinks>${links.map(([ref], i) => `<hyperlink ref="${ref}" r:id="rId${i + 1}"/>`).join('')}</hyperlinks>` : '')
    + '<pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>';
  const files = [
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets><sheet name="${xml(name).slice(0, 31)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES_XML],
    ['xl/worksheets/sheet1.xml', sheet],
  ];
  if (links.length) files.push(['xl/worksheets/_rels/sheet1.xml.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships">${links.map(([, url], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/hyperlink" Target="${xml(url)}" TargetMode="External"/>`).join('')}</Relationships>`]);
  return zip(files);
}

module.exports = { buildXlsx, crc32 };
