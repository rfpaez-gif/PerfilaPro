'use strict';

// Copia de la base: JSON → gzip → AES-256-GCM. La clave sale de una frase que
// solo conoce el founder (BACKUP_PASSPHRASE). Sin esa frase la copia no se
// puede abrir, tampoco desde PerfilaPro.
// Formato: 'PPB1' | sal (16) | iv (12) | etiqueta (16) | datos

const crypto = require('crypto');
const zlib = require('zlib');

const MAGIC = Buffer.from('PPB1');
const MIN_PASS = 20;
const KEEP_DAYS = 30;
const STORE = 'copias-base';
const keyName = d => `perfilapro-${new Date(d).toISOString().slice(0, 10)}.ppb`;
const NAME_RE = /^perfilapro-(\d{4}-\d{2}-\d{2})\.ppb$/;

const derive = (pass, salt) => crypto.scryptSync(String(pass).normalize('NFC').trim(), salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

function seal(dump, pass) {
  if (!pass || String(pass).trim().length < MIN_PASS) throw new Error(`BACKUP_PASSPHRASE necesita al menos ${MIN_PASS} caracteres`);
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', derive(pass, salt), iv);
  const body = Buffer.concat([c.update(zlib.gzipSync(JSON.stringify(dump), { level: 9 })), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}

function open(buf, pass) {
  if (!Buffer.isBuffer(buf) || buf.length < 49 || !buf.subarray(0, 4).equals(MAGIC)) throw new Error('El archivo no es una copia de PerfilaPro');
  const d = crypto.createDecipheriv('aes-256-gcm', derive(pass, buf.subarray(4, 20)), buf.subarray(20, 32));
  d.setAuthTag(buf.subarray(32, 48));
  let plain;
  try { plain = Buffer.concat([d.update(buf.subarray(48)), d.final()]); } catch (_) { throw new Error('La frase no es correcta o el archivo está dañado'); }
  return JSON.parse(zlib.gunzipSync(plain).toString('utf8'));
}

// ¿Está entera? Cada tabla tiene tantas filas como dijo la base.
function check(dump) {
  if (!dump || dump.version !== 1 || !dump.tablas || !dump.cuentas || !(dump.estructura && dump.estructura.pre)) throw new Error('La copia ha llegado incompleta');
  const names = Object.keys(dump.cuentas);
  if (!names.length) throw new Error('La copia no trae tablas');
  for (const t of names) if (!Array.isArray(dump.tablas[t]) || dump.tablas[t].length !== dump.cuentas[t]) throw new Error(`La tabla ${t} ha llegado incompleta`);
  return { tablas: names.length, filas: names.reduce((a, t) => a + dump.cuentas[t], 0) };
}

const id = s => `"${String(s).replace(/"/g, '""')}"`;
const lit = s => `'${String(s).replace(/'/g, "''")}'`;

// Copia abierta → SQL para una base Supabase VACÍA. Todo o nada.
function toSql(dump) {
  check(dump);
  const out = ['\\set ON_ERROR_STOP on', 'BEGIN;', 'SET LOCAL standard_conforming_strings = on;', 'SET LOCAL check_function_bodies = off;', 'SET LOCAL search_path = public, extensions;', dump.estructura.pre];
  for (const [t, rows] of Object.entries(dump.tablas)) {
    for (let i = 0; i < rows.length; i += 500) {
      out.push(`INSERT INTO public.${id(t)} SELECT * FROM jsonb_populate_recordset(NULL::public.${id(t)}, ${lit(JSON.stringify(rows.slice(i, i + 500)))}::jsonb);`);
    }
  }
  out.push(dump.estructura.post);
  for (const [s, [v, called]] of Object.entries(dump.secuencias || {})) out.push(`SELECT setval(${lit(`public.${id(s)}`)}, ${Number(v)}, ${called === true});`);
  // Última comprobación, dentro de la misma transacción.
  out.push('DO $chk$ DECLARE n bigint; BEGIN');
  for (const [t, n] of Object.entries(dump.cuentas)) out.push(`  SELECT count(*) INTO n FROM public.${id(t)}; IF n <> ${Number(n)} THEN RAISE EXCEPTION 'faltan filas en %', ${lit(t)}; END IF;`);
  out.push('END $chk$;', 'COMMIT;');
  return out.join('\n') + '\n';
}

// Almacén de Netlify para una función clásica. Sin `consistency: 'strong'`:
// en estas funciones la biblioteca no la admite y toda lectura falla.
function almacen(event) {
  const { getStore, connectLambda } = require('@netlify/blobs');
  if (event && event.blobs) connectLambda(event);
  return getStore(STORE);
}

module.exports = { almacen, MIN_PASS, KEEP_DAYS, STORE, NAME_RE, keyName, seal, open, check, toSql };
