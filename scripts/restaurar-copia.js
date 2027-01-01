'use strict';
// Abre una copia diaria y la convierte en SQL para una base Supabase VACÍA.
//   node scripts/restaurar-copia.js perfilapro-2027-01-02.ppb > copia.sql
//   psql "<conexión de la base nueva>" -f copia.sql
// Pide la frase por teclado (o BACKUP_PASSPHRASE). `copia.sql` lleva datos
// personales sin cifrar: bórralo al terminar.
const fs = require('fs');
const readline = require('readline');
const B = require('../netlify/functions/lib/backup');

async function ask() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: true });
  const p = new Promise(r => rl.question('Frase de la copia: ', r));
  rl._writeToOutput = () => {}; // que no se vea al escribir
  const v = await p; rl.close(); process.stderr.write('\n'); return v;
}

(async () => {
  const file = process.argv[2];
  if (!file) { console.error('Uso: node scripts/restaurar-copia.js <copia.ppb> > copia.sql'); process.exit(2); }
  const dump = B.open(fs.readFileSync(file), process.env.BACKUP_PASSPHRASE || await ask());
  const i = B.check(dump);
  fs.writeSync(2, `Copia del ${dump.creada}: ${i.tablas} tablas, ${i.filas} filas.\n`);
  process.stdout.write(B.toSql(dump));
})().catch((e) => { console.error(e.message); process.exit(1); });
