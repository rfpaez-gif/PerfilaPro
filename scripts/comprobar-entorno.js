'use strict';
// Lo ejecuta Netlify antes de publicar un enlace de prueba (deploy preview o
// rama). Si apunta a producción, el enlace no se publica.
const { previewProblems } = require('../netlify/functions/lib/entorno');

const bad = previewProblems(process.env);
if (bad.length) {
  console.error(`\nEnlace de prueba PARADO para no tocar producción:\n${bad.map(b => `  - ${b}`).join('\n')}\n\nNetlify → Project configuration → Environment variables: pon en «Deploy Previews» los valores de la base de pruebas.\n`);
  process.exit(1);
}
console.log('Entorno de pruebas correcto: no usa la base ni el Stripe reales.');
