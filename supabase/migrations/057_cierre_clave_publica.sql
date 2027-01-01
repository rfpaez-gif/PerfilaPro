-- 057 · La clave pública de Supabase no da acceso a nada.
-- Todo pasa por Netlify Functions con service_role; anon y authenticated no
-- necesitan permisos sobre tablas, secuencias ni funciones. Lo que se cree en
-- adelante nace cerrado. Aplicada en producción el 01/01/2027.
--
-- REVOKE ... FROM PUBLIC no basta en Supabase: los permisos por defecto se dan
-- a anon y authenticated por su nombre (por eso la 035 no cerró sus RPC).

BEGIN;

DROP POLICY IF EXISTS "Lectura pública: solo tarjetas activas" ON public.cards;

REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES    FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.cantera_close_membership(text, text, text)  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.cantera_execute_transfer(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cantera_close_membership(text, text, text)  TO service_role;
GRANT EXECUTE ON FUNCTION public.cantera_execute_transfer(uuid, text, text) TO service_role;

DROP POLICY IF EXISTS "Subida solo desde servidor" ON storage.objects;

COMMIT;
