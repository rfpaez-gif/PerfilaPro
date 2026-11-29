-- 053 · Kit del Autónomo · quién puede hacer presupuestos.
--
-- Gratis: peticiones con fotos (Fase 1) y los 5 primeros presupuestos.
-- A partir del sexto, hace falta el Kit. Mientras no haya cobro en Stripe,
-- el Kit lo activa el founder a mano desde admin.html (acción set_kit de
-- admin-actions, password + TOTP, auditada). Cuando llegue la suscripción,
-- el webhook escribirá en estas mismas columnas con kit_source='stripe'.
--
--   kit_until      hasta cuándo tiene el Kit (NULL = no lo tiene)
--   kit_source     'prueba' (tarjeta de prueba, ilimitada) | 'manual' | 'stripe'
--   kit_free_used  presupuestos creados con la cuota gratis. Solo sube:
--                  borrar un presupuesto no devuelve el hueco.

ALTER TABLE cards ADD COLUMN IF NOT EXISTS kit_until timestamptz;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS kit_source text;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS kit_free_used integer NOT NULL DEFAULT 0;

DO $$ BEGIN
  ALTER TABLE cards ADD CONSTRAINT cards_kit_source_check
    CHECK (kit_source IS NULL OR kit_source IN ('prueba', 'manual', 'stripe'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Contramigración:
-- ALTER TABLE cards DROP CONSTRAINT IF EXISTS cards_kit_source_check;
-- ALTER TABLE cards DROP COLUMN IF EXISTS kit_free_used, DROP COLUMN IF EXISTS kit_source, DROP COLUMN IF EXISTS kit_until;
