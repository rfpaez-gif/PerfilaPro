-- Estructura completa de la base, sin datos, hasta la migración 058.
-- Sirve para montar la base de pruebas desde cero: primero este archivo y
-- después las migraciones 059 en adelante. Generado con backup_schema() (060).
-- NO ejecutar en producción.

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE SEQUENCE public.facturas_id_seq AS bigint;
CREATE SEQUENCE public.visits_id_seq AS bigint;
CREATE TABLE public.admin_audit_log (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  action text NOT NULL,
  entity_slug text NOT NULL,
  field text,
  old_value text,
  new_value text,
  ip text,
  created_at timestamp with time zone DEFAULT now()
);
CREATE TABLE public.agent_liquidations (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  agent_id uuid NOT NULL,
  period text NOT NULL,
  sales_count integer DEFAULT 0 NOT NULL,
  gross_amount numeric(10,2) DEFAULT 0 NOT NULL,
  commission_amount numeric(10,2) DEFAULT 0 NOT NULL,
  status text DEFAULT 'paid'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  paid_at timestamp with time zone,
  notes text
);
CREATE TABLE public.agents (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  code text NOT NULL,
  name text NOT NULL,
  email text NOT NULL,
  password_hash text NOT NULL,
  commission_rate numeric(5,2) DEFAULT 15 NOT NULL,
  parent_agent_id uuid,
  status text DEFAULT 'active'::text NOT NULL,
  nif text,
  address text,
  business_name text,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.b2b_leads (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  invite_token text DEFAULT encode(gen_random_bytes(24), 'hex'::text) NOT NULL,
  name text NOT NULL,
  company text NOT NULL,
  email text NOT NULL,
  team_size text NOT NULL,
  sector text NOT NULL,
  message text,
  idioma text DEFAULT 'es'::text NOT NULL,
  organization_id uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  redeemed_at timestamp with time zone,
  redeemed_card_slug text,
  plan_interes text,
  agent_code text,
  modalidad text
);
CREATE TABLE public.card_admins (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  email text NOT NULL,
  role text NOT NULL,
  edit_token text,
  edit_token_expires_at timestamp with time zone,
  invited_at timestamp with time zone DEFAULT now() NOT NULL,
  accepted_at timestamp with time zone,
  revoked_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  name text,
  dni text,
  phone text
);
CREATE TABLE public.card_consents (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  consent_type text NOT NULL,
  granted_by_email text NOT NULL,
  granted_by_role text NOT NULL,
  granted_at timestamp with time zone DEFAULT now() NOT NULL,
  ip_address inet,
  user_agent text,
  evidence_jsonb jsonb,
  related_club_id uuid,
  related_season text
);
CREATE TABLE public.card_documents (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  kind text NOT NULL,
  url text NOT NULL,
  uploaded_by text,
  uploaded_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.card_print_orders (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  organization_id uuid,
  season text,
  status text DEFAULT 'pending'::text NOT NULL,
  stripe_payment_intent_id text,
  shipping_address jsonb,
  tracking_carrier text,
  tracking_number text,
  nfc_uid text,
  amount_cents integer,
  kind text DEFAULT 'setup'::text NOT NULL,
  ordered_at timestamp with time zone DEFAULT now() NOT NULL,
  shipped_at timestamp with time zone,
  delivered_at timestamp with time zone,
  notes text
);
CREATE TABLE public.cards (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  slug text NOT NULL,
  nombre text NOT NULL,
  tagline text,
  whatsapp text,
  zona text,
  servicios jsonb DEFAULT '[]'::jsonb,
  foto_url text,
  plan text DEFAULT 'base'::text,
  status text DEFAULT 'pending'::text,
  stripe_payment_id text,
  created_at timestamp with time zone DEFAULT now(),
  expires_at timestamp with time zone DEFAULT (now() + '1 year'::interval),
  views integer DEFAULT 0,
  wa_clicks integer DEFAULT 0,
  foto text,
  stripe_session_id text,
  email text,
  phone text,
  refund_reason text,
  refunded_at timestamp with time zone,
  reminder_30_sent boolean DEFAULT false,
  reminder_15_sent boolean DEFAULT false,
  reminder_7_sent boolean DEFAULT false,
  telefono text,
  edit_token text,
  edit_token_expires_at timestamp with time zone,
  agent_code text,
  descripcion text,
  direccion text,
  edit_link_sent_at timestamp with time zone,
  directory_visible boolean DEFAULT false,
  category_id uuid,
  city_id uuid,
  city_slug text,
  profession_label text,
  profile_views integer DEFAULT 0,
  directory_featured boolean DEFAULT false,
  is_seed boolean DEFAULT false,
  deleted_at timestamp with time zone,
  organization_id uuid,
  kit_email_sent_at timestamp with time zone,
  specialty_custom text,
  cp text,
  ocupacion_code text,
  local_publico boolean DEFAULT false NOT NULL,
  idioma text DEFAULT 'es'::text NOT NULL,
  previous_organization_id uuid,
  offboarded_at timestamp with time zone,
  offboarded_by text,
  card_kind text DEFAULT 'autonomo'::text NOT NULL,
  birth_date_encrypted bytea,
  birth_year integer,
  gender text,
  public_card boolean DEFAULT true NOT NULL,
  doc_kind text,
  doc_number text,
  nationality text,
  kit_until timestamp with time zone,
  kit_source text,
  kit_free_used integer DEFAULT 0 NOT NULL,
  datos_fiscales jsonb,
  kit_stripe_customer_id text,
  kit_stripe_subscription_id text,
  kit_plan text
);
CREATE TABLE public.categories (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  sector text NOT NULL,
  sector_label text NOT NULL,
  specialty text NOT NULL,
  specialty_label text NOT NULL,
  meta_title text,
  meta_desc text,
  sort_order integer DEFAULT 0
);
CREATE TABLE public.cities (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL,
  slug text NOT NULL,
  province text NOT NULL,
  region text NOT NULL,
  population integer,
  active boolean DEFAULT true
);
CREATE TABLE public.club_teams (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  organization_id uuid NOT NULL,
  name text NOT NULL,
  category_id uuid,
  color text,
  sort_order integer DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  deleted_at timestamp with time zone,
  competition_id uuid,
  label text
);
CREATE TABLE public.club_transfers (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  from_org_id uuid,
  to_org_id uuid NOT NULL,
  requested_by_email text NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  season text NOT NULL,
  dorsal integer,
  "position" text,
  team_name text,
  note text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  resolved_at timestamp with time zone,
  resolved_by_email text
);
CREATE TABLE public.enrollment_campaigns (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  organization_id uuid NOT NULL,
  season text NOT NULL,
  public_token text NOT NULL,
  status text DEFAULT 'open'::text NOT NULL,
  matricula_cents integer,
  monthly_fee_cents integer,
  num_installments integer DEFAULT 9 NOT NULL,
  concepts_jsonb jsonb DEFAULT '{}'::jsonb NOT NULL,
  opens_at timestamp with time zone,
  closes_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.enrollment_charges (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  organization_id uuid NOT NULL,
  enrollment_campaign_id uuid,
  concepto text NOT NULL,
  amount_cents integer NOT NULL,
  currency text DEFAULT 'eur'::text NOT NULL,
  due_date date NOT NULL,
  status text DEFAULT 'scheduled'::text NOT NULL,
  application_fee_cents integer,
  stripe_payment_intent_id text,
  stripe_customer_id text,
  stripe_payment_method_id text,
  paid_at timestamp with time zone,
  attempts integer DEFAULT 0 NOT NULL,
  last_error text,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.expediente_matriz (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  organization_id uuid NOT NULL,
  modulo_id text NOT NULL,
  category_id uuid NOT NULL,
  aplica boolean DEFAULT false NOT NULL,
  periodicidad text DEFAULT 'inicial-final'::text NOT NULL,
  role_code text,
  variante_notas text DEFAULT ''::text NOT NULL,
  activated_at date,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.expediente_modulos (
  id text NOT NULL,
  orden integer NOT NULL,
  nombre_es text NOT NULL,
  default_role_code text,
  activo boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.external_payments (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  organization_id uuid NOT NULL,
  period text,
  amount_cents integer NOT NULL,
  currency text DEFAULT 'eur'::text NOT NULL,
  method text NOT NULL,
  recorded_by text NOT NULL,
  paid_at timestamp with time zone DEFAULT now() NOT NULL,
  receipt_number text,
  notes text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  concepto text
);
CREATE TABLE public.facturas (
  id bigint DEFAULT nextval('facturas_id_seq'::regclass) NOT NULL,
  numero_factura text NOT NULL,
  fecha timestamp with time zone NOT NULL,
  email_cliente text,
  nombre_cliente text,
  plan text NOT NULL,
  base_imponible numeric(10,2) NOT NULL,
  iva numeric(10,2) NOT NULL,
  total numeric(10,2) NOT NULL,
  stripe_session_id text,
  stripe_payment_id text,
  created_at timestamp with time zone DEFAULT now()
);
CREATE TABLE public.match_stats (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  organization_id uuid NOT NULL,
  season text NOT NULL,
  match_date date NOT NULL,
  opponent text,
  competition text,
  stats_jsonb jsonb DEFAULT '{}'::jsonb NOT NULL,
  recorded_by text,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.member_club_seasons (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  organization_id uuid NOT NULL,
  season text NOT NULL,
  role text NOT NULL,
  category_id uuid,
  team_name text,
  dorsal integer,
  "position" text,
  joined_at timestamp with time zone DEFAULT now() NOT NULL,
  left_at timestamp with time zone,
  exit_reason text,
  stats_jsonb jsonb DEFAULT '{}'::jsonb NOT NULL,
  closed_snapshot_jsonb jsonb,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  previous_club_name text,
  team_id uuid
);
CREATE TABLE public.ocupaciones (
  code text NOT NULL,
  name text NOT NULL,
  name_normalized text NOT NULL,
  sector_slug text NOT NULL,
  name_ca text
);
CREATE TABLE public.org_admin_roles (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  org_admin_id uuid NOT NULL,
  role_code text NOT NULL,
  team_id uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.org_admins (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  organization_id uuid NOT NULL,
  email text NOT NULL,
  name text,
  invited_at timestamp with time zone DEFAULT now() NOT NULL,
  accepted_at timestamp with time zone,
  revoked_at timestamp with time zone,
  last_login_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.org_invoices (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  organization_id uuid,
  stripe_invoice_id text NOT NULL,
  stripe_subscription_id text,
  amount_cents integer NOT NULL,
  currency text DEFAULT 'eur'::text NOT NULL,
  period_start timestamp with time zone,
  period_end timestamp with time zone,
  paid_at timestamp with time zone NOT NULL,
  agent_code text,
  tier text,
  cycle text,
  seats integer,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.org_roles (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  organization_id uuid NOT NULL,
  role_code text NOT NULL,
  label text,
  sort_order integer DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  deleted_at timestamp with time zone
);
CREATE TABLE public.organizations (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL,
  nif text,
  email text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  deleted_at timestamp with time zone,
  slug text,
  logo_url text,
  color_primary text,
  tagline text,
  address text,
  phone text,
  description text,
  website text,
  stats_token text,
  stats_token_expires_at timestamp with time zone,
  agent_code text,
  stripe_customer_id text,
  stripe_subscription_id text,
  tier text,
  cycle text,
  seats integer,
  subscription_status text,
  current_period_end timestamp with time zone,
  hide_branding boolean DEFAULT false NOT NULL,
  panel_last_login_at timestamp with time zone,
  kind text,
  sport text,
  stripe_connect_account_id text,
  stripe_connect_charges_enabled boolean DEFAULT false NOT NULL,
  stripe_connect_payouts_enabled boolean DEFAULT false NOT NULL,
  cantera_monthly_fee_cents integer,
  carnet_sponsor_url text,
  payment_iban text,
  payment_bizum text,
  payment_instructions text,
  region text
);
CREATE TABLE public.parent_subscriptions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  organization_id uuid NOT NULL,
  parent_email text NOT NULL,
  stripe_customer_id text,
  stripe_subscription_id text,
  amount_cents integer NOT NULL,
  application_fee_bps integer DEFAULT 0 NOT NULL,
  status text DEFAULT 'incomplete'::text NOT NULL,
  current_period_end timestamp with time zone,
  started_at timestamp with time zone DEFAULT now() NOT NULL,
  canceled_at timestamp with time zone,
  enrollment_campaign_id uuid,
  matricula_cents integer,
  matricula_paid_at timestamp with time zone
);
CREATE TABLE public.postal_codes (
  cp text NOT NULL,
  municipality_name text NOT NULL,
  province_slug text NOT NULL
);
CREATE TABLE public.quote_requests (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  nombre text NOT NULL,
  telefono text NOT NULL,
  direccion text,
  texto text,
  urgencia text DEFAULT 'semana'::text NOT NULL,
  fotos jsonb DEFAULT '[]'::jsonb NOT NULL,
  idioma text DEFAULT 'es'::text NOT NULL,
  estado text DEFAULT 'nueva'::text NOT NULL,
  info_ack_at timestamp with time zone NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone
);
CREATE TABLE public.quotes (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  card_slug text NOT NULL,
  request_id uuid,
  numero text NOT NULL,
  public_token text NOT NULL,
  cliente_nombre text,
  cliente_telefono text,
  cliente_direccion text,
  titulo text,
  partidas jsonb DEFAULT '[]'::jsonb NOT NULL,
  iva numeric(4,1) DEFAULT 21 NOT NULL,
  notas text,
  validez_dias integer DEFAULT 30 NOT NULL,
  estado text DEFAULT 'borrador'::text NOT NULL,
  ia jsonb,
  idioma text DEFAULT 'es'::text NOT NULL,
  sent_at timestamp with time zone,
  viewed_at timestamp with time zone,
  responded_at timestamp with time zone,
  respuesta_nota text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  factura jsonb,
  tipo text DEFAULT 'presupuesto'::text NOT NULL,
  fecha_trabajo date
);
CREATE TABLE public.settings (
  key text NOT NULL,
  value text
);
CREATE TABLE public.sports_categories (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  sport text NOT NULL,
  code text NOT NULL,
  display_name_es text NOT NULL,
  display_name_ca text,
  min_birth_year_offset integer,
  max_birth_year_offset integer,
  sort_order integer DEFAULT 0 NOT NULL
);
CREATE TABLE public.sports_competitions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  sport text DEFAULT 'futbol'::text NOT NULL,
  region text DEFAULT 'murcia'::text NOT NULL,
  gender text DEFAULT 'M'::text NOT NULL,
  category_group text NOT NULL,
  category_id uuid,
  name text NOT NULL,
  format text,
  sort_order integer DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.visits (
  id bigint DEFAULT nextval('visits_id_seq'::regclass) NOT NULL,
  slug text NOT NULL,
  visited_at timestamp with time zone DEFAULT now()
);
ALTER TABLE public.admin_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_liquidations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.b2b_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_print_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enrollment_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enrollment_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expediente_matriz ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expediente_modulos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facturas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_club_seasons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ocupaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_admin_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parent_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.postal_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sports_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sports_competitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_log ADD CONSTRAINT admin_audit_log_pkey PRIMARY KEY (id);
ALTER TABLE public.agent_liquidations ADD CONSTRAINT agent_liquidations_pkey PRIMARY KEY (id);
ALTER TABLE public.agents ADD CONSTRAINT agents_pkey PRIMARY KEY (id);
ALTER TABLE public.b2b_leads ADD CONSTRAINT b2b_leads_pkey PRIMARY KEY (id);
ALTER TABLE public.card_admins ADD CONSTRAINT card_admins_pkey PRIMARY KEY (id);
ALTER TABLE public.card_consents ADD CONSTRAINT card_consents_pkey PRIMARY KEY (id);
ALTER TABLE public.card_documents ADD CONSTRAINT card_documents_pkey PRIMARY KEY (id);
ALTER TABLE public.card_print_orders ADD CONSTRAINT card_print_orders_pkey PRIMARY KEY (id);
ALTER TABLE public.cards ADD CONSTRAINT cards_pkey PRIMARY KEY (id);
ALTER TABLE public.categories ADD CONSTRAINT categories_pkey PRIMARY KEY (id);
ALTER TABLE public.cities ADD CONSTRAINT cities_pkey PRIMARY KEY (id);
ALTER TABLE public.club_teams ADD CONSTRAINT club_teams_pkey PRIMARY KEY (id);
ALTER TABLE public.club_transfers ADD CONSTRAINT club_transfers_pkey PRIMARY KEY (id);
ALTER TABLE public.enrollment_campaigns ADD CONSTRAINT enrollment_campaigns_pkey PRIMARY KEY (id);
ALTER TABLE public.enrollment_charges ADD CONSTRAINT enrollment_charges_pkey PRIMARY KEY (id);
ALTER TABLE public.expediente_matriz ADD CONSTRAINT expediente_matriz_pkey PRIMARY KEY (id);
ALTER TABLE public.expediente_modulos ADD CONSTRAINT expediente_modulos_pkey PRIMARY KEY (id);
ALTER TABLE public.external_payments ADD CONSTRAINT external_payments_pkey PRIMARY KEY (id);
ALTER TABLE public.facturas ADD CONSTRAINT facturas_pkey PRIMARY KEY (id);
ALTER TABLE public.match_stats ADD CONSTRAINT match_stats_pkey PRIMARY KEY (id);
ALTER TABLE public.member_club_seasons ADD CONSTRAINT member_club_seasons_pkey PRIMARY KEY (id);
ALTER TABLE public.ocupaciones ADD CONSTRAINT ocupaciones_pkey PRIMARY KEY (code);
ALTER TABLE public.org_admin_roles ADD CONSTRAINT org_admin_roles_pkey PRIMARY KEY (id);
ALTER TABLE public.org_admins ADD CONSTRAINT org_admins_pkey PRIMARY KEY (id);
ALTER TABLE public.org_invoices ADD CONSTRAINT org_invoices_pkey PRIMARY KEY (id);
ALTER TABLE public.org_roles ADD CONSTRAINT org_roles_pkey PRIMARY KEY (id);
ALTER TABLE public.organizations ADD CONSTRAINT organizations_pkey PRIMARY KEY (id);
ALTER TABLE public.parent_subscriptions ADD CONSTRAINT parent_subscriptions_pkey PRIMARY KEY (id);
ALTER TABLE public.postal_codes ADD CONSTRAINT postal_codes_pkey PRIMARY KEY (cp);
ALTER TABLE public.quote_requests ADD CONSTRAINT quote_requests_pkey PRIMARY KEY (id);
ALTER TABLE public.quotes ADD CONSTRAINT quotes_pkey PRIMARY KEY (id);
ALTER TABLE public.settings ADD CONSTRAINT settings_pkey PRIMARY KEY (key);
ALTER TABLE public.sports_categories ADD CONSTRAINT sports_categories_pkey PRIMARY KEY (id);
ALTER TABLE public.sports_competitions ADD CONSTRAINT sports_competitions_pkey PRIMARY KEY (id);
ALTER TABLE public.visits ADD CONSTRAINT visits_pkey PRIMARY KEY (id);
ALTER TABLE public.agent_liquidations ADD CONSTRAINT agent_liquidations_agent_id_period_key UNIQUE (agent_id, period);
ALTER TABLE public.agents ADD CONSTRAINT agents_code_key UNIQUE (code);
ALTER TABLE public.agents ADD CONSTRAINT agents_email_key UNIQUE (email);
ALTER TABLE public.agents ADD CONSTRAINT agents_status_check CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])));
ALTER TABLE public.b2b_leads ADD CONSTRAINT b2b_leads_idioma_check CHECK ((idioma = ANY (ARRAY['es'::text, 'ca'::text])));
ALTER TABLE public.b2b_leads ADD CONSTRAINT b2b_leads_invite_token_key UNIQUE (invite_token);
ALTER TABLE public.b2b_leads ADD CONSTRAINT b2b_leads_modalidad_check CHECK (((modalidad IS NULL) OR (modalidad = ANY (ARRAY['masculino'::text, 'femenino'::text, 'mixto'::text, 'otro_deporte'::text]))));
ALTER TABLE public.b2b_leads ADD CONSTRAINT b2b_leads_plan_interes_check CHECK (((plan_interes IS NULL) OR (plan_interes = ANY (ARRAY['equipo'::text, 'organizacion'::text, 'enterprise'::text, 'no_se'::text]))));
ALTER TABLE public.card_admins ADD CONSTRAINT card_admins_card_slug_email_key UNIQUE (card_slug, email);
ALTER TABLE public.card_admins ADD CONSTRAINT card_admins_role_check CHECK ((role = ANY (ARRAY['tutor_legal'::text, 'tutor_secundario'::text, 'player_self'::text, 'club_admin'::text])));
ALTER TABLE public.card_consents ADD CONSTRAINT card_consents_granted_by_role_check CHECK ((granted_by_role = ANY (ARRAY['tutor_legal'::text, 'tutor_secundario'::text, 'player_self'::text, 'club_admin'::text, 'founder'::text])));
ALTER TABLE public.card_consents ADD CONSTRAINT card_consents_type_check CHECK ((consent_type = ANY (ARRAY['parental_initial'::text, 'data_processing'::text, 'public_visibility'::text, 'club_handoff'::text, 'image_rights'::text, 'transfer_to_player'::text])));
ALTER TABLE public.card_documents ADD CONSTRAINT card_documents_kind_check CHECK ((kind = ANY (ARRAY['dni'::text, 'libro_familia'::text, 'certificado_medico'::text, 'mutualidad'::text, 'otro'::text])));
ALTER TABLE public.card_print_orders ADD CONSTRAINT card_print_orders_kind_check CHECK ((kind = ANY (ARRAY['setup'::text, 'renewal'::text, 'replacement'::text])));
ALTER TABLE public.card_print_orders ADD CONSTRAINT card_print_orders_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text, 'sent_to_printer'::text, 'shipped'::text, 'delivered'::text, 'failed'::text, 'refunded'::text])));
ALTER TABLE public.cards ADD CONSTRAINT cards_birth_year_check CHECK (((birth_year IS NULL) OR ((birth_year >= 1900) AND (birth_year <= 2200))));
ALTER TABLE public.cards ADD CONSTRAINT cards_card_kind_check CHECK ((card_kind = ANY (ARRAY['autonomo'::text, 'player'::text, 'club_staff'::text])));
ALTER TABLE public.cards ADD CONSTRAINT cards_cp_format CHECK (((cp IS NULL) OR (cp ~ '^[0-9]{5}$'::text))) NOT VALID;
ALTER TABLE public.cards ADD CONSTRAINT cards_doc_kind_check CHECK (((doc_kind IS NULL) OR (doc_kind = ANY (ARRAY['dni'::text, 'nie'::text, 'pasaporte'::text, 'libro_familia'::text]))));
ALTER TABLE public.cards ADD CONSTRAINT cards_gender_check CHECK (((gender IS NULL) OR (gender = ANY (ARRAY['M'::text, 'F'::text, 'X'::text]))));
ALTER TABLE public.cards ADD CONSTRAINT cards_idioma_check CHECK ((idioma = ANY (ARRAY['es'::text, 'ca'::text])));
ALTER TABLE public.cards ADD CONSTRAINT cards_kit_plan_check CHECK (((kit_plan IS NULL) OR (kit_plan = ANY (ARRAY['mensual'::text, 'trimestral'::text, 'anual'::text]))));
ALTER TABLE public.cards ADD CONSTRAINT cards_kit_source_check CHECK (((kit_source IS NULL) OR (kit_source = ANY (ARRAY['prueba'::text, 'manual'::text, 'stripe'::text]))));
ALTER TABLE public.cards ADD CONSTRAINT cards_ocupacion_format CHECK (((ocupacion_code IS NULL) OR (ocupacion_code ~ '^[0-9]{8}$'::text))) NOT VALID;
ALTER TABLE public.cards ADD CONSTRAINT cards_offboarded_by_check CHECK (((offboarded_by IS NULL) OR (offboarded_by = ANY (ARRAY['client'::text, 'founder'::text]))));
ALTER TABLE public.cards ADD CONSTRAINT cards_plan_check CHECK ((plan = ANY (ARRAY['free'::text, 'base'::text, 'pro'::text, 'renovacion'::text, 'b2b'::text])));
ALTER TABLE public.cards ADD CONSTRAINT cards_slug_key UNIQUE (slug);
ALTER TABLE public.cards ADD CONSTRAINT cards_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'expired'::text])));
ALTER TABLE public.categories ADD CONSTRAINT categories_sector_specialty_key UNIQUE (sector, specialty);
ALTER TABLE public.cities ADD CONSTRAINT cities_slug_key UNIQUE (slug);
ALTER TABLE public.club_teams ADD CONSTRAINT club_teams_color_check CHECK (((color IS NULL) OR (color ~ '^#[0-9a-fA-F]{6}$'::text)));
ALTER TABLE public.club_transfers ADD CONSTRAINT club_transfers_dorsal_check CHECK (((dorsal IS NULL) OR (dorsal >= 0)));
ALTER TABLE public.club_transfers ADD CONSTRAINT club_transfers_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'cancelled'::text, 'rejected'::text])));
ALTER TABLE public.enrollment_campaigns ADD CONSTRAINT enrollment_campaigns_amounts_check CHECK ((((matricula_cents IS NULL) OR (matricula_cents >= 0)) AND ((monthly_fee_cents IS NULL) OR (monthly_fee_cents >= 0)) AND (num_installments >= 0)));
ALTER TABLE public.enrollment_campaigns ADD CONSTRAINT enrollment_campaigns_public_token_key UNIQUE (public_token);
ALTER TABLE public.enrollment_campaigns ADD CONSTRAINT enrollment_campaigns_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])));
ALTER TABLE public.enrollment_charges ADD CONSTRAINT enrollment_charges_amount_check CHECK ((amount_cents >= 0));
ALTER TABLE public.enrollment_charges ADD CONSTRAINT enrollment_charges_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'processing'::text, 'paid'::text, 'failed'::text, 'canceled'::text, 'manual'::text])));
ALTER TABLE public.expediente_matriz ADD CONSTRAINT expediente_matriz_periodicidad_check CHECK ((periodicidad = ANY (ARRAY['alta'::text, 'inicial-final'::text, 'trimestral'::text, 'mensual'::text, 'por-evento'::text, 'continua'::text])));
ALTER TABLE public.expediente_matriz ADD CONSTRAINT expediente_matriz_role_check CHECK (((role_code IS NULL) OR (role_code = ANY (ARRAY['direccion_deportiva'::text, 'coordinacion'::text, 'entrenador'::text, 'preparador'::text, 'fisio'::text, 'medico'::text, 'psicologia'::text, 'nutricion'::text, 'aula_academica'::text, 'analisis'::text, 'delegado'::text, 'directiva'::text]))));
ALTER TABLE public.external_payments ADD CONSTRAINT external_payments_amount_check CHECK ((amount_cents >= 0));
ALTER TABLE public.external_payments ADD CONSTRAINT external_payments_method_check CHECK ((method = ANY (ARRAY['bizum'::text, 'efectivo'::text, 'transferencia'::text, 'otro'::text])));
ALTER TABLE public.facturas ADD CONSTRAINT facturas_numero_factura_key UNIQUE (numero_factura);
ALTER TABLE public.member_club_seasons ADD CONSTRAINT member_club_seasons_closed_consistency CHECK ((((left_at IS NULL) AND (closed_snapshot_jsonb IS NULL) AND (exit_reason IS NULL)) OR (left_at IS NOT NULL)));
ALTER TABLE public.member_club_seasons ADD CONSTRAINT member_club_seasons_dorsal_only_player CHECK (((dorsal IS NULL) OR (role = 'jugador'::text)));
ALTER TABLE public.member_club_seasons ADD CONSTRAINT member_club_seasons_exit_reason_check CHECK (((exit_reason IS NULL) OR (exit_reason = ANY (ARRAY['fichaje'::text, 'baja'::text, 'fin_temporada'::text, 'expulsion'::text, 'baja_voluntaria'::text, 'cese_actividad'::text]))));
ALTER TABLE public.member_club_seasons ADD CONSTRAINT member_club_seasons_role_check CHECK ((role = ANY (ARRAY['jugador'::text, 'entrenador'::text, 'delegado'::text, 'medico'::text, 'fisio'::text, 'preparador'::text, 'presidente'::text, 'directiva'::text, 'otro'::text])));
ALTER TABLE public.ocupaciones ADD CONSTRAINT ocupaciones_code_check CHECK ((code ~ '^[0-9]{8}$'::text));
ALTER TABLE public.ocupaciones ADD CONSTRAINT ocupaciones_sector_slug_check CHECK ((sector_slug = ANY (ARRAY['oficios'::text, 'salud'::text, 'educacion'::text, 'comercial'::text, 'belleza'::text, 'reforma'::text, 'hosteleria'::text, 'tech'::text, 'legal'::text, 'jardineria'::text, 'transporte'::text, 'fotografia'::text, 'eventos'::text, 'automocion'::text, 'seguridad'::text, 'cuidados'::text, 'fitness'::text, 'turismo'::text, 'comercio'::text, 'otro'::text])));
ALTER TABLE public.org_admin_roles ADD CONSTRAINT org_admin_roles_role_check CHECK ((role_code = ANY (ARRAY['direccion_deportiva'::text, 'coordinacion'::text, 'entrenador'::text, 'preparador'::text, 'fisio'::text, 'medico'::text, 'psicologia'::text, 'nutricion'::text, 'aula_academica'::text, 'analisis'::text, 'delegado'::text, 'directiva'::text])));
ALTER TABLE public.org_invoices ADD CONSTRAINT org_invoices_stripe_invoice_id_key UNIQUE (stripe_invoice_id);
ALTER TABLE public.org_roles ADD CONSTRAINT org_roles_role_check CHECK ((role_code = ANY (ARRAY['direccion_deportiva'::text, 'coordinacion'::text, 'entrenador'::text, 'preparador'::text, 'fisio'::text, 'medico'::text, 'psicologia'::text, 'nutricion'::text, 'aula_academica'::text, 'analisis'::text, 'delegado'::text, 'directiva'::text])));
ALTER TABLE public.organizations ADD CONSTRAINT organizations_cantera_fee_check CHECK (((cantera_monthly_fee_cents IS NULL) OR (cantera_monthly_fee_cents >= 0)));
ALTER TABLE public.organizations ADD CONSTRAINT organizations_color_primary_check CHECK (((color_primary IS NULL) OR (color_primary ~ '^#[0-9a-fA-F]{6}$'::text)));
ALTER TABLE public.organizations ADD CONSTRAINT organizations_cycle_check CHECK (((cycle IS NULL) OR (cycle = ANY (ARRAY['monthly'::text, 'annual'::text]))));
ALTER TABLE public.organizations ADD CONSTRAINT organizations_kind_check CHECK (((kind IS NULL) OR (kind = ANY (ARRAY['business'::text, 'sports_club'::text]))));
ALTER TABLE public.organizations ADD CONSTRAINT organizations_tier_check CHECK (((tier IS NULL) OR (tier = ANY (ARRAY['team'::text, 'org'::text, 'enterprise'::text]))));
ALTER TABLE public.parent_subscriptions ADD CONSTRAINT parent_subscriptions_matricula_check CHECK (((matricula_cents IS NULL) OR (matricula_cents >= 0)));
ALTER TABLE public.parent_subscriptions ADD CONSTRAINT parent_subscriptions_stripe_subscription_id_key UNIQUE (stripe_subscription_id);
ALTER TABLE public.postal_codes ADD CONSTRAINT postal_codes_cp_check CHECK ((cp ~ '^[0-9]{5}$'::text));
ALTER TABLE public.quote_requests ADD CONSTRAINT quote_requests_direccion_check CHECK (((direccion IS NULL) OR (char_length(direccion) <= 160)));
ALTER TABLE public.quote_requests ADD CONSTRAINT quote_requests_estado_check CHECK ((estado = ANY (ARRAY['nueva'::text, 'vista'::text, 'respondida'::text, 'descartada'::text])));
ALTER TABLE public.quote_requests ADD CONSTRAINT quote_requests_idioma_check CHECK ((idioma = ANY (ARRAY['es'::text, 'ca'::text])));
ALTER TABLE public.quote_requests ADD CONSTRAINT quote_requests_nombre_check CHECK (((char_length(nombre) >= 1) AND (char_length(nombre) <= 80)));
ALTER TABLE public.quote_requests ADD CONSTRAINT quote_requests_telefono_check CHECK (((char_length(telefono) >= 9) AND (char_length(telefono) <= 20)));
ALTER TABLE public.quote_requests ADD CONSTRAINT quote_requests_texto_check CHECK (((texto IS NULL) OR (char_length(texto) <= 1500)));
ALTER TABLE public.quote_requests ADD CONSTRAINT quote_requests_urgencia_check CHECK ((urgencia = ANY (ARRAY['urgente'::text, 'semana'::text, 'sin_prisa'::text])));
ALTER TABLE public.quotes ADD CONSTRAINT quotes_cliente_direccion_check CHECK (((cliente_direccion IS NULL) OR (char_length(cliente_direccion) <= 160)));
ALTER TABLE public.quotes ADD CONSTRAINT quotes_cliente_nombre_check CHECK (((cliente_nombre IS NULL) OR (char_length(cliente_nombre) <= 80)));
ALTER TABLE public.quotes ADD CONSTRAINT quotes_cliente_telefono_check CHECK (((cliente_telefono IS NULL) OR (char_length(cliente_telefono) <= 20)));
ALTER TABLE public.quotes ADD CONSTRAINT quotes_estado_check CHECK ((estado = ANY (ARRAY['borrador'::text, 'enviado'::text, 'visto'::text, 'aceptado'::text, 'rechazado'::text])));
ALTER TABLE public.quotes ADD CONSTRAINT quotes_idioma_check CHECK ((idioma = ANY (ARRAY['es'::text, 'ca'::text])));
ALTER TABLE public.quotes ADD CONSTRAINT quotes_iva_check CHECK ((iva = ANY (ARRAY[(0)::numeric, (4)::numeric, (10)::numeric, (21)::numeric])));
ALTER TABLE public.quotes ADD CONSTRAINT quotes_notas_check CHECK (((notas IS NULL) OR (char_length(notas) <= 1000)));
ALTER TABLE public.quotes ADD CONSTRAINT quotes_respuesta_nota_check CHECK (((respuesta_nota IS NULL) OR (char_length(respuesta_nota) <= 500)));
ALTER TABLE public.quotes ADD CONSTRAINT quotes_tipo_check CHECK ((tipo = ANY (ARRAY['presupuesto'::text, 'nota'::text])));
ALTER TABLE public.quotes ADD CONSTRAINT quotes_titulo_check CHECK (((titulo IS NULL) OR (char_length(titulo) <= 120)));
ALTER TABLE public.quotes ADD CONSTRAINT quotes_validez_dias_check CHECK (((validez_dias >= 1) AND (validez_dias <= 365)));
ALTER TABLE public.sports_categories ADD CONSTRAINT sports_categories_sport_code_key UNIQUE (sport, code);
ALTER TABLE public.sports_competitions ADD CONSTRAINT sports_competitions_gender_check CHECK ((gender = ANY (ARRAY['M'::text, 'F'::text, 'X'::text])));
ALTER TABLE public.agent_liquidations ADD CONSTRAINT agent_liquidations_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents(id) ON DELETE CASCADE;
ALTER TABLE public.agents ADD CONSTRAINT agents_parent_agent_id_fkey FOREIGN KEY (parent_agent_id) REFERENCES agents(id) ON DELETE SET NULL;
ALTER TABLE public.b2b_leads ADD CONSTRAINT b2b_leads_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE SET NULL;
ALTER TABLE public.b2b_leads ADD CONSTRAINT b2b_leads_redeemed_card_slug_fkey FOREIGN KEY (redeemed_card_slug) REFERENCES cards(slug) ON DELETE SET NULL;
ALTER TABLE public.card_admins ADD CONSTRAINT card_admins_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug) ON DELETE CASCADE;
ALTER TABLE public.card_consents ADD CONSTRAINT card_consents_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug) ON DELETE RESTRICT;
ALTER TABLE public.card_consents ADD CONSTRAINT card_consents_related_club_id_fkey FOREIGN KEY (related_club_id) REFERENCES organizations(id);
ALTER TABLE public.card_documents ADD CONSTRAINT card_documents_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug) ON DELETE CASCADE;
ALTER TABLE public.card_print_orders ADD CONSTRAINT card_print_orders_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug);
ALTER TABLE public.card_print_orders ADD CONSTRAINT card_print_orders_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.cards ADD CONSTRAINT cards_agent_code_fkey FOREIGN KEY (agent_code) REFERENCES agents(code) ON DELETE SET NULL;
ALTER TABLE public.cards ADD CONSTRAINT cards_category_id_fkey FOREIGN KEY (category_id) REFERENCES categories(id);
ALTER TABLE public.cards ADD CONSTRAINT cards_city_id_fkey FOREIGN KEY (city_id) REFERENCES cities(id);
ALTER TABLE public.cards ADD CONSTRAINT cards_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.cards ADD CONSTRAINT cards_previous_organization_id_fkey FOREIGN KEY (previous_organization_id) REFERENCES organizations(id) ON DELETE SET NULL;
ALTER TABLE public.club_teams ADD CONSTRAINT club_teams_category_id_fkey FOREIGN KEY (category_id) REFERENCES sports_categories(id);
ALTER TABLE public.club_teams ADD CONSTRAINT club_teams_competition_id_fkey FOREIGN KEY (competition_id) REFERENCES sports_competitions(id);
ALTER TABLE public.club_teams ADD CONSTRAINT club_teams_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.club_transfers ADD CONSTRAINT club_transfers_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug) ON DELETE CASCADE;
ALTER TABLE public.club_transfers ADD CONSTRAINT club_transfers_from_org_id_fkey FOREIGN KEY (from_org_id) REFERENCES organizations(id);
ALTER TABLE public.club_transfers ADD CONSTRAINT club_transfers_to_org_id_fkey FOREIGN KEY (to_org_id) REFERENCES organizations(id);
ALTER TABLE public.enrollment_campaigns ADD CONSTRAINT enrollment_campaigns_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.enrollment_charges ADD CONSTRAINT enrollment_charges_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug);
ALTER TABLE public.enrollment_charges ADD CONSTRAINT enrollment_charges_enrollment_campaign_id_fkey FOREIGN KEY (enrollment_campaign_id) REFERENCES enrollment_campaigns(id);
ALTER TABLE public.enrollment_charges ADD CONSTRAINT enrollment_charges_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.expediente_matriz ADD CONSTRAINT expediente_matriz_category_id_fkey FOREIGN KEY (category_id) REFERENCES sports_categories(id);
ALTER TABLE public.expediente_matriz ADD CONSTRAINT expediente_matriz_modulo_id_fkey FOREIGN KEY (modulo_id) REFERENCES expediente_modulos(id);
ALTER TABLE public.expediente_matriz ADD CONSTRAINT expediente_matriz_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.external_payments ADD CONSTRAINT external_payments_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug);
ALTER TABLE public.external_payments ADD CONSTRAINT external_payments_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.match_stats ADD CONSTRAINT match_stats_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug);
ALTER TABLE public.match_stats ADD CONSTRAINT match_stats_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.member_club_seasons ADD CONSTRAINT member_club_seasons_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug) ON DELETE CASCADE;
ALTER TABLE public.member_club_seasons ADD CONSTRAINT member_club_seasons_category_id_fkey FOREIGN KEY (category_id) REFERENCES sports_categories(id);
ALTER TABLE public.member_club_seasons ADD CONSTRAINT member_club_seasons_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.member_club_seasons ADD CONSTRAINT member_club_seasons_team_id_fkey FOREIGN KEY (team_id) REFERENCES club_teams(id) ON DELETE SET NULL;
ALTER TABLE public.org_admin_roles ADD CONSTRAINT org_admin_roles_org_admin_id_fkey FOREIGN KEY (org_admin_id) REFERENCES org_admins(id) ON DELETE CASCADE;
ALTER TABLE public.org_admin_roles ADD CONSTRAINT org_admin_roles_team_id_fkey FOREIGN KEY (team_id) REFERENCES club_teams(id) ON DELETE CASCADE;
ALTER TABLE public.org_admins ADD CONSTRAINT org_admins_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.org_invoices ADD CONSTRAINT org_invoices_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.org_roles ADD CONSTRAINT org_roles_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.parent_subscriptions ADD CONSTRAINT parent_subscriptions_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug);
ALTER TABLE public.parent_subscriptions ADD CONSTRAINT parent_subscriptions_enrollment_campaign_id_fkey FOREIGN KEY (enrollment_campaign_id) REFERENCES enrollment_campaigns(id);
ALTER TABLE public.parent_subscriptions ADD CONSTRAINT parent_subscriptions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
ALTER TABLE public.postal_codes ADD CONSTRAINT postal_codes_province_slug_fkey FOREIGN KEY (province_slug) REFERENCES cities(slug);
ALTER TABLE public.quote_requests ADD CONSTRAINT quote_requests_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE public.quotes ADD CONSTRAINT quotes_card_slug_fkey FOREIGN KEY (card_slug) REFERENCES cards(slug) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE public.quotes ADD CONSTRAINT quotes_request_id_fkey FOREIGN KEY (request_id) REFERENCES quote_requests(id) ON DELETE SET NULL;
ALTER TABLE public.sports_competitions ADD CONSTRAINT sports_competitions_category_id_fkey FOREIGN KEY (category_id) REFERENCES sports_categories(id);
CREATE INDEX b2b_leads_agent_code_pending_idx ON public.b2b_leads USING btree (agent_code) WHERE ((agent_code IS NOT NULL) AND (redeemed_at IS NULL));
CREATE INDEX b2b_leads_email_idx ON public.b2b_leads USING btree (email);
CREATE INDEX b2b_leads_modalidad_pending_idx ON public.b2b_leads USING btree (modalidad) WHERE ((modalidad IS NOT NULL) AND (redeemed_at IS NULL));
CREATE INDEX b2b_leads_redeemed_idx ON public.b2b_leads USING btree (redeemed_at) WHERE (redeemed_at IS NULL);
CREATE INDEX b2b_leads_token_idx ON public.b2b_leads USING btree (invite_token);
CREATE UNIQUE INDEX cards_kit_subscription_idx ON public.cards USING btree (kit_stripe_subscription_id) WHERE (kit_stripe_subscription_id IS NOT NULL);
CREATE INDEX cards_recently_offboarded_idx ON public.cards USING btree (previous_organization_id, offboarded_at DESC) WHERE (offboarded_at IS NOT NULL);
CREATE INDEX idx_card_admins_card_active ON public.card_admins USING btree (card_slug) WHERE (revoked_at IS NULL);
CREATE UNIQUE INDEX idx_card_admins_edit_token ON public.card_admins USING btree (edit_token) WHERE ((edit_token IS NOT NULL) AND (revoked_at IS NULL));
CREATE INDEX idx_card_consents_card ON public.card_consents USING btree (card_slug, granted_at DESC);
CREATE INDEX idx_card_consents_type ON public.card_consents USING btree (consent_type, granted_at DESC);
CREATE INDEX idx_card_documents_slug ON public.card_documents USING btree (card_slug);
CREATE INDEX idx_cards_active_slug ON public.cards USING btree (slug) WHERE (deleted_at IS NULL);
CREATE INDEX idx_cards_agent_code ON public.cards USING btree (agent_code);
CREATE INDEX idx_cards_category ON public.cards USING btree (category_id) WHERE (category_id IS NOT NULL);
CREATE INDEX idx_cards_city_slug ON public.cards USING btree (city_slug) WHERE (city_slug IS NOT NULL);
CREATE INDEX idx_cards_directory ON public.cards USING btree (directory_visible, status);
CREATE INDEX idx_cards_kind_active ON public.cards USING btree (card_kind, organization_id) WHERE (deleted_at IS NULL);
CREATE INDEX idx_cards_organization ON public.cards USING btree (organization_id) WHERE (organization_id IS NOT NULL);
CREATE INDEX idx_cards_seed ON public.cards USING btree (is_seed) WHERE (is_seed = true);
CREATE INDEX idx_cards_slug ON public.cards USING btree (slug);
CREATE INDEX idx_cards_status ON public.cards USING btree (status);
CREATE INDEX idx_categories_sector ON public.categories USING btree (sector);
CREATE INDEX idx_cities_slug ON public.cities USING btree (slug);
CREATE UNIQUE INDEX idx_club_teams_name ON public.club_teams USING btree (organization_id, lower(name)) WHERE (deleted_at IS NULL);
CREATE INDEX idx_club_teams_org ON public.club_teams USING btree (organization_id, sort_order) WHERE (deleted_at IS NULL);
CREATE INDEX idx_club_transfers_from_org ON public.club_transfers USING btree (from_org_id, status);
CREATE UNIQUE INDEX idx_club_transfers_pending_card ON public.club_transfers USING btree (card_slug) WHERE (status = 'pending'::text);
CREATE INDEX idx_club_transfers_to_org ON public.club_transfers USING btree (to_org_id, status);
CREATE UNIQUE INDEX idx_enrollment_campaign_open_unique ON public.enrollment_campaigns USING btree (organization_id, season) WHERE (status = 'open'::text);
CREATE INDEX idx_enrollment_campaigns_org ON public.enrollment_campaigns USING btree (organization_id);
CREATE INDEX idx_enrollment_charges_card ON public.enrollment_charges USING btree (card_slug, due_date);
CREATE INDEX idx_enrollment_charges_club ON public.enrollment_charges USING btree (organization_id, due_date DESC);
CREATE INDEX idx_enrollment_charges_due ON public.enrollment_charges USING btree (due_date) WHERE (status = 'scheduled'::text);
CREATE UNIQUE INDEX idx_enrollment_charges_pi ON public.enrollment_charges USING btree (stripe_payment_intent_id) WHERE (stripe_payment_intent_id IS NOT NULL);
CREATE INDEX idx_expediente_matriz_club ON public.expediente_matriz USING btree (organization_id) WHERE (aplica = true);
CREATE UNIQUE INDEX idx_expediente_matriz_unica ON public.expediente_matriz USING btree (organization_id, modulo_id, category_id);
CREATE INDEX idx_external_payments_card ON public.external_payments USING btree (card_slug, paid_at DESC);
CREATE INDEX idx_external_payments_club ON public.external_payments USING btree (organization_id, paid_at DESC);
CREATE UNIQUE INDEX idx_external_payments_receipt ON public.external_payments USING btree (receipt_number) WHERE (receipt_number IS NOT NULL);
CREATE INDEX idx_match_stats_card_season ON public.match_stats USING btree (card_slug, season, match_date DESC);
CREATE INDEX idx_match_stats_club ON public.match_stats USING btree (organization_id, match_date DESC);
CREATE UNIQUE INDEX idx_member_active_per_club_role ON public.member_club_seasons USING btree (card_slug, organization_id, role) WHERE (left_at IS NULL);
CREATE INDEX idx_member_by_card_history ON public.member_club_seasons USING btree (card_slug, joined_at DESC);
CREATE INDEX idx_member_by_club_active ON public.member_club_seasons USING btree (organization_id, role, category_id) WHERE (left_at IS NULL);
CREATE INDEX idx_member_seasons_team ON public.member_club_seasons USING btree (team_id) WHERE (team_id IS NOT NULL);
CREATE INDEX idx_ocupaciones_name_trgm ON public.ocupaciones USING gin (name_normalized gin_trgm_ops);
CREATE INDEX idx_ocupaciones_sector ON public.ocupaciones USING btree (sector_slug);
CREATE INDEX idx_org_admin_roles_admin ON public.org_admin_roles USING btree (org_admin_id);
CREATE UNIQUE INDEX idx_org_admin_roles_allteams ON public.org_admin_roles USING btree (org_admin_id, role_code) WHERE (team_id IS NULL);
CREATE UNIQUE INDEX idx_org_admin_roles_team ON public.org_admin_roles USING btree (org_admin_id, role_code, team_id) WHERE (team_id IS NOT NULL);
CREATE INDEX idx_org_admins_email ON public.org_admins USING btree (email) WHERE (revoked_at IS NULL);
CREATE UNIQUE INDEX idx_org_admins_email_active ON public.org_admins USING btree (organization_id, email) WHERE (revoked_at IS NULL);
CREATE INDEX idx_org_admins_org ON public.org_admins USING btree (organization_id);
CREATE INDEX idx_org_invoices_agent_code ON public.org_invoices USING btree (agent_code, paid_at DESC) WHERE (agent_code IS NOT NULL);
CREATE INDEX idx_org_invoices_org ON public.org_invoices USING btree (organization_id, paid_at DESC);
CREATE INDEX idx_org_invoices_subscription ON public.org_invoices USING btree (stripe_subscription_id) WHERE (stripe_subscription_id IS NOT NULL);
CREATE UNIQUE INDEX idx_org_roles_active ON public.org_roles USING btree (organization_id, role_code) WHERE (deleted_at IS NULL);
CREATE INDEX idx_organizations_agent_code ON public.organizations USING btree (agent_code) WHERE ((agent_code IS NOT NULL) AND (deleted_at IS NULL));
CREATE UNIQUE INDEX idx_organizations_slug ON public.organizations USING btree (slug) WHERE ((slug IS NOT NULL) AND (deleted_at IS NULL));
CREATE INDEX idx_organizations_sports_club ON public.organizations USING btree (sport) WHERE ((kind = 'sports_club'::text) AND (deleted_at IS NULL));
CREATE INDEX idx_organizations_stripe_connect ON public.organizations USING btree (stripe_connect_account_id) WHERE (stripe_connect_account_id IS NOT NULL);
CREATE INDEX idx_organizations_stripe_customer_id ON public.organizations USING btree (stripe_customer_id) WHERE (stripe_customer_id IS NOT NULL);
CREATE UNIQUE INDEX idx_organizations_stripe_subscription_id ON public.organizations USING btree (stripe_subscription_id) WHERE (stripe_subscription_id IS NOT NULL);
CREATE INDEX idx_parent_subs_card ON public.parent_subscriptions USING btree (card_slug) WHERE (canceled_at IS NULL);
CREATE INDEX idx_parent_subs_club ON public.parent_subscriptions USING btree (organization_id) WHERE (canceled_at IS NULL);
CREATE UNIQUE INDEX idx_player_active_globally ON public.member_club_seasons USING btree (card_slug) WHERE ((left_at IS NULL) AND (role = 'jugador'::text));
CREATE INDEX idx_postal_codes_province ON public.postal_codes USING btree (province_slug);
CREATE INDEX idx_print_orders_club ON public.card_print_orders USING btree (organization_id, status);
CREATE UNIQUE INDEX idx_print_orders_nfc_uid ON public.card_print_orders USING btree (nfc_uid) WHERE (nfc_uid IS NOT NULL);
CREATE INDEX idx_print_orders_status ON public.card_print_orders USING btree (status, ordered_at DESC);
CREATE INDEX idx_quote_requests_card ON public.quote_requests USING btree (card_slug, created_at DESC);
CREATE INDEX idx_quote_requests_created ON public.quote_requests USING btree (created_at);
CREATE INDEX idx_sports_categories_sport ON public.sports_categories USING btree (sport, sort_order);
CREATE INDEX idx_sports_competitions_list ON public.sports_competitions USING btree (sport, region, sort_order);
CREATE UNIQUE INDEX idx_sports_competitions_unique ON public.sports_competitions USING btree (sport, region, gender, name);
CREATE INDEX organizations_email_active_idx ON public.organizations USING btree (email) WHERE ((email IS NOT NULL) AND (deleted_at IS NULL));
CREATE INDEX organizations_region_idx ON public.organizations USING btree (region) WHERE ((region IS NOT NULL) AND (deleted_at IS NULL));
CREATE UNIQUE INDEX organizations_stats_token_idx ON public.organizations USING btree (stats_token) WHERE (stats_token IS NOT NULL);
CREATE INDEX quotes_card_created_idx ON public.quotes USING btree (card_slug, created_at DESC);
CREATE UNIQUE INDEX quotes_card_numero_idx ON public.quotes USING btree (card_slug, numero);
CREATE UNIQUE INDEX quotes_public_token_idx ON public.quotes USING btree (public_token);
CREATE INDEX quotes_request_idx ON public.quotes USING btree (request_id) WHERE (request_id IS NOT NULL);
CREATE INDEX visits_slug_idx ON public.visits USING btree (slug);
CREATE INDEX visits_visited_at_idx ON public.visits USING btree (visited_at);
ALTER SEQUENCE public.facturas_id_seq OWNED BY public.facturas.id;
ALTER SEQUENCE public.visits_id_seq OWNED BY public.visits.id;
CREATE VIEW public.directory_public WITH (security_invoker=on) AS
 SELECT c.slug,
    c.nombre,
    c.tagline,
    c.foto_url,
    c.whatsapp,
    c.plan,
    c.stripe_session_id,
    c.profile_views,
    c.directory_featured,
    c.city_slug,
    cat.sector,
    cat.sector_label,
    cat.specialty,
    cat.specialty_label,
    ci.name AS city_name,
    ci.province
   FROM ((cards c
     JOIN categories cat ON ((c.category_id = cat.id)))
     LEFT JOIN cities ci ON ((ci.slug = c.city_slug)))
  WHERE ((c.directory_visible = true) AND (c.status = 'active'::text));
CREATE OR REPLACE FUNCTION public.cantera_close_membership(p_card_slug text, p_exit_reason text, p_actor_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_old member_club_seasons%ROWTYPE;
BEGIN
  SELECT * INTO v_old FROM member_club_seasons
    WHERE card_slug = p_card_slug AND left_at IS NULL AND role = 'jugador'
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'no_active_membership'; END IF;

  UPDATE member_club_seasons
    SET left_at = now(),
        exit_reason = p_exit_reason,
        closed_snapshot_jsonb = jsonb_build_object(
          'dorsal', v_old.dorsal, 'position', v_old.position,
          'category_id', v_old.category_id, 'team_name', v_old.team_name,
          'stats', v_old.stats_jsonb, 'organization_id', v_old.organization_id,
          'season', v_old.season)
    WHERE id = v_old.id;

  UPDATE cards SET organization_id = NULL WHERE slug = p_card_slug;

  UPDATE club_transfers SET status = 'cancelled', resolved_at = now()
    WHERE card_slug = p_card_slug AND status = 'pending';

  RETURN jsonb_build_object('ok', true, 'closed_membership_id', v_old.id);
END;
$function$
;
CREATE OR REPLACE FUNCTION public.cantera_execute_transfer(p_transfer_id uuid, p_actor_email text, p_actor_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t            club_transfers%ROWTYPE;
  v_old        member_club_seasons%ROWTYPE;
  v_new_id     uuid;
  v_category   uuid;
  v_season_yr  int;
BEGIN
  SELECT * INTO t FROM club_transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transfer_not_found'; END IF;
  IF t.status <> 'pending' THEN RAISE EXCEPTION 'transfer_not_pending'; END IF;

  SELECT * INTO v_old FROM member_club_seasons
    WHERE card_slug = t.card_slug AND left_at IS NULL AND role = 'jugador'
    FOR UPDATE;
  IF FOUND THEN
    UPDATE member_club_seasons
      SET left_at = now(),
          exit_reason = 'fichaje',
          closed_snapshot_jsonb = jsonb_build_object(
            'dorsal', v_old.dorsal, 'position', v_old.position,
            'category_id', v_old.category_id, 'team_name', v_old.team_name,
            'stats', v_old.stats_jsonb, 'organization_id', v_old.organization_id,
            'season', v_old.season)
      WHERE id = v_old.id;
  END IF;

  v_season_yr := split_part(t.season, '-', 1)::int;
  SELECT sc.id INTO v_category
    FROM cards c
    JOIN organizations o  ON o.id = t.to_org_id
    JOIN sports_categories sc ON sc.sport = o.sport
   WHERE c.slug = t.card_slug
     AND c.birth_year IS NOT NULL
     AND c.birth_year BETWEEN (v_season_yr + sc.min_birth_year_offset)
                          AND (v_season_yr + sc.max_birth_year_offset)
   ORDER BY sc.sort_order
   LIMIT 1;

  INSERT INTO member_club_seasons
    (card_slug, organization_id, season, role, category_id, team_name, dorsal, position)
    VALUES (t.card_slug, t.to_org_id, t.season, 'jugador', v_category, t.team_name, t.dorsal, t.position)
    RETURNING id INTO v_new_id;

  UPDATE cards SET organization_id = t.to_org_id WHERE slug = t.card_slug;

  INSERT INTO card_consents
    (card_slug, consent_type, granted_by_email, granted_by_role, related_club_id, related_season)
    VALUES (t.card_slug, 'club_handoff', p_actor_email, p_actor_role, t.from_org_id, t.season);

  UPDATE club_transfers
    SET status = 'accepted', resolved_at = now(), resolved_by_email = p_actor_email
    WHERE id = t.id;

  RETURN jsonb_build_object('ok', true, 'new_membership_id', v_new_id, 'category_id', v_category);
END;
$function$
;
CREATE POLICY sports_categories_read ON public.sports_categories FOR SELECT TO public USING (true);
CREATE POLICY sports_competitions_read ON public.sports_competitions FOR SELECT TO public USING (true);
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
REVOKE ALL ON FUNCTION cantera_close_membership(text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION cantera_close_membership(text,text,text) TO service_role;
REVOKE ALL ON FUNCTION cantera_execute_transfer(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION cantera_execute_transfer(uuid,text,text) TO service_role;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('Avatars', 'Avatars', 't', '2097152', '{image/jpeg,image/png,image/webp,image/svg+xml}') ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('fotos', 'fotos', 't', '2097152', '{image/jpeg,image/png,image/webp}') ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('QuoteRequests', 'QuoteRequests', 'f', '1048576', '{image/jpeg,image/png,image/webp}') ON CONFLICT (id) DO NOTHING;
