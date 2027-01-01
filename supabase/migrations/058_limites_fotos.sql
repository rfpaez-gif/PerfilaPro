-- 058 · Límite de tamaño y tipo en los cubos públicos de imágenes.
-- Avatars admite SVG porque los logos de empresas y clubes lo usan
-- (upload-org-logo); la foto de perfil no lo acepta (upload-avatar).
-- Solo afecta a las subidas nuevas: lo que ya hay no se toca.

UPDATE storage.buckets SET file_size_limit = 2097152,
  allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp','image/svg+xml'] WHERE id = 'Avatars';
UPDATE storage.buckets SET file_size_limit = 2097152,
  allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp'] WHERE id = 'fotos';
