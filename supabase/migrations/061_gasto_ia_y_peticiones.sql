-- 061 · Gasto de IA por llamada con topes en euros, e interruptor. Topes de
-- peticiones públicas y de los correos que provocan.
-- Aplicar ANTES de publicar el código: sin ella, la IA queda apagada.

-- 1) Una fila por llamada a la IA. Se reserva el coste máximo antes de llamar
--    y se ajusta al real al terminar. Si la cuenta se borra, el gasto queda
--    sin dueño: el mes tiene que seguir cuadrando.
CREATE TABLE IF NOT EXISTS ai_calls (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_slug  text REFERENCES cards(slug) ON DELETE SET NULL ON UPDATE CASCADE,
  creada     timestamptz NOT NULL DEFAULT now(),
  dia        date NOT NULL,                     -- hora de España
  tipo       text NOT NULL CHECK (tipo IN ('borrador', 'foto')),
  fotos      integer NOT NULL DEFAULT 0,
  pago       boolean NOT NULL,                  -- tenía el Kit activo
  estado     text NOT NULL DEFAULT 'reservada' CHECK (estado IN ('reservada', 'hecha', 'sin_coste')),
  eur        numeric(12,7) NOT NULL CHECK (eur >= 0),
  tokens_in  integer,
  tokens_out integer,
  modelo     text
);
CREATE INDEX IF NOT EXISTS ai_calls_dia_idx ON ai_calls (dia);
CREATE INDEX IF NOT EXISTS ai_calls_card_idx ON ai_calls (card_slug, dia);
ALTER TABLE ai_calls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ai_calls FROM anon, authenticated;

-- 2) Avisos ya mandados («2027-01-mes-70»), para no repetirlos.
CREATE TABLE IF NOT EXISTS ai_avisos (clave text PRIMARY KEY, creado timestamptz NOT NULL DEFAULT now());
ALTER TABLE ai_avisos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ai_avisos FROM anon, authenticated;

-- 3) Pide permiso para una llamada. De una en una (bloqueo de transacción):
--    dos a la vez no pueden pasarse del tope. El interruptor es la fila
--    'ia_apagada' = '1' de settings.
--    p_lim: {pago_dia, pago_mes, gratis_total, eur_dia, eur_mes, eur_gratis_mes}
CREATE OR REPLACE FUNCTION public.ai_reserve(p_slug text, p_tipo text, p_fotos integer, p_eur numeric, p_lim jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE
  hoy date := (now() AT TIME ZONE 'Europe/Madrid')::date;
  mes date := date_trunc('month', hoy)::date;
  es_pago boolean; n_dia int; n_mes int; n_total int;
  g_dia numeric; g_mes numeric; g_gratis numeric;
  nueva uuid; motivo text; nuevos jsonb := '[]'; t record; nivel int;
BEGIN
  PERFORM pg_advisory_xact_lock(610061);
  IF EXISTS (SELECT 1 FROM settings WHERE key = 'ia_apagada' AND value = '1') THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'apagada', 'avisos', nuevos);
  END IF;
  SELECT coalesce(kit_until > now(), false) INTO es_pago FROM cards WHERE slug = p_slug;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'motivo', 'error', 'avisos', nuevos); END IF;

  SELECT count(*) FILTER (WHERE dia = hoy AND pago), count(*) FILTER (WHERE dia >= mes AND pago), count(*) FILTER (WHERE NOT pago)
    INTO n_dia, n_mes, n_total FROM ai_calls WHERE card_slug = p_slug AND estado <> 'sin_coste';
  motivo := CASE
    WHEN es_pago AND n_mes >= (p_lim->>'pago_mes')::int THEN 'mes'
    WHEN es_pago AND n_dia >= (p_lim->>'pago_dia')::int THEN 'dia'
    WHEN NOT es_pago AND n_total >= (p_lim->>'gratis_total')::int THEN 'gratis' END;
  IF motivo IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'motivo', motivo, 'avisos', nuevos); END IF;

  SELECT coalesce(sum(eur) FILTER (WHERE dia = hoy), 0), coalesce(sum(eur), 0), coalesce(sum(eur) FILTER (WHERE NOT pago), 0)
    INTO g_dia, g_mes, g_gratis FROM ai_calls WHERE dia >= mes;
  FOR t IN SELECT * FROM (VALUES
      ('dia',    hoy::text,                 g_dia,    (p_lim->>'eur_dia')::numeric,        true),
      ('mes',    to_char(hoy, 'YYYY-MM'),   g_mes,    (p_lim->>'eur_mes')::numeric,        true),
      ('gratis', to_char(hoy, 'YYYY-MM'),   g_gratis, (p_lim->>'eur_gratis_mes')::numeric, NOT es_pago)
    ) v(que, periodo, gasto, tope, cuenta) WHERE cuenta LOOP
    nivel := CASE WHEN t.gasto + p_eur > t.tope THEN 100 WHEN t.gasto + p_eur >= t.tope * 0.7 THEN 70 ELSE 0 END;
    IF nivel = 100 THEN motivo := 'tope'; END IF;
    IF nivel > 0 THEN
      INSERT INTO ai_avisos (clave) VALUES (t.periodo || '-' || t.que || '-' || nivel) ON CONFLICT DO NOTHING;
      IF FOUND THEN nuevos := nuevos || jsonb_build_object('clave', t.periodo || '-' || t.que || '-' || nivel, 'que', t.que, 'nivel', nivel, 'gasto', t.gasto, 'tope', t.tope); END IF;
    END IF;
  END LOOP;
  IF motivo IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'motivo', motivo, 'avisos', nuevos); END IF;

  INSERT INTO ai_calls (card_slug, dia, tipo, fotos, pago, eur) VALUES (p_slug, hoy, p_tipo, p_fotos, es_pago, p_eur) RETURNING id INTO nueva;
  RETURN jsonb_build_object('ok', true, 'id', nueva, 'avisos', nuevos);
END $fn$;

-- 4) Resumen para el panel del founder.
CREATE OR REPLACE FUNCTION public.ai_resumen() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH h AS (SELECT (now() AT TIME ZONE 'Europe/Madrid')::date AS hoy),
  c AS (SELECT a.*, h.hoy FROM ai_calls a, h WHERE a.dia >= date_trunc('month', h.hoy)::date)
  SELECT jsonb_build_object(
    'apagada', EXISTS (SELECT 1 FROM settings WHERE key = 'ia_apagada' AND value = '1'),
    'dia', coalesce((SELECT sum(eur) FROM c WHERE dia = hoy), 0),
    'mes', coalesce((SELECT sum(eur) FROM c), 0),
    'gratis', coalesce((SELECT sum(eur) FROM c WHERE NOT pago), 0),
    'tipos', coalesce((SELECT jsonb_agg(x ORDER BY x.tipo, x.con_fotos) FROM (
      SELECT tipo, fotos > 0 AS con_fotos, count(*) AS n, avg(eur) AS media, max(eur) AS maximo
      FROM c WHERE estado = 'hecha' GROUP BY 1, 2) x), '[]'));
$$;

-- 5) Contadores por día (hora de España): peticiones por profesional y correos.
--    Devuelve el número que le toca, o 0 si ya se ha llegado al máximo.
CREATE TABLE IF NOT EXISTS contadores (
  clave text NOT NULL, dia date NOT NULL, n integer NOT NULL DEFAULT 0, PRIMARY KEY (clave, dia));
ALTER TABLE contadores ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contadores FROM anon, authenticated;
CREATE OR REPLACE FUNCTION public.contar(p_clave text, p_max integer) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH u AS (
    INSERT INTO contadores AS c (clave, dia, n) VALUES (p_clave, (now() AT TIME ZONE 'Europe/Madrid')::date, 1)
    ON CONFLICT (clave, dia) DO UPDATE SET n = c.n + 1 WHERE c.n < p_max
    RETURNING n)
  SELECT coalesce((SELECT n FROM u), 0);
$$;

REVOKE ALL ON FUNCTION public.ai_reserve(text, text, integer, numeric, jsonb), public.ai_resumen(), public.contar(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_reserve(text, text, integer, numeric, jsonb), public.ai_resumen(), public.contar(text, integer) TO service_role;
GRANT ALL ON ai_calls, ai_avisos, contadores TO service_role;

-- ai_usage y ai_use (059) ya no se usan. Se quitan en otra migración, cuando
-- el código nuevo lleve días publicado.

-- Contramigración:
-- DROP FUNCTION IF EXISTS public.ai_reserve(text, text, integer, numeric, jsonb), public.ai_resumen(), public.contar(text, integer);
-- DROP TABLE IF EXISTS ai_calls, ai_avisos, contadores;
-- DELETE FROM settings WHERE key = 'ia_apagada';
