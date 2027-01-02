-- 062 · Entrar con un código por correo y quedarse conectado en cada aparato.
-- Aplicar ANTES de publicar el código: sin ella, «Entrar» no funciona (los
-- enlaces de los correos siguen valiendo).

-- 1) Una fila por aparato conectado. Solo se guarda la huella de la sesión.
CREATE TABLE IF NOT EXISTS card_sessions (
  huella    text PRIMARY KEY,
  card_slug text NOT NULL REFERENCES cards(slug) ON DELETE CASCADE ON UPDATE CASCADE,
  creada    timestamptz NOT NULL DEFAULT now(),
  vista     timestamptz NOT NULL DEFAULT now(),
  caduca    timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS card_sessions_card_idx ON card_sessions (card_slug);
CREATE INDEX IF NOT EXISTS card_sessions_caduca_idx ON card_sessions (caduca);
ALTER TABLE card_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON card_sessions FROM anon, authenticated;

-- 2) El último código pedido por cada email (huella del email y del código).
CREATE TABLE IF NOT EXISTS login_codes (
  clave    text PRIMARY KEY,
  huella   text NOT NULL,
  intentos integer NOT NULL DEFAULT 0,
  creado   timestamptz NOT NULL DEFAULT now(),
  caduca   timestamptz NOT NULL
);
ALTER TABLE login_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON login_codes FROM anon, authenticated;

-- 3) Comprueba un código. Cada llamada gasta un intento, también con varias a
--    la vez. Con p_gastar, si acierta, el código deja de valer.
CREATE OR REPLACE FUNCTION public.acceso_codigo(p_clave text, p_huella text, p_max integer, p_gastar boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE buena boolean;
BEGIN
  UPDATE login_codes SET intentos = intentos + 1
    WHERE clave = p_clave AND caduca > now() AND intentos < p_max
    RETURNING huella = p_huella INTO buena;
  IF buena AND p_gastar THEN DELETE FROM login_codes WHERE clave = p_clave; END IF;
  RETURN coalesce(buena, false);
END $fn$;
REVOKE ALL ON FUNCTION public.acceso_codigo(text, text, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acceso_codigo(text, text, integer, boolean) TO service_role;
GRANT ALL ON card_sessions, login_codes TO service_role;

-- Contramigración:
-- DROP FUNCTION IF EXISTS public.acceso_codigo(text, text, integer, boolean);
-- DROP TABLE IF EXISTS card_sessions, login_codes;
