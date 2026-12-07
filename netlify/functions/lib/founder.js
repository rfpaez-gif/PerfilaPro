// Emails del founder (FOUNDER_REPORT_EMAIL, uno o varios separados por coma).
//
// Sus tarjetas son de prueba: las cubre founder-cards-report una vez al mes,
// así que los envíos automáticos (weekly-stats, remind-expiry) las omiten
// para no gastar el cupo diario de Resend. Los emails que el usuario pide
// (alta, enlace de edición, kit, factura, presupuestos) NO usan esto: se
// siguen enviando para poder probar.
//
// Sin la env var, founderEmails() es [] e isFounderEmail() siempre false.

function founderEmails() {
  return String(process.env.FOUNDER_REPORT_EMAIL || '')
    .split(',').map(e => e.trim().toLowerCase()).filter(e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
}

function isFounderEmail(email, list = founderEmails()) {
  if (!email || !list.length) return false;
  return list.includes(String(email).trim().toLowerCase());
}

module.exports = { founderEmails, isFounderEmail };
