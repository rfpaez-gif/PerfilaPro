-- 054 · Kit del Autónomo · Fase 2b: propuesta de factura.
--
-- Desde un presupuesto ACEPTADO, el autónomo prepara una propuesta de
-- factura: mismos conceptos e importes + sus datos fiscales + los del
-- cliente + retención de IRPF si factura a una empresa. NO es una factura
-- (PerfilaPro no emite facturas por el autónomo ni entra en Verifactu): es
-- el borrador que pasa a su programa de facturación o a su gestoría.
--
--   cards.datos_fiscales  {nombre, nif, direccion} del autónomo. Se guarda
--                         la primera vez para no pedírselo en cada factura.
--   quotes.factura        {cliente_nombre, cliente_nif, cliente_direccion,
--                          irpf, generated_at} de la última propuesta
--                         preparada desde ese presupuesto.
--
-- El NIF del cliente es dato del cliente final: mismo encargo de
-- tratamiento que el resto del presupuesto (052) y se borra con él.

ALTER TABLE cards  ADD COLUMN IF NOT EXISTS datos_fiscales jsonb;
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS factura jsonb;

-- Contramigración:
-- ALTER TABLE quotes DROP COLUMN IF EXISTS factura;
-- ALTER TABLE cards  DROP COLUMN IF EXISTS datos_fiscales;
