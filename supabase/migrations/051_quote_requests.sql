-- ============================================================
-- 051_quote_requests.sql · «Pedir presupuesto con fotos» desde
-- la mini web /c/:slug (Fase 1 del Kit del Autónomo).
--
-- Un cliente final abre la mini web de un autónomo, pulsa «Pedir
-- presupuesto con fotos», describe el trabajo, adjunta hasta 4 fotos y
-- deja nombre y teléfono. La petición le llega al autónomo por email y
-- la ve en su editor (/editar → «Peticiones de presupuesto»).
--
-- Roles RGPD: el autónomo es el RESPONSABLE de los datos de su cliente
-- (es quien le va a contestar); PerfilaPro actúa como ENCARGADO. Base
-- legal: medidas precontractuales a petición del interesado (art. 6.1.b
-- RGPD), no consentimiento — por eso el formulario pide «He leído la
-- información» (info_ack_at) y no una casilla de «Acepto».
--
-- Minimización: las peticiones (y sus fotos) se borran a los 60 días
-- (job purge-quote-requests). Al descartar una petición, sus fotos se
-- borran en el momento. Las fotos viven en un bucket PRIVADO: solo se
-- sirven con URLs firmadas de 1 hora al autónomo autenticado.
--
-- Reversible: con QUOTE_REQUESTS_ACTIVE sin activar, ningún endpoint
-- responde y el botón no aparece. La tabla puede quedarse dormida.
--
-- Ejecutar manualmente en Supabase SQL Editor. Idempotente.
-- ============================================================

CREATE TABLE IF NOT EXISTS quote_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_slug    text NOT NULL REFERENCES cards(slug) ON DELETE CASCADE ON UPDATE CASCADE,
  nombre       text NOT NULL CHECK (char_length(nombre) BETWEEN 1 AND 80),
  telefono     text NOT NULL CHECK (char_length(telefono) BETWEEN 9 AND 20),
  direccion    text CHECK (direccion IS NULL OR char_length(direccion) <= 160),
  texto        text CHECK (texto IS NULL OR char_length(texto) <= 1500),
  urgencia     text NOT NULL DEFAULT 'semana' CHECK (urgencia IN ('urgente', 'semana', 'sin_prisa')),
  -- Rutas dentro del bucket QuoteRequests ({slug}/{id}/{n}.{ext}). Nunca URLs.
  fotos        jsonb NOT NULL DEFAULT '[]'::jsonb,
  idioma       text NOT NULL DEFAULT 'es' CHECK (idioma IN ('es', 'ca')),
  estado       text NOT NULL DEFAULT 'nueva' CHECK (estado IN ('nueva', 'vista', 'respondida', 'descartada')),
  -- Momento en que el cliente marcó «He leído cómo se usarán mis datos».
  info_ack_at  timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz
);

CREATE INDEX IF NOT EXISTS idx_quote_requests_card
  ON quote_requests (card_slug, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_quote_requests_created
  ON quote_requests (created_at);

-- RLS on + REVOKE desde el arranque: solo las Netlify Functions (service
-- role) leen y escriben. Un cliente con la anon key no ve nada.
ALTER TABLE quote_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON quote_requests FROM anon, authenticated;

-- Bucket privado para las fotos. 1 MB por archivo (el navegador las
-- reduce a 1600 px antes de enviarlas); solo imágenes.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('QuoteRequests', 'QuoteRequests', false, 1048576, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- ── Contramigración (no ejecutar salvo para retirar la funcionalidad) ──
-- DROP TABLE IF EXISTS quote_requests;
-- (vaciar y borrar el bucket QuoteRequests desde el panel de Storage)
