-- 052 · Kit del Autónomo · Fase 2a: presupuestos del autónomo.
--
-- La petición (051, quote_requests) es lo que MANDA el cliente.
-- El presupuesto (esta tabla) es lo que RESPONDE el autónomo: líneas con
-- precio, IVA y total, que el cliente ve en /q/:public_token y puede
-- aceptar o rechazar. NO es una factura: el PDF lleva «Propuesta de
-- presupuesto · no es una factura», así PerfilaPro no emite facturas por
-- el autónomo ni entra en Verifactu.
--
-- Datos del cliente final: el autónomo es responsable y PerfilaPro
-- encargado (igual que 051). Se borran con la cuenta (CASCADE) y el cron
-- purge-quote-requests elimina los presupuestos de más de 365 días.

CREATE TABLE IF NOT EXISTS quotes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_slug         text NOT NULL REFERENCES cards(slug) ON DELETE CASCADE ON UPDATE CASCADE,
  request_id        uuid REFERENCES quote_requests(id) ON DELETE SET NULL,
  numero            text NOT NULL,
  public_token      text NOT NULL,
  cliente_nombre    text CHECK (cliente_nombre IS NULL OR char_length(cliente_nombre) <= 80),
  cliente_telefono  text CHECK (cliente_telefono IS NULL OR char_length(cliente_telefono) <= 20),
  cliente_direccion text CHECK (cliente_direccion IS NULL OR char_length(cliente_direccion) <= 160),
  titulo            text CHECK (titulo IS NULL OR char_length(titulo) <= 120),
  partidas          jsonb NOT NULL DEFAULT '[]'::jsonb,
  iva               numeric(4,1) NOT NULL DEFAULT 21 CHECK (iva IN (0, 4, 10, 21)),
  notas             text CHECK (notas IS NULL OR char_length(notas) <= 1000),
  validez_dias      integer NOT NULL DEFAULT 30 CHECK (validez_dias BETWEEN 1 AND 365),
  estado            text NOT NULL DEFAULT 'borrador'
                    CHECK (estado IN ('borrador', 'enviado', 'visto', 'aceptado', 'rechazado')),
  ia                jsonb,              -- {model, dudas[], ms} si el borrador lo propuso la IA
  idioma            text NOT NULL DEFAULT 'es' CHECK (idioma IN ('es', 'ca')),
  sent_at           timestamptz,
  viewed_at         timestamptz,
  responded_at      timestamptz,
  respuesta_nota    text CHECK (respuesta_nota IS NULL OR char_length(respuesta_nota) <= 500),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS quotes_public_token_idx ON quotes (public_token);
CREATE UNIQUE INDEX IF NOT EXISTS quotes_card_numero_idx ON quotes (card_slug, numero);
CREATE INDEX IF NOT EXISTS quotes_card_created_idx ON quotes (card_slug, created_at DESC);
CREATE INDEX IF NOT EXISTS quotes_request_idx ON quotes (request_id) WHERE request_id IS NOT NULL;

ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON quotes FROM anon, authenticated;

-- Contramigración:
-- DROP TABLE IF EXISTS quotes;
