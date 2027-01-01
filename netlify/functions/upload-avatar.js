// Foto de perfil del autónomo, desde /editar.
//
// POST /api/upload-avatar {slug, token, base64}
//
// Auth: slug + edit_token (mismo mecanismo que edit-card). El tipo se saca de
// la firma del archivo, no de lo que declare el navegador. Solo sube la foto y
// devuelve su URL; cards.foto_url lo guarda edit-card.

const { createClient } = require('@supabase/supabase-js');
const { checkRateLimit, rateLimitResponse } = require('./lib/rate-limit');
const { sniffImage, json } = require('./lib/quote-requests');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

const MAX_BYTES = 2 * 1024 * 1024;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function makeHandler(db) {
  return async (event) => {
    if (event.httpMethod !== 'POST') return json(405, { error: 'Método no permitido' });
    const rl = checkRateLimit(event, { bucket: 'upload-avatar', limit: 20, windowMs: 10 * 60 * 1000 });
    if (rl.limited) return rateLimitResponse(rl.retryAfter);

    let body;
    try { body = JSON.parse(event.body || '{}') || {}; } catch (_) { return json(400, { error: 'JSON inválido' }); }
    const { base64, slug, token } = body;
    if (![base64, slug, token].every(v => v && typeof v === 'string')) return json(400, { error: 'Faltan campos' });

    const { data: card, error: authErr } = await db.from('cards').select('slug, edit_token_expires_at')
      .eq('slug', slug).eq('edit_token', token).in('status', ['active', 'free']).is('deleted_at', null).maybeSingle();
    if (authErr || !card || (card.edit_token_expires_at && new Date(card.edit_token_expires_at) < new Date())) {
      return json(401, { error: 'Enlace inválido o expirado' });
    }

    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length > MAX_BYTES) return json(400, { error: 'Imagen demasiado grande (máx 2 MB)' });
    const contentType = sniffImage(buffer);
    if (!contentType) return json(400, { error: 'La foto tiene que ser JPG, PNG o WebP' });

    const fileName = `${card.slug}-${Date.now()}.${EXT[contentType]}`;
    const bucket = db.storage.from('Avatars');
    const { error } = await bucket.upload(fileName, buffer, { contentType, upsert: false });
    if (error) {
      console.error('upload-avatar error:', error.message);
      return json(500, { error: 'No se ha podido subir la foto' });
    }
    return json(200, { url: bucket.getPublicUrl(fileName).data.publicUrl });
  };
}

exports.handler = makeHandler(supabase);
exports.makeHandler = makeHandler;
