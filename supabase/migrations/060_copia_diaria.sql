-- 060 · Copia diaria de la base (backup-db.js).
--
-- backup_schema()  estructura de `public` en dos partes: `pre` (tablas, sin
--                  claves ajenas) y `post` (lo que se crea con los datos dentro).
-- backup_export()  estructura y todas las filas, en una sola lectura: la copia
--                  es coherente aunque alguien escriba mientras se hace.
-- Solo las ejecuta el servidor (service_role).

CREATE OR REPLACE FUNCTION public.backup_schema() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
WITH t AS (
  SELECT c.oid, c.relname, quote_ident(c.relname) q, c.relrowsecurity rls
  FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
), s AS (
  SELECT c.oid, quote_ident(c.relname) q, format_type(p.seqtypid, NULL) ty
  FROM pg_class c JOIN pg_sequence p ON p.seqrelid = c.oid WHERE c.relnamespace = 'public'::regnamespace
), f AS (
  SELECT p.oid, p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
), con AS (
  SELECT t.q, k.contype, quote_ident(k.conname) n, pg_get_constraintdef(k.oid) def, k.conname
  FROM pg_constraint k JOIN t ON t.oid = k.conrelid WHERE k.contype IN ('p', 'u', 'c', 'f', 'x')
)
SELECT jsonb_build_object(
  'pre', concat_ws(E'\n',
    (SELECT string_agg(format('CREATE EXTENSION IF NOT EXISTS %I WITH SCHEMA public;', extname), E'\n' ORDER BY extname) FROM pg_extension WHERE extnamespace = 'public'::regnamespace),
    (SELECT string_agg(format('CREATE SEQUENCE public.%s AS %s;', q, ty), E'\n' ORDER BY q) FROM s),
    (SELECT string_agg(format(E'CREATE TABLE public.%s (\n%s\n);', t.q,
        (SELECT string_agg('  ' || quote_ident(a.attname) || ' ' || format_type(a.atttypid, a.atttypmod)
            || coalesce(' DEFAULT ' || pg_get_expr(d.adbin, d.adrelid), '') || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END, E',\n' ORDER BY a.attnum)
          FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
          WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped)), E'\n' ORDER BY t.relname) FROM t),
    (SELECT string_agg(format('ALTER TABLE public.%s ENABLE ROW LEVEL SECURITY;', q), E'\n' ORDER BY q) FROM t WHERE rls)),
  'post', concat_ws(E'\n',
    (SELECT string_agg(format('ALTER TABLE public.%s ADD CONSTRAINT %s %s;', q, n, def), E'\n' ORDER BY contype = 'f', contype <> 'p', q, conname) FROM con),
    (SELECT string_agg(pg_get_indexdef(i.indexrelid) || ';', E'\n' ORDER BY i.indexrelid::regclass::text) FROM pg_index i JOIN t ON t.oid = i.indrelid
      WHERE NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid AND k.contype IN ('p', 'u', 'x'))),
    (SELECT string_agg(format('ALTER SEQUENCE public.%s OWNED BY public.%s.%I;', s.q, t.q, a.attname), E'\n' ORDER BY s.q)
      FROM s JOIN pg_depend d ON d.objid = s.oid AND d.deptype = 'a' AND d.classid = 'pg_class'::regclass JOIN t ON t.oid = d.refobjid JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid),
    (SELECT string_agg(format(E'CREATE VIEW public.%I%s AS\n%s', c.relname, coalesce(' WITH (' || array_to_string(c.reloptions, ', ') || ')', ''), pg_get_viewdef(c.oid)), E'\n' ORDER BY c.oid)
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')),
    (SELECT string_agg(rtrim(pg_get_functiondef(oid)) || ';', E'\n' ORDER BY proname) FROM f),
    (SELECT string_agg(format('CREATE POLICY %I ON public.%I FOR %s TO %s%s%s;', policyname, tablename, cmd, array_to_string(roles, ', '),
        coalesce(' USING (' || qual || ')', ''), coalesce(' WITH CHECK (' || with_check || ')', '')), E'\n' ORDER BY tablename, policyname) FROM pg_policies WHERE schemaname = 'public'),
    -- Permisos: solo el servidor (migración 057).
    'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;',
    'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;',
    'GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;',
    'GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;',
    (SELECT string_agg(format(E'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated;\nGRANT EXECUTE ON FUNCTION %s TO service_role;', oid::regprocedure, oid::regprocedure), E'\n' ORDER BY proname) FROM f),
    (SELECT string_agg(format('INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES (%L, %L, %L, %L, %L) ON CONFLICT (id) DO NOTHING;', id, name, public, file_size_limit, allowed_mime_types), E'\n' ORDER BY id) FROM storage.buckets)))
$fn$;

CREATE OR REPLACE FUNCTION public.backup_export() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE r record; v jsonb; n bigint; tablas jsonb := '{}'; cuentas jsonb := '{}'; seqs jsonb := '{}';
BEGIN
  FOR r IN SELECT c.relname, c.relkind FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'S')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e') ORDER BY 1 LOOP
    IF r.relkind = 'S' THEN
      EXECUTE format('SELECT jsonb_build_array(last_value, is_called) FROM public.%I', r.relname) INTO v;
      seqs := seqs || jsonb_build_object(r.relname, v);
    ELSE
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(x)), ''[]''), count(*) FROM public.%I x', r.relname) INTO v, n;
      tablas := tablas || jsonb_build_object(r.relname, v);
      cuentas := cuentas || jsonb_build_object(r.relname, n);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('version', 1, 'creada', now(), 'estructura', public.backup_schema(), 'cuentas', cuentas, 'secuencias', seqs, 'tablas', tablas);
END $fn$;

REVOKE ALL ON FUNCTION public.backup_schema() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.backup_export() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backup_schema() TO service_role;
GRANT EXECUTE ON FUNCTION public.backup_export() TO service_role;

-- Contramigración:
-- DROP FUNCTION IF EXISTS public.backup_export();
-- DROP FUNCTION IF EXISTS public.backup_schema();
