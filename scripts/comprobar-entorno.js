'use strict';
// Lo ejecuta Netlify antes de publicar un enlace de prueba (deploy preview o
// rama). Si apunta a producción, no se publica la web: sale una página con lo
// que falta, sin ninguna función, para que no haga falta abrir el registro.
const fs = require('fs');
const path = require('path');
const { previewProblems } = require('../netlify/functions/lib/entorno');

const bad = previewProblems(process.env);
if (!bad.length) {
  console.log('Entorno de pruebas correcto: no usa la base ni el Stripe reales.');
  process.exit(0);
}
const AYUDA = 'Netlify → Project configuration → Environment variables: pon en «Deploy Previews» los valores de la base de pruebas.';
console.error(`\nEnlace de prueba PARADO para no tocar producción:\n${bad.map(b => `  - ${b}`).join('\n')}\n\n${AYUDA}\n`);
// Fuera de Netlify no se toca ningún archivo.
if (process.env.NETLIFY !== 'true') process.exit(1);

// Solo nombres de variables, nunca sus valores.
const html = `<!DOCTYPE html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Enlace de prueba parado</title><body style="font:18px/1.5 system-ui;max-width:34rem;margin:3rem auto;padding:0 1rem"><h1>Enlace de prueba parado</h1><p>No se ha publicado la web para no tocar producción:</p><ul>${bad.map(b => `<li>${b}</li>`).join('')}</ul><p>${AYUDA}</p></body></html>`;
const root = process.cwd();
const fns = path.join(root, 'netlify/functions');
const pub = path.join(root, 'public');
// Si algo de esto falla, el error para la publicación.
fs.rmSync(fns, { recursive: true });
fs.mkdirSync(fns);
fs.rmSync(pub, { recursive: true });
fs.mkdirSync(pub);
for (const f of ['index.html', '404.html']) fs.writeFileSync(path.join(pub, f), html);
