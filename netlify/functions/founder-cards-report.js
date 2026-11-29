// Informe mensual para el founder: las tarjetas que tienen SU email.
//
// Son casi todas tarjetas de prueba (altas hechas para probar el producto,
// demos, equipos B2B de ejemplo). Llega el día 1 de cada mes con cada
// tarjeta, su plan, cuándo se creó y cuántas visitas tiene, ordenadas de
// menos a más visitas, para decidir cuáles borrar. No borra nada.
//
// Las visitas incluyen las del propio founder: «0 visitas» significa que
// nadie la ha abierto nunca, pero «pocas» puede ser solo él probando.
//
// Env: FOUNDER_REPORT_EMAIL (uno o varios separados por coma). Sin ella,
// no hace nada. El email va a esas mismas direcciones.
// Schedule: día 1 de cada mes, 07:10 UTC (netlify.toml).

const { createClient } = require('@supabase/supabase-js');
const { Resend } = require('resend');
const { buildEmailLayout, COLORS } = require('./lib/email-layout');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtD = d => (d ? new Date(d).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—');

function founderEmails() {
  return String(process.env.FOUNDER_REPORT_EMAIL || '')
    .split(',').map(e => e.trim().toLowerCase()).filter(e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
}

async function loadReport(db, emails) {
  // ilike para que «Rafa@Gmail.com» y «rafa@gmail.com» cuenten igual.
  const list = [];
  for (const email of emails) {
    const { data, error } = await db.from('cards')
      .select('slug, nombre, email, plan, status, created_at, deleted_at, kit_until, kit_source')
      .ilike('email', email.replace(/[%_\\]/g, c => '\\' + c));
    if (error) throw new Error(error.message);
    (data || []).forEach(c => { if (!list.some(x => x.slug === c.slug)) list.push(c); });
  }
  // Visitas por tarjeta: total y la última. Una consulta por tarjeta (son
  // decenas, no miles) para no chocar con el tope de filas de PostgREST.
  await Promise.all(list.map(async (c) => {
    const { data, count } = await db.from('visits').select('visited_at', { count: 'exact' })
      .eq('slug', c.slug).order('visited_at', { ascending: false }).limit(1);
    c.visitas = count || 0;
    c.ultima = data && data[0] ? data[0].visited_at : null;
  }));
  list.sort((a, b) => a.visitas - b.visitas || String(a.created_at).localeCompare(String(b.created_at)));
  return list;
}

function buildReportEmail({ cards, siteUrl, now = new Date() }) {
  const mes = now.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
  const total = cards.length;
  const cero = cards.filter(c => c.visitas === 0).length;
  const porPlan = cards.reduce((m, c) => { const k = c.plan || '—'; m[k] = (m[k] || 0) + 1; return m; }, {});
  const resumenPlan = Object.keys(porPlan).sort().map(k => `${esc(k)} ${porPlan[k]}`).join(' · ');
  const th = `style="text-align:left;padding:6px 8px;font-size:12px;color:${COLORS.inkSoft};border-bottom:1px solid ${COLORS.border}"`;
  const td = `style="padding:6px 8px;font-size:13px;border-bottom:1px solid ${COLORS.border};vertical-align:top"`;
  const rows = cards.map((c) => {
    const kit = c.kit_until && new Date(c.kit_until) > now ? (c.kit_source === 'prueba' ? 'ilimitado' : 'hasta ' + fmtD(c.kit_until)) : '';
    const estado = c.deleted_at ? 'borrada' : c.status;
    return `<tr>
      <td ${td}><a href="${esc(siteUrl)}/c/${esc(c.slug)}" style="color:${COLORS.ink};font-weight:600">${esc(c.nombre || c.slug)}</a><br><span style="color:${COLORS.inkSoft};font-size:12px">${esc(c.slug)}</span></td>
      <td ${td}>${esc(c.plan || '—')}${estado !== 'active' ? `<br><span style="color:${COLORS.danger};font-size:12px">${esc(estado)}</span>` : ''}${kit ? `<br><span style="color:${COLORS.accentDeep};font-size:12px">Kit ${esc(kit)}</span>` : ''}</td>
      <td ${td}>${fmtD(c.created_at)}</td>
      <td ${td} align="right"><strong${c.visitas === 0 ? ` style="color:${COLORS.danger}"` : ''}>${c.visitas}</strong><br><span style="color:${COLORS.inkSoft};font-size:12px">${c.ultima ? fmtD(c.ultima) : '—'}</span></td>
    </tr>`;
  }).join('');

  const bodyHtml = `
    <p style="margin:0 0 12px;font-size:15px;line-height:1.6">Tienes <strong>${total}</strong> tarjetas con tu email. <strong>${cero}</strong> no las ha abierto nadie nunca.</p>
    <p style="margin:0 0 16px;font-size:13px;color:${COLORS.inkSoft}">Por plan: ${resumenPlan || '—'}. Ordenadas de menos a más visitas. Las visitas incluyen las tuyas: pocas visitas puede ser solo tú probando.</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
      <tr><th ${th}>Tarjeta</th><th ${th}>Plan</th><th ${th}>Creada</th><th ${th} style="text-align:right;padding:6px 8px;font-size:12px;color:${COLORS.inkSoft};border-bottom:1px solid ${COLORS.border}">Visitas / última</th></tr>
      ${rows || `<tr><td ${td} colspan="4">Ninguna.</td></tr>`}
    </table>
    <p style="margin:16px 0 0;font-size:13px;color:${COLORS.inkSoft}">Para borrar alguna, dímelo con su enlace o desde el panel de admin. Este informe no borra nada.</p>`;

  return {
    subject: `Tus tarjetas de prueba · ${mes} (${total}, ${cero} sin visitas)`,
    html: buildEmailLayout({ preheader: `${total} tarjetas con tu email, ${cero} sin ninguna visita.`, title: `Tus tarjetas · ${mes}`, bodyHtml, siteUrl }),
  };
}

function makeHandler(db, emailClient) {
  return async () => {
    const emails = founderEmails();
    if (!emails.length || !emailClient) {
      console.log('founder-cards-report: sin FOUNDER_REPORT_EMAIL o sin Resend, no se envía');
      return { statusCode: 200, body: JSON.stringify({ sent: false }) };
    }
    const siteUrl = process.env.SITE_URL || process.env.URL || 'https://perfilapro.es';
    const cards = await loadReport(db, emails);
    const { subject, html } = buildReportEmail({ cards, siteUrl });
    await emailClient.emails.send({ from: 'PerfilaPro <hola@perfilapro.es>', to: emails, subject, html });
    console.log(`founder-cards-report: enviado (${cards.length} tarjetas)`);
    return { statusCode: 200, body: JSON.stringify({ sent: true, cards: cards.length }) };
  };
}

exports.handler = makeHandler(supabase, resend);
exports.makeHandler = makeHandler;
exports.buildReportEmail = buildReportEmail;
exports.loadReport = loadReport;
