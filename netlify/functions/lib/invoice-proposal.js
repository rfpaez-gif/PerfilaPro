'use strict';

// Kit del Autónomo · Fase 2b · propuesta de factura.
//
// Cuando el cliente acepta un presupuesto, el autónomo prepara desde él una
// PROPUESTA de factura: los mismos conceptos e importes con sus datos
// fiscales, los del cliente y, si factura a una empresa, la retención de
// IRPF. NO es una factura: PerfilaPro no emite facturas por el autónomo
// (Verifactu exige un programa de facturación certificado). El PDF lo dice
// y está pensado para pasarlo a ese programa o a la gestoría.
//
// Lógica pura, sin BD. Ver migración 054.

const { totals, r2 } = require('./quotes');

const IRPFS = [0, 7, 15];
const LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';

function clean(s, max) {
  return String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizeNif(v) {
  return String(v == null ? '' : v).toUpperCase().replace(/[\s.\-]/g, '');
}

// DNI / NIE con letra de control; CIF de sociedad con formato (letra +
// 7 dígitos + control). No se valida el dígito de control del CIF: hay
// variantes y un falso negativo bloquearía a alguien con un CIF real.
function isValidNif(v) {
  const n = normalizeNif(v);
  if (/^\d{8}[A-Z]$/.test(n)) return LETTERS[Number(n.slice(0, 8)) % 23] === n[8];
  if (/^[XYZ]\d{7}[A-Z]$/.test(n)) {
    const num = 'XYZ'.indexOf(n[0]) + n.slice(1, 8);
    return LETTERS[Number(num) % 23] === n[8];
  }
  return /^[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]$/.test(n);
}

// Datos fiscales del autónomo (se recuerdan en cards.datos_fiscales para
// la siguiente vez). Los tres son obligatorios.
function sanitizeFiscal(b) {
  const x = b || {};
  const out = { nombre: clean(x.nombre, 120), nif: normalizeNif(x.nif).slice(0, 12), direccion: clean(x.direccion, 200) };
  if (!out.nombre) return { error: 'nombre' };
  if (!isValidNif(out.nif)) return { error: 'nif' };
  if (!out.direccion) return { error: 'direccion' };
  return { fiscal: out };
}

// Datos del cliente para la factura. El NIF es opcional (a un particular,
// por debajo de 400 €, basta una factura simplificada), pero si viene tiene
// que ser válido.
function sanitizeFactura(b) {
  const x = b || {};
  const out = {
    cliente_nombre: clean(x.cliente_nombre, 120) || null,
    cliente_nif: normalizeNif(x.cliente_nif).slice(0, 12) || null,
    cliente_direccion: clean(x.cliente_direccion, 200) || null,
    irpf: IRPFS.includes(Number(x.irpf)) ? Number(x.irpf) : 0,
  };
  if (!out.cliente_nombre) return { error: 'cliente_nombre' };
  if (out.cliente_nif && !isValidNif(out.cliente_nif)) return { error: 'cliente_nif' };
  return { factura: out };
}

// Totales de la propuesta: los del presupuesto menos la retención de IRPF,
// que se calcula sobre la base imponible.
function invoiceTotals(quote, irpfPct) {
  const t = totals(quote);
  const pct = IRPFS.includes(Number(irpfPct)) ? Number(irpfPct) : 0;
  const irpf = r2(t.base * pct / 100);
  return Object.assign({}, t, { irpf_pct: pct, irpf, total: r2(t.base + t.iva - irpf) });
}

const ERRORS = {
  es: {
    nombre: 'Falta tu nombre o razón social.',
    nif: 'Revisa tu NIF: no parece válido.',
    direccion: 'Falta tu dirección fiscal.',
    cliente_nombre: 'Falta el nombre del cliente.',
    cliente_nif: 'Revisa el NIF del cliente: no parece válido. Si es un particular, puedes dejarlo vacío.',
  },
  ca: {
    nombre: 'Falta el teu nom o raó social.',
    nif: 'Revisa el teu NIF: no sembla vàlid.',
    direccion: 'Falta la teva adreça fiscal.',
    cliente_nombre: 'Falta el nom del client.',
    cliente_nif: 'Revisa el NIF del client: no sembla vàlid. Si és un particular, el pots deixar buit.',
  },
};

module.exports = { IRPFS, ERRORS, normalizeNif, isValidNif, sanitizeFiscal, sanitizeFactura, invoiceTotals };
