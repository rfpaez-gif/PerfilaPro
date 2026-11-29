-- 055 · Kit del Autónomo · cobro por Stripe (suscripción).
--
-- Planes (lib/kit.PLANS), IVA incluido: mensual 8 €, trimestral 20 €,
-- anual 60 €. El autónomo se suscribe desde su editor (kit-checkout) y
-- gestiona o cancela desde el portal de Stripe (kit-portal). El webhook
-- escribe en las columnas de la 053: kit_until = fin del periodo pagado y
-- kit_source = 'stripe'. Al cancelar, el Kit sigue activo hasta el final
-- del periodo ya pagado.
--
--   kit_stripe_customer_id      cliente de Stripe (para el portal)
--   kit_stripe_subscription_id  suscripción vigente
--   kit_plan                    'mensual' | 'trimestral' | 'anual'

ALTER TABLE cards ADD COLUMN IF NOT EXISTS kit_stripe_customer_id text;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS kit_stripe_subscription_id text;
ALTER TABLE cards ADD COLUMN IF NOT EXISTS kit_plan text;

DO $$ BEGIN
  ALTER TABLE cards ADD CONSTRAINT cards_kit_plan_check
    CHECK (kit_plan IS NULL OR kit_plan IN ('mensual', 'trimestral', 'anual'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS cards_kit_subscription_idx
  ON cards (kit_stripe_subscription_id) WHERE kit_stripe_subscription_id IS NOT NULL;

-- Contramigración:
-- DROP INDEX IF EXISTS cards_kit_subscription_idx;
-- ALTER TABLE cards DROP CONSTRAINT IF EXISTS cards_kit_plan_check;
-- ALTER TABLE cards DROP COLUMN IF EXISTS kit_plan,
--   DROP COLUMN IF EXISTS kit_stripe_subscription_id, DROP COLUMN IF EXISTS kit_stripe_customer_id;
