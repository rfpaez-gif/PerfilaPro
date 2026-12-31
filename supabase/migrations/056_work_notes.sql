-- 056 · Kit del Autónomo: «Factura» de un trabajo ya hecho (propuesta de
-- factura; internamente 'nota', su primer nombre).
--
-- Hermana del presupuesto para trabajos YA HECHOS: mismas líneas, IVA y
-- total, pero sin validez ni aceptación del cliente. No es una factura.
-- Comparte tabla, editor, enlace /q/:token y cuota gratis con el presupuesto.
--
--   tipo           'presupuesto' (por defecto) | 'nota'
--   fecha_trabajo  día en que se hizo el trabajo (solo notas)

ALTER TABLE quotes ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'presupuesto'
  CHECK (tipo IN ('presupuesto', 'nota'));
ALTER TABLE quotes ADD COLUMN IF NOT EXISTS fecha_trabajo date;

-- Contramigración:
-- ALTER TABLE quotes DROP COLUMN IF EXISTS fecha_trabajo;
-- ALTER TABLE quotes DROP COLUMN IF EXISTS tipo;
