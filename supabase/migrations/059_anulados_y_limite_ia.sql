-- 059 · Presupuestos anulados, una petición = un presupuesto y límite diario de IA.
--
-- 1) Lo enviado no se borra: se anula y conserva su número.
--    estado_previo  en qué estado estaba (un aceptado anulado sigue en el registro)
ALTER TABLE quotes DROP CONSTRAINT IF EXISTS quotes_estado_check;
ALTER TABLE quotes ADD CONSTRAINT quotes_estado_check
  CHECK (estado IN ('borrador', 'enviado', 'visto', 'aceptado', 'rechazado', 'anulado'));
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS anulado_at timestamptz;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS estado_previo text;

-- 2) Una petición tiene un solo presupuesto vivo. Si se anula, se puede hacer otro.
CREATE UNIQUE INDEX IF NOT EXISTS quotes_request_unico_idx ON quotes (request_id)
  WHERE request_id IS NOT NULL AND estado <> 'anulado';

-- 3) Usos de la IA por tarjeta y día (hora de España).
CREATE TABLE IF NOT EXISTS ai_usage (
  card_slug text NOT NULL REFERENCES cards(slug) ON DELETE CASCADE ON UPDATE CASCADE,
  dia       date NOT NULL,
  tipo      text NOT NULL CHECK (tipo IN ('borrador', 'foto')),
  usos      integer NOT NULL DEFAULT 0,
  PRIMARY KEY (card_slug, dia, tipo)
);
ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ai_usage FROM anon, authenticated;

-- Apunta un uso si cabe en el límite. En un solo paso: dos llamadas a la vez
-- no pueden colarse. Devuelve false si ya se ha llegado.
CREATE OR REPLACE FUNCTION public.ai_use(p_slug text, p_tipo text, p_max integer) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH u AS (
    INSERT INTO ai_usage AS a (card_slug, dia, tipo, usos)
    SELECT p_slug, (now() AT TIME ZONE 'Europe/Madrid')::date, p_tipo, 1 WHERE p_max > 0
    ON CONFLICT (card_slug, dia, tipo) DO UPDATE SET usos = a.usos + 1 WHERE a.usos < p_max
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$$;
REVOKE ALL ON FUNCTION public.ai_use(text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_use(text, text, integer) TO service_role;

-- Contramigración (falla si hay presupuestos anulados, a propósito):
-- DROP FUNCTION IF EXISTS public.ai_use(text, text, integer);
-- DROP TABLE IF EXISTS ai_usage;
-- DROP INDEX IF EXISTS quotes_request_unico_idx;
-- ALTER TABLE quotes DROP COLUMN IF EXISTS anulado_at, DROP COLUMN IF EXISTS estado_previo;
-- ALTER TABLE quotes DROP CONSTRAINT quotes_estado_check;
-- ALTER TABLE quotes ADD CONSTRAINT quotes_estado_check CHECK (estado IN ('borrador','enviado','visto','aceptado','rechazado'));
