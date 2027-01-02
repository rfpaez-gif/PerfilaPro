# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **Revisión previa al lanzamiento**: el estado por fases está en `ESTADO.md`. Actualízalo y súbelo a la rama al cerrar cada punto, aunque no esté todo; lo que bloquee o necesite a Rafa va arriba del todo. El repositorio es público: ni claves, ni datos personales, ni fallos de seguridad sin corregir.

## Commands

```bash
# Run all tests (single pass)
npm test

# Run tests in watch mode
npm run test:watch

# Run a single test file
npx vitest@1.6.0 run tests/stripe-webhook.test.js

# Deploy happens automatically via Netlify on push to main
```

> Note: `vitest` is not in PATH — always use `npx vitest@1.6.0 run` directly.

> **CI / deploy split**: the test suite runs in GitHub Actions (`.github/workflows/ci.yml`) on every PR and push to `main` — that is the quality gate. Netlify's build command is a no-op (`echo …`); it only publishes `public/` + bundles the functions. Tests are deliberately NOT the Netlify build command anymore: running 1650 tests inside Netlify's build container made production deploys fragile (Node version / memory / native-dep drift broke deploys with healthy code).

## Qué está encendido

PerfilaPro se queda en **presupuestos, proformas y mini web**. Lo demás (clubes, equipos y su panel, agentes, directorio, planes de tarjeta con sus avisos, subastas y pruebas internas) está **apagado, no borrado**:

- **Funciones**: su `exports.handler` pasa por `lib/carriles.apagado()`, que devuelve 410, lleva a la portada si es una página o no hace nada si es programada. `CARRILES_ANTIGUOS=1` las enciende.
- **Páginas sueltas**: bloque «Carriles apagados» de `netlify.toml` (302 a la portada). Para encenderlas hay que quitarlo.
- **Siguen vivos a propósito**: `stripe-webhook` (un cobro antiguo debe quedar apuntado), `export-data`, `delete-account`, las purgas, las copias, `/c/:slug` y `/p/:slug`.

Lo que sigue describe también esos carriles. Una función nueva que no sea de presupuestos debe pasar por `apagado()`; `tests/carriles.test.js` vigila qué queda a cada lado.

## Architecture

PerfilaPro is a **serverless digital business card platform** deployed on Netlify. It has no build step — `public/` is served as-is and Netlify Functions handle all backend logic.

### Request flow

1. **Landing page** (`public/index.html`) — user fills a form with professional data (name, sector, services, WhatsApp, zone) and selects a plan (Base 90 days / Pro 365 days).
2. **`create-checkout`** — receives the form POST, builds a Stripe Checkout session with all user data packed into `session.metadata` (Stripe metadata values must be strings, so `servicios` is JSON-serialised), and returns the Checkout URL.
   - **Bizum**: `create-checkout` (autónomo Base/Pro) y `create-setup-fee-checkout` (carnet del club, cuenta plataforma) son pagos one-shot puros (`mode:'payment'`, sin `payment_method_types` explícito → usan los métodos automáticos del Dashboard de Stripe). Por eso **Bizum se activa sin tocar código**: basta habilitarlo en el Dashboard de Stripe (medios de pago de la cuenta plataforma) y aparece solo en estos checkouts. Bizum NO entra en `create-org-checkout`/`create-parent-checkout` (suscripciones recurrentes) — no guarda mandato. El único checkout que lista métodos explícitos es el plan de cantera (ver `lib/enrollment-checkout`).
3. **Stripe** processes payment and fires a webhook.
4. **`stripe-webhook`** — verifies the Stripe signature, reads metadata from the session, upserts a row in Supabase `cards` table, generates the printable card PDF + QR PNG + invoice PDF (all non-blocking), and sends a confirmation email via Resend with the three assets attached and the kit re-download links embedded.
5. **`card`** — serves `/c/:slug` routes. Reads the card from Supabase, renders a self-contained HTML page (services list, WhatsApp button, QR code for paid plans), logs the visit, and provides client-side PNG export and vCard download.

### Key design decisions

- **All user data travels through Stripe metadata** — the checkout function serialises `servicios` as a JSON string because Stripe metadata values must be strings.
- **Slug is derived from name** at checkout time (normalised, lowercased, max 40 chars) and is the primary key for cards.
- **`card.js` renders HTML server-side** — no frontend framework, pure template string. The QR code is a base64 data URL generated with the `qrcode` package.
- **Dependency injection for testability** — most functions export `makeHandler(deps)` so tests inject mocks without touching env vars or real clients. Functions that use this pattern: `stripe-webhook`, `admin-actions`, `admin-agents`, `agent-auth`, `agent-data`, `legal-settings`, `edit-card`, `send-edit-link`, `remind-expiry`, `weekly-stats`, `resend-invoice`, `export-data`, `delete-account`, `download-card`, `download-qr`.
- **Edit tokens** — after payment, users receive a 32-byte hex token (64 chars) via email with a 7-day TTL. `send-edit-link` regenerates tokens on demand with a 10-minute rate limit and always returns HTTP 200 to prevent email enumeration.

### Supabase schema

**`cards` table** — one row per professional card:
- `slug` (PK), `nombre`, `tagline`, `whatsapp`, `zona`, `servicios` (jsonb), `foto_url`, `plan`, `status`, `stripe_session_id`, `expires_at`, `email`, `phone`, `refund_reason`, `refunded_at`
- Edit flow extra fields: `edit_token`, `edit_token_expires_at`, `edit_link_sent_at`, `reminder_30_sent`, `reminder_15_sent`, `reminder_7_sent`
- Soft-delete + B2B defensive fields (Sprint 1, migration 007): `deleted_at`, `organization_id` (FK → `organizations.id`, NULL until phase 3 lands).
- Kit tracking (migration 011): `kit_email_sent_at` — timestamp del último envío del welcome email post-pago con tarjeta + QR + factura. Lo setea `stripe-webhook` en el envío inicial; lo refresca `resend-kit` cuando un admin reenvía desde el panel.
- Dirección física + visibilidad (migración 015 + `direccion` desde 003): `direccion` (text, nullable) y `local_publico` (boolean, default false). El render público en `/c/:slug` solo muestra la dirección + link a Google Maps cuando **ambos** están activos — un autónomo a domicilio queda con `local_publico=false` por defecto y nunca expone su casa aunque rellene el campo. El toggle vive en alta.html (Step 3) y editar.html. Backend fuerza `local_publico=false` si la dirección viene vacía o solo whitespace.

**`organizations` table** — usado por la página B2B demo `/e/:slug` (migración 019). Empty hasta que se crea la primera org desde admin:
- `id` (PK), `name`, `nif`, `email`, `created_at`, `deleted_at` (originales de migración 007)
- Branding (migración 019): `slug` text UNIQUE (índice parcial donde `slug IS NOT NULL AND deleted_at IS NULL`), `logo_url` text (whitelist Supabase storage en backend), `color_primary` text con CHECK `^#[0-9a-fA-F]{6}$`, `tagline` text (máx 140 chars, lo limita el backend).
- Contacto físico para tarjeta de visita B2B (migración 023): `address` text (máx 200, sanitizado en backend), `phone` text (máx 40). Sin CHECK a nivel DB. Sirven de **fallback** para la tarjeta de visita 85×55mm del miembro cuando éste no rellena su propia `cards.direccion` — caso típico: despacho con sede única que reparte tarjetas a 20 empleados con la misma dirección.
- Bloque "Acerca de" en `/e/:slug` (migración 026): `description` text (máx 500, sanitizado en backend) y `website` text (validado con `new URL()`, solo http(s), máx 200). Se renderizan en `<section class="pp-org-about">` entre el hero y el grid de profesionales — párrafo de description sobre fondo claro y lista de contactos con iconos (📞 ✉ 🌐 📍) que combina `phone`, `email`, `website` y `address`. El bloque entero se omite si los cinco campos están vacíos: orgs que no rellenen nada extra ven `/e/:slug` exactamente igual que antes. `email` (existente desde 007) queda editable desde el form del Studio (antes solo SQL directo). El campo `slug` se bloquea como read-only al editar para no romper URLs ya repartidas (emails de invite, QR impresos, enlaces externos).
- Panel privado de estadísticas (migración 027): `stats_token` text (32-byte hex / 64 chars) + `stats_token_expires_at` timestamptz, con unique partial index sobre `stats_token` cuando no es NULL. Token generado/refrescado por admin-orgs `org_get_stats_link` (TTL 90 días), expuesto en `/e/:slug/stats?token=…`. Sin tocar el resto del flujo público.

**`settings` table** — key/value store for site config:
- `key` (PK), `value`
- Used for legal identity data: `legal_name`, `legal_nif`, `legal_address`, `legal_email`

**`facturas` table** — invoice records:
- `id`, `numero` (e.g. `FAC-2024-0001`), `slug`, `pdf_base64`, `created_at`
- Numbers auto-increment per year via `getNextInvoiceNumber()`

**`agents` table** — sales agent accounts:
- `id`, `code`, `name`, `email`, `password_hash`, `commission_rate`, `parent_agent_id`, `nif`, `address`, `business_name`, `created_at`

**`agent_liquidations` table** — commission payment records:
- `id`, `agent_id`, `period` (YYYY-MM), `paid_at`

**`visits` table** — card view log (non-blocking inserts):
- `id`, `slug`, `visited_at`

### Admin panel (`public/admin.html`)

Protected by `ADMIN_PASSWORD` env var sent as `x-admin-password` header. Optionally enforces TOTP 2FA via `ADMIN_TOTP_SECRET` (RFC 6238, ±1 step clock-skew tolerance). Rate-limited to 10 failed auth attempts per 15-minute window per IP before returning 429.

Calls:
- `admin-data` (GET) — stats + full card list ordered by `created_at` desc
- `admin-actions` (POST) — `reactivate`, `extend`, `refund` actions per card
- `legal-settings` (GET/POST) — read/write legal identity data
- `admin-invoices` (GET) — list invoices or download a PDF by number
- `resend-invoice` (POST) — re-send invoice PDF to card's email
- `resend-kit` (POST) — re-send the full post-payment email (welcome + tarjeta PDF + QR PNG + factura). Updates `cards.kit_email_sent_at`. Same auth as `resend-invoice` (password + TOTP). Visible in the cards table as "📦 Kit" button with a tooltip showing how long ago the last kit was sent.
- `admin-agents` (GET/POST) — manage agent accounts and liquidations

### Agent portal (`public/agente.html`, `public/agente-login.html`)

Agents log in with email + password; `agent-auth` returns a JWT (7-day TTL, HS256). Subsequent calls send `Authorization: Bearer <token>`.

`agent-data` returns the agent profile plus a monthly commission breakdown — distinguishing own sales from sub-agent sales, applying a fixed 5% L2-on-L1 override rate.

**Tabs Autónomos / B2B** (Bloque D · UI agente): el portal organiza la información en dos pestañas con el mismo chrome (topbar + liquidaciones compartidas al pie):

- **Autónomos** — enlace de referido tradicional (`${siteUrl}/?ref=${code}`) + KPIs (tarjetas vendidas, ventas red, comisión pendiente combinada cards+B2B) + resumen mensual filtrado a periodos con cards + tabla últimas tarjetas. Misma información que mostraba el portal pre-Bloque D, sólo recolocada.
- **B2B** — dos enlaces de captación con copy-to-clipboard (`${siteUrl}/es/empresas?via=${code}` + `${siteUrl}/ca/empresas?via=${code}`) que el agente comparte con organizaciones + KPIs B2B (orgs activas, MRR estimado dividiendo annual÷12, número de facturas recientes) + resumen mensual filtrado a periodos con facturas B2B + tabla de orgs (nombre · plan tier·cycle · seats · status · renueva) + tabla últimas facturas (paid_at · org_id · tier·cycle · seats · importe).

Los counts en las pestañas (`Autónomos N` / `B2B M`) reflejan `summary.total_sales` y `summary.org_count` para que un agente con sólo un carril sepa de un vistazo dónde tiene cartera. La tabla de liquidaciones queda **fuera de tabs** porque agrega ambos carriles en `commission_amount`.

**Atribución comercial B2B** (Bloque D · captura `?via=`): cuando un agente comparte `/es/empresas?via=agent-XXX` con una organización, el landing JS (en ambos idiomas) valida con `/^[A-Za-z0-9_-]{2,40}$/`, persiste el código en `localStorage.pp_b2b_via` (sobrevive a navegaciones posteriores sin query param) y lo inyecta como `<input type="hidden" name="via">` en el form del lead. `lead-b2b.js` acepta `body.via` o el alias `body.agent_code`, lo persiste en `b2b_leads.agent_code` (migración 030, columna nullable + índice parcial sobre pendientes) y lo añade a la fila *"Referido por"* del email interno al inbox. El Studio (`admin-orgs.html`) pinta un pill verde con el código en la fila del lead. Atribuciones malformadas se silencian (200 sin attribution) — un share link forjado no debe bloquear un lead legítimo. **Carry-over automático (Phase 2 · Bloque D)**: cuando el founder asocia un lead a una org desde el Studio (acción `leads_assign`), si el lead trae `agent_code` y la org **aún no tiene atribución**, el backend copia el código a `organizations.agent_code` sin que el founder lo teclee — cerrando la cadena `b2b_leads.agent_code → organizations.agent_code → org_invoices.agent_code → agent-data.org_commission`. No pisa una atribución existente (p.ej. la que fijó `?via=` en el checkout Stripe) y es best-effort (si el UPDATE de la org falla, la asociación del lead ya quedó hecha). El toast del Studio confirma el carry-over (`agent_code_carried`). El snapshot histórico a `org_invoices.agent_code` lo sigue haciendo el webhook `invoice.paid` leyendo el estado actual de la org.

### Card editing (`public/editar.html`)

Users land here from the edit link in their confirmation or reminder emails. The page calls:
- `edit-card` GET — returns sanitised card data (strips token fields)
- `edit-card` POST — updates allowed fields after sanitisation (`stripTags`, phone/email cleaning)
- `upload-avatar` POST `{slug, token, base64}` — same auth as `edit-card`; checks the real file signature (JPG/PNG/WebP ≤2 MB), 20 req / 10 min / IP, stores in Supabase `Avatars` bucket, returns public URL. Only Supabase storage URLs are accepted for `foto_url`.

**Hook B2B post-completación** (`lib/team-kit.js`): cuando un miembro B2B (card con `organization_id` + `plan='b2b'`) hace su PRIMER POST a `edit-card` (gated por `cards.kit_email_sent_at IS NULL`), `edit-card` dispara `sendTeamKit` después del UPDATE. Genera la tarjeta de visita 85×55mm con los datos reales del miembro (foto + WhatsApp ya rellenados), la adjunta al email y envía el welcome kit B2B con branding de la org (logo + `color_primary` + nombre bajo "Equipo de"). Paralelo al kit post-pago autónomo (`stripe-webhook → buildEmail()`) pero recortado: **sin factura adjunta** (paga la org, no el miembro), **sin QR PNG suelto** (el QR ya va en la tarjeta), **sin sección "plan / activa hasta"** (el miembro no tiene plan propio). Marca `cards.kit_email_sent_at` en éxito para no re-enviar en saves posteriores. Si el send falla, queda NULL y el admin puede reenviar desde el panel. Email sólo se dispara después de update exitoso del carril B2B locked (que ya exige WhatsApp obligatorio), así que la tarjeta nunca sale con datos a medias.

### Renovación self-service (renew-checkout.js)

Vía comercial específica para autónomos de pago (Base/Pro) cuya tarjeta se acerca a caducar. Antes de esto, el único aviso que le llegaba al cliente (`remind-expiry.js`, 30/15/7 días antes) tenía un CTA que apuntaba a la landing genérica de alta — el cliente tenía que rellenar el formulario completo desde cero como si fuera nuevo, sin que el sistema discriminara que ya tenía tarjeta.

**Flujo**:
1. `remind-expiry.js` incluye `edit_token` en la query de cards y construye el CTA como `${siteUrl}/${lang}/editar?slug=&token=#renewBanner` en vez de `${siteUrl}/${lang}/`.
2. `public/{es,ca}/editar.html` pinta un banner `#renewBanner` (distinto del `#freeBanner` de alta) cuando la card es autónoma de pago (`stripe_session_id` o `kit_email_sent_at` presentes, `plan` en `base|pro|renovacion`, sin `organization_id`) y `expires_at` cae dentro de los próximos 35 días (cubre los tres umbrales de email + margen; también se muestra si ya caducó).
3. El botón del banner llama a `POST /api/renew-checkout { slug, token }` — mismo auth que `edit-card` (slug + edit_token, sin TTL en el token original de bienvenida; 7 días si fue regenerado por `send-edit-link`). Valida que la card sea autónoma (`card_kind`), no B2B, con un plan renovable y `status='active'`, y abre un Stripe Checkout (`mode:'payment'`) con `STRIPE_PRICE_RENOVACION` y `metadata.kind='renewal'`.
4. `stripe-webhook.js` enruta `checkout.session.completed` con `metadata.kind='renewal'` a `handleRenewalCheckout` (definida en el propio `stripe-webhook.js`, no un lib aparte, porque reusa `sendConfirmationEmail`/`buildPDF`/`PLAN_INFO` ya importados ahí). A diferencia del carril de alta, **no crea una card nueva** — hace `UPDATE` sobre la misma fila: `plan='renovacion'`, `expires_at` = fecha de caducidad actual + 365 días (o desde hoy si ya había caducado, para no regalar días muertos), reactiva los tres `reminder_X_sent → false` para el siguiente ciclo, genera factura (`PLAN_INFO.renovacion` = 5€/12 meses) y reenvía el email de confirmación con prefix `[Renovación]`/`[Renovació]`. Idempotente: si `stripe_session_id` de la card ya coincide con la sesión del evento (replay del webhook), no vuelve a extender.

**Por qué esto y no reusar `create-checkout`**: el precio de renovación (5€) es distinto del precio de alta (9€/19€) — es un precio de fidelización, no el precio de entrada — y el flujo no debe pedir de nuevo nombre/sector/WhatsApp/servicios: la card ya existe, solo se extiende. Reusar el checkout de alta habría creado una fila duplicada o forzado al cliente a repetir el formulario.

**Env var**: `STRIPE_PRICE_RENOVACION` — si no está configurada, `renew-checkout` devuelve 503 y el banner de renovación llama al endpoint pero recibe el error (no rompe la página, solo no permite pagar hasta que el founder cree el Price en Stripe Dashboard).

### GDPR endpoints

Both endpoints reuse the same `edit_token` mechanism as `edit-card` (32-byte hex, 7-day TTL), so the user only needs the link in their confirmation/reminder email to exercise their rights.

- `export-data` GET (`/api/export-data?slug=&token=`) — returns a JSON download (`Content-Disposition: attachment`) with the full card record (minus `edit_token*` fields), all `visits` rows for that slug, and all `facturas` metadata (number + date, no PDF binary).
- `delete-account` POST (`/api/delete-account` with `{slug, token}`) — hard-deletes `visits`, then `facturas`, then the `cards` row, in that order. Returns `{ok: true}` on success or `500` on the first failing step (no partial state moves forward).

### Scheduled functions

| Function | Schedule | Purpose |
|---|---|---|
| `remind-expiry` | Daily at 09:00 | Sends expiry reminder emails at 30, 15, and 7 days before expiry. Marks `reminder_X_sent` to prevent duplicates. Skips the founder's cards (`FOUNDER_REPORT_EMAIL`, via `lib/founder.isFounderEmail`) without marking the flag. |
| `weekly-stats` | Mondays at 09:00 | Sends Pro-plan cards a visit count summary (7-day + 30-day). Adaptive message based on traffic volume. Skips the founder's cards (`FOUNDER_REPORT_EMAIL`) — they're covered by `founder-cards-report` and were eating the Resend daily quota. |
| `backup-db` | Daily at 02:20 | Copia de toda la base, cifrada con `BACKUP_PASSPHRASE`, en Netlify Blobs (30 días). Ver «Copias y entorno de pruebas». |
| `purge-quote-requests` | Daily at 03:30 | Kit · borra las `quote_requests` (y sus fotos del bucket `QuoteRequests`) con más de 60 días, los presupuestos sin aceptar y borradores con más de 365, los trabajos del registro al acabar el quinto año siguiente, y los de cuentas soft-deleted. No toca los `demo-*`. |
| `founder-cards-report` | Day 1 of each month at 07:10 | Email al founder (`FOUNDER_REPORT_EMAIL`, uno o varios separados por coma; sin ella no hace nada) con las tarjetas que tienen su email —las de prueba—: plan, estado, Kit, fecha de alta y visitas (total y última), de menos a más visitas. Las visitas incluyen las del propio founder. No borra nada. La lista de emails vive en `lib/founder.js` (`founderEmails`/`isFounderEmail`); los emails que el usuario pide (alta, edición, kit, factura, presupuestos) no la miran. |
| `charge-due-enrollment-concepts` | Daily at 06:00 | CANTERA · cobra los `enrollment_charges` `scheduled` vencidos con mandato guardado (PaymentIntent off-session en la cuenta Connect del club, con application_fee). Idempotente por `idempotencyKey` por cargo. Gateado por `CANTERA_VERTICAL_ACTIVE`. |

### Portada (`/es/` + `/ca/`) · mensaje del 31/12

Un solo mensaje para autónomos de oficio (electricistas, fontaneros, pintores, albañiles): «Presupuesto y factura, antes de subir a la furgo.» y dos botones, «Presupuesto · antes del trabajo» y «Factura · el trabajo ya está hecho» (`data-qs-doc="factura"`; el alta acaba en `&doc=factura`), con «5 gratis, entre presupuestos y facturas. Sin tarjeta.» y la aclaración de que la factura sale como proforma (no quitarla: el titular dice «factura»). No se promete «en un clic»: solo es cierto al pasar del presupuesto aceptado a la proforma. Orden: `#portada` → `#ejemplos` (cuatro perfiles de ejemplo, cada uno con su presupuesto `/q/<token>?p=1` y su mini web `/c/demo-*`) → `#kit` (tres pasos, valen para los dos documentos) → `#gestoria` (proforma y registro de ejemplo) → `#precios` (Gratis, 8 €, 20 €, 60 €) → `#mini-web` (corta) → `#preguntas` → `#empezar` → pie. «Materiales con foto» aún no se anuncia: antes hay que probarlo con albaranes reales. Los botones de la cabecera, los pasos y el cierre dicen «Empieza gratis»; en móvil el de la cabecera solo aparece al hacer scroll (`body.is-scrolled`, lo pone `quick-signup.js`). Estilos en `public/styles/kit-landing.css`. Fuera: el selector Oficios/Servicios (`landing-mode.js`, borrado), equipos, empresas y agentes.

**Alta dentro de la portada** (`<form id="alta" data-qs hidden>`, `public/js/quick-signup.js`): el botón «Haz tu primer presupuesto» (o cualquier enlace a `#alta`) despliega el formulario de dos pasos: (1) nombre + oficio (chips con los cuatro oficios + texto libre con autocompletado SEPE), (2) WhatsApp + CP + email. Envía a `/api/register-free` y, al terminar, lleva directamente a `/{es,ca}/presupuestos?slug=&token=&nuevo=primero` (`firstQuoteUrl`): lo primero que ve el autónomo es «Tu primer presupuesto». `/alta` (paso a paso) hace lo mismo. Eventos PostHog: `quick_signup_opened`, `quick_signup_started`, `signup_step_view`, `signup_completed_*`.

**Perfiles de ejemplo** (`demo-electricista`, `demo-fontanero`, `demo-pintor`, `demo-albanil`, email del founder, Kit `prueba`): sus presupuestos (`public_token` `e1ec7a1c…0001`–`…0004`, estado `enviado`). La portada en catalán usa sus copias en catalán (`demo-electricista-ca`, `demo-lampista-ca`, `demo-pintor-ca`, `demo-paleta-ca`, `idioma='ca'`, presupuestos `…0011`–`…0014`); si cambias un ejemplo, cambia los dos. Todos se abren siempre como vista previa (sin botones ni cambio a «visto») con un aviso «Perfil de ejemplo» que lleva a `/#alta`; la franja de `/c/demo-*` dice «¿Eres profesional? Haz tu primer presupuesto →» y es lo único de la mini web que lleva al alta: «Pedir presupuesto con fotos» abre el formulario de cliente en modo ejemplo (`ejemplo:true` en `GET /api/quote-request`; no hace POST, y el POST a un `demo-*` da 404) y WhatsApp muestra un aviso. Debajo del oficio lleva la etiqueta «Perfil de ejemplo». `tests/quote-cliente.test.js` lo vigila.

**Presupuesto que empieza el autónomo** (`quotes` `create` sin `request_id`): el autónomo cuenta el trabajo, añade hasta 4 fotos (no se guardan, solo van a la IA) y los datos del cliente; con `ai:true` la IA prepara el borrador. `/presupuestos?nuevo=1` abre ese formulario; el editor lo enlaza con «+ Hacer un presupuesto». Cada presupuesto lleva la mini web: enlace en `/q/:token` y QR en el PDF (si `public_card` no es `false`).

**Medidas del Kit** (`lib/kit-metrics.computeKitFunnel`, servidas por `admin-data` como `funnel` y pintadas arriba en `admin.html`): altas, primer presupuesto creado, primer enviado y segundo en 7 días. Solo recuentos; fuera ejemplos, equipos/clubes y founder.

**Planes de tarjeta (9 €/19 €/5 €)**: siguen en Stripe y en el código, pero no se enseñan (`SHOW_CARD_PLANS=false` en `editar.html`; términos y bienvenida hablan de Gratis + Kit).

### Pedir presupuesto con fotos (Kit del Autónomo · Fase 1)

> **Estado actual del Kit + siguiente tarea** (decisión del 29/11: un solo producto de pago, el Kit; fuera los planes de 9 €/19 €/5 €): ver `docs/kit-handoff.md`. Leerlo al arrancar un hilo nuevo sobre el Kit.

Primera pieza del Kit del Autónomo: en la mini web `/c/:slug` aparece un botón «Pedir presupuesto con fotos» que lleva a `/{es,ca}/presupuesto?c=slug`. El cliente final sube hasta 4 fotos, elige qué necesita (los servicios del profesional u «Otra cosa»), describe el trabajo (texto o dictado del teclado), elige urgencia y deja nombre, teléfono y población (se guarda en `direccion`). El servicio va delante del `texto` («Servicio: X. …», `textWithService`), sin columna propia. La petición le llega al autónomo por email y la ve en su editor (`/editar#peticiones`), desde donde contesta por WhatsApp o llamada. Activación runtime con `QUOTE_REQUESTS_ACTIVE=1`; con cualquier otro valor los endpoints devuelven 410 y el botón no se pinta.

- **Quién lo recibe** (`lib/quote-requests.cardAcceptsQuotes`): solo autónomos propios (`card_kind='autonomo'`), activos o free, sin `organization_id`, no `demo-*`, no ocultos (`public_card=false`) y con `email` donde avisar. El botón se oculta también en el embed de la landing.
- **`quote-request.js`** (público): `GET ?slug=` devuelve solo nombre, oficio, zona, servicios (sin precio) y foto para pintar el formulario (404 si la mini web no acepta peticiones). `POST` valida (`validateQuoteRequest`: honeypot `website`, nombre, teléfono español normalizado a E.164, texto o fotos, `info_ack === true`), comprueba la firma real de cada imagen (jpeg/png/webp, ≤1 MB), sube las fotos al bucket **privado** `QuoteRequests/{slug}/{id}/{n}.{ext}`, inserta la fila y manda el email al autónomo (best-effort, sin fotos adjuntas; enlace a la vista de peticiones `/editar?slug=&token=#peticiones`; si el `edit_token` había caducado, `ensureEditToken` genera uno nuevo de 7 días para que el enlace abra sin pedir acceso). Si falla una subida o el insert, borra las fotos ya subidas. Rate limit 5 req / 10 min / IP. Topes por día en la base (RPC `contar`, migración 061): 20 peticiones por profesional (429) y 50 correos en total; sin correo, la petición se guarda igual. Evento PostHog `quote_request_created`.
- **`quote-requests.js`** (autónomo, auth slug + `edit_token` como `edit-card`): `GET` lista las peticiones no descartadas de los últimos 60 días con URLs firmadas de 1 h para las fotos y el texto de respuesta de WhatsApp en el idioma del cliente; las `nueva` pasan a `vista`. `POST {id, action}` con `respondida` | `nueva` | `descartada`; al descartar, las fotos se borran en el momento.
- **Frontend**: botón en `card.js` (strings `quoteCta`/`quoteSub` en `CARD_T`); página `public/{es,ca}/presupuesto.html` (una sola plantilla, el idioma lo da `<html lang>`; el navegador reduce las fotos a 1600 px y las re-codifica en JPEG, lo que elimina el EXIF y la ubicación GPS); sección `#peticiones` en `public/{es,ca}/editar.html`, visible solo si `/api/quote-requests` responde 200. Con el ancla `#peticiones` (enlace del email) el editor entra en **vista enfocada**: solo se ven las peticiones, y «Editar mi perfil →» vuelve al formulario completo. Si el enlace llega sin token, la pantalla de acceso habla de peticiones y `send-edit-link` recibe `next:'peticiones'` para que el enlace nuevo vuelva a esa vista.
- **RGPD**: el autónomo es el **responsable** de los datos de su cliente y PerfilaPro el **encargado** (art. 28, encargo incluido en los términos y explicado en `privacidad.html` es/ca). Base legal: medidas precontractuales a petición del interesado (art. 6.1.b), por eso la casilla dice «He leído cómo se usarán mis datos» y no «Acepto». Conservación 60 días (`purge-quote-requests`). `export-data` incluye `peticiones_presupuesto` (sin fotos).
- **Migración 051**: tabla `quote_requests` (`card_slug` FK con `ON DELETE/UPDATE CASCADE`, `fotos` jsonb con rutas del bucket, `estado` `nueva|vista|respondida|descartada`, `info_ack_at`), RLS on + REVOKE, y alta del bucket privado `QuoteRequests` (1 MB, solo imágenes).
- **Reversibilidad**: borrar `QUOTE_REQUESTS_ACTIVE`. La tabla y el bucket pueden quedarse dormidos.

### Presupuestos del autónomo (Kit del Autónomo · Fase 2a)

Segunda pieza del Kit: el autónomo **responde** a una petición (Fase 1) con un presupuesto. Vocabulario fijo: la **petición** la manda el cliente; el **presupuesto** lo prepara y manda el autónomo. Mismo interruptor que la Fase 1 (`QUOTE_REQUESTS_ACTIVE=1`); la IA es opcional (`ANTHROPIC_API_KEY`).

- **Flujo**: en `/editar#peticiones` cada petición tiene «✨ Preparar presupuesto» → `/{es,ca}/presupuestos?slug=&token=&peticion=<id>` crea el borrador (copia nombre/teléfono/dirección del cliente y, con IA, propone las líneas a partir de sus fotos y su texto) → el autónomo corrige (cada número se toca y se cambia; los precios de la IA salen en naranja «≈ orientativo» hasta que los toca) → «Enviar por WhatsApp» lo marca `enviado`, pone la petición en `respondida` y abre `wa.me/<cliente>` con el total y el enlace `/q/<public_token>`. Si ya hay presupuesto para esa petición, el botón pasa a «Ver presupuesto · estado». `/{es,ca}/presupuestos` sin `id` lista todos y permite crear uno en blanco (encargos por teléfono).
- **Cliente** (`/q/:token` → `quote-page.js`, HTML server-side, noindex, `private, no-store`): ve líneas, IVA, total y condiciones, descarga el PDF y responde «Aceptar» (con confirmación), «Tengo una duda» (WhatsApp al autónomo) o «Ahora no» (nota opcional). La primera visita pasa `enviado → visto`. Borradores: 404 salvo `?p=1` (vista previa del autónomo, sin botones). Respuesta: `quote-respond.js` (aceptar desde enviado/visto/rechazado; rechazar desde enviado/visto) + email al autónomo con enlace a su editor (`ensureEditToken` si el token había caducado).
- **IA** (`lib/quote-ai.js`): Claude Haiku 5.5 (`QUOTE_AI_MODEL` para cambiarlo) con salida estructurada (`output_config.format` JSON schema: `titulo`, `partidas[]`, `dudas[]`) y `effort:'low'`; las fotos se descargan del bucket privado y van como imágenes base64. Sin reintentos: si no hay clave, tarda, se niega o devuelve basura, el presupuesto se crea vacío y el editor lo dice. Todas las líneas de la IA llevan `estimado:true`; el envío avisa si quedan sin revisar. Rate limit 15 borradores IA / 10 min / IP. Las «dudas» se muestran al autónomo como preguntas para el cliente.
- **Dos orígenes** (`origen` en `draftFromRequest`): `cliente` (petición: la IA propone, todo `estimado`) y `dictado` (lo cuenta el autónomo: sus precios y cantidades tal cual). En el dictado, `lib/dictado.js` comprueba sin IA que cada precio esté en el texto, en cifra o en letra; si no está, sale `estimado` aunque la IA diga que se ha dicho. También coge el IVA, el nombre, el teléfono y la dirección solo si se dicen. Timeout 25 s. Las 30 frases del protocolo: `ANTHROPIC_API_KEY=… node scripts/probar-dictado.js`.
- **Límites y gasto de la IA** (`lib/ai-limit.js`, migración 061): toda llamada pasa por `conPermiso`, que reserva el coste máximo con `ai_reserve` y luego apunta el real en `ai_calls`. Un uso = una llamada (un dictado con sus fotos, o una foto de materiales). Con Kit, 15/día y 100/mes; gratis, 15 en total. Topes de 1 €/día y 20 €/mes, y 5 €/mes para las gratis, contando 1 $ = 1 €. Aviso al founder al 70 % y al cortar. Si cambias de modelo, añade su precio a `PRECIOS` (si no, cuenta como el más caro). Si la base no responde, no se llama a la IA.
- **Interruptor**: «Ayuda con IA» en `admin.html` (`ai-control.js`, fila `ia_apagada` de `settings`). Tiene efecto al momento y sin IA se sigue a mano.
- **Coste de las fotos**: `scripts/medir-fotos.js`, o Actions → Dictado → `fotos`.
- **Endpoints**: `quotes.js` (auth slug + `edit_token`; acciones `list`, `get`, `create {request_id?, ai?}`, `update {id, patch}` — no en aceptados, 409 —, `sent`, `delete`), `quote-pdf.js` (`?t=` cliente, solo no-borradores; `?slug&token&id` autónomo), `quote-page.js`, `quote-respond.js`. Lógica pura en `lib/quotes.js` (`sanitizePartidas`, `sanitizePatch`, `totals`, `nextNumero` P-AAAA-NNNN por autónomo — no es serie fiscal —, `waSendText`, `buildResponseEmail`) y PDF en `lib/quote-pdf.js` (A4, «Propuesta de presupuesto · no es una factura»; las marcas de estimado no salen al cliente).
- **Migración 052**: tabla `quotes` (`card_slug` FK CASCADE, `request_id` FK SET NULL, `numero` único por card, `public_token` 48 hex único, `partidas` jsonb, `iva` ∈ 0/4/10/21, `estado` `borrador|enviado|visto|aceptado|rechazado`, `ia` jsonb con modelo y dudas, `sent_at/viewed_at/responded_at/respuesta_nota`), RLS on + REVOKE.
- **RGPD**: el autónomo es responsable y PerfilaPro encargado; Anthropic figura como subencargado en `privacidad.html` (es/ca) solo para el borrador. `purge-quote-requests` borra también los presupuestos caducados (ver «Registro de trabajos») y los de cuentas dadas de baja. `export-data` incluye `presupuestos`. `quote-requests` GET añade `quote_id`/`quote_estado` por petición.
- **Acceso · Kit del Autónomo (migración 053, `lib/kit.js`)**: las peticiones (Fase 1) son gratis para todos; los presupuestos, **5 gratis por tarjeta** y después hace falta el Kit. Columnas en `cards`: `kit_until` (NULL = sin Kit), `kit_source` (`prueba` | `manual` | `stripe`) y `kit_free_used` (solo sube: borrar un presupuesto no devuelve el hueco). `quotes` `create` devuelve **402 `kit_required`** al agotarse la cuota (antes de gastar IA o insertar); lo ya creado se sigue editando y enviando, y abrir el presupuesto existente de una petición no cuenta. `list`/`get`/`create` devuelven `kit` (estado + `price` + `contact`) y el editor pinta «Te quedan N de 5» o el aviso «Quiero el Kit» (mailto a `hola@perfilapro.es` con el slug; precio en `KIT.PRICE`). **Solo el founder** da o quita el Kit: botón 🧾 por tarjeta en `admin.html` → `admin-actions` `set_kit` (password + TOTP, auditado) con `mode` `prueba` (ilimitado, `kit_until` 2099, para tarjetas de prueba), `meses` + `months` 1–36 (suma al final del Kit vigente) o `quitar`. El cobro por Stripe está en «Suscripción del Kit» (abajo); con él, el webhook escribe `kit_until`/`kit_source='stripe'` en estas mismas columnas. Si la 053 no está aplicada, `quotes` reintenta el SELECT sin las columnas del Kit (nadie se queda fuera). Eventos PostHog `kit_paywall_view` / `kit_paywall_click`.
- **Fuera de esta entrega**: «Mis precios» (que la IA aprenda las tarifas del autónomo), corrección por voz, plantillas.

### Entrar, sesión e icono (migración 062)

- **`/{es,ca}/entrar`** (una sola plantilla) + `acceso.js` (`POST /api/acceso`: `codigo`, `verificar`, `recordar`, `entrar`, `otros`, `salir`) + `lib/acceso.js`. Solo autónomos propios. `codigo` responde igual exista o no la cuenta.
- **La sesión no sustituye al `edit_token`: lo entrega.** La cookie `pp_sesion` (HttpOnly, `Path=/api/acceso`, 180 días desde el último uso) solo la lee `acceso`, que devuelve el token vigente; el resto de funciones sigue con slug + token. Ante un 401, el `api()` de `presupuestos.html` pide el nuevo y repite una vez.
- En `card_sessions` y `login_codes` solo hay huellas. Los intentos del código los gasta la RPC `acceso_codigo`. `otros` y `salir` cambian además el `edit_token`.
- **Icono**: `app-es.webmanifest` / `app-ca.webmanifest` e iconos `app-192/512.png`; sin service worker, no funciona sin conexión. En iPhone el icono no comparte sesión con Safari: por eso se entra con código y no con enlace. Dentro del icono no se abren ventanas en blanco (`ventana()`).
- Con sesión, las direcciones van limpias (`S.sesion` en `selfHref`).

### Importes y aceptación (reglas que no se pueden romper)

- **Redondeo** (`lib/money.js`): cada línea se redondea al céntimo (medio céntimo, hacia arriba), la base es la suma de las líneas y el IVA y el IRPF van sobre la base. Para pintar una línea, `QT.lineTotal(p)`, nunca `cantidad * precio`. El editor repite estas funciones en el navegador (es y ca): `tests/money.test.js` las saca del HTML y las compara con el servidor.
- **Números escritos a mano** (`num` del editor): «1.250» son 1250, «1.250,50» y «1250.50» son 1250,50. Un negativo se queda en 0 y el editor lo avisa.
- **Sin guardar no se envía**: «Enviar» y «Copiar enlace» esperan al guardado y paran si falla. Total 0 € pide confirmación.
- **El cliente acepta lo que ha visto**: `/q/:token` lleva `QT.clientVersion(quote)` y `quote-respond` devuelve 409 `{changed:true}` si ya no coincide. El UPDATE exige además el mismo `updated_at`, y `quotes` `update` no toca un presupuesto recién aceptado.

- **Ajustar el precio** (negociación; sin migración): el descuento acordado es una partida `tipo:'descuento'`, en negativo, única y la última; los precios no se tocan. `money.baseFor` busca la base que da la cifra acordada (con IVA puede faltar un céntimo, nunca sobrar) y `money.minBase` el límite: coste + margen mínimo sobre el precio. `partidas[].coste` (por unidad) solo lo ve el autónomo: `clientLines` no lo deja salir. Si falta un coste no hay límite; no lo estima la IA. El margen mínimo se recuerda en `localStorage.pp_margen_min`. El editor repite las dos funciones (`tests/negociar.test.js`). Reenviar un `rechazado` lo devuelve a `enviado`.
- **Caducidad** (`QT.validUntil`/`isExpired`): `validez_dias` desde `sent_at`, hasta el final de ese día en España. Caducado no se acepta (409 `{expired:true}`); al reenviarlo o copiar el enlace, `sent` pone `sent_at` a hoy y la validez vuelve a contar. Los `demo-*` llevan siempre la fecha de hoy (`freshExample`).
- **Lo enviado no se borra: se anula** (migración 059). `delete` solo admite borradores; `void {id, desde}` pone `estado='anulado'` con `estado_previo` y `anulado_at`, conserva el número y no se deshace. Lo que está en la gestoría o facturado no se anula (`QT.canVoid`). En el registro (pantalla y Excel) sigue con su importe tachado y no suma. Anular no devuelve el presupuesto gratis. Al eliminar la cuenta o acabar el plazo sí se borra.
- **Una petición, un presupuesto vivo**: índice único `quotes_request_unico_idx`. `insertQuote` lo distingue del choque de número: devuelve el que ya existe y el gratis reservado.
- **Cuota y número, a prueba de altas simultáneas**: el hueco gratis se reserva antes de insertar, con un UPDATE condicionado a `kit_free_used`, y se devuelve si no se llega a guardar; si otro presupuesto se lleva el número, se pide el siguiente.
- **Texto en los PDF** (`lib/pdf-text.js`): los emojis se quitan y, si hay letras que Helvetica no tiene (Ł, ș, cirílico), el documento usa Inter. Cualquier PDF nuevo del Kit debe pasar sus datos por `cleanForPdf`.

### «Factura» del trabajo ya hecho (Kit del Autónomo · migración 056)

La web enseña dos cosas: **Presupuesto** y **Factura** (decisión del 30/12). «Factura» es solo el nombre del botón: el documento se titula siempre «Factura proforma», porque PerfilaPro no emite facturas. En código y BD se llama `nota` (nombre anterior, «nota de trabajo»). Es hermana del presupuesto para trabajos **ya hechos**: mismas líneas, IVA, total, editor, PDF y enlace `/q/:token`, pero sin validez ni aceptación. **No es una factura** y lo dice en la página y en el PDF. Vive en `quotes` con `tipo='nota'` (default `'presupuesto'`) y `fecha_trabajo` (hoy en España al crearla, editable). Numeración propia `PF-AAAA-NNNN` (nunca `F-`: parecería una serie fiscal).

- **Reglas en `lib/quotes.js`** (`tests/quotes-parity.test.js` las compara con las del editor): `esNota`, `canInvoice` (presupuesto aceptado, o nota enviada/vista) e `isLocked` (presupuesto aceptado, o nota con factura proforma preparada). El editor repite las tres en el navegador: si cambias una, cambia las dos.
- **Crear**: `quotes` `create {tipo:'nota', …}`; con `request_id` siempre sale presupuesto. La IA recibe `tipo` y describe el trabajo como terminado, respeta los precios que diga el autónomo y no propone dudas.
- **Cliente**: `quote-page` sin «Aceptar» ni «Ahora no»; `quote-respond` devuelve 409.
- **Cuota**: comparte `kit_free_used` con los presupuestos: **5 gratis en total**.
- **Medidas del Kit**: las notas cuentan como un documento más en el embudo.
- **Migración 056 sin aplicar**: los presupuestos siguen igual; crear una nota devuelve 503.

### Registro de trabajos (Kit del Autónomo)

`/{es,ca}/presupuestos?vista=registro`: hoja con una fila por trabajo (facturas proforma y presupuestos aceptados) y su PDF. Se marcan los pendientes y «Pasar a la gestoría» los cambia de estado y descarga un Excel con un enlace al PDF en cada fila.

- **Estados** (`lib/quotes.registroEstado`): `borrador` (proforma sin enviar) · `por_facturar` · `gestoria` · `facturada`. Sin migración: viven en `quotes.factura` (`gestoria_at`, `facturada_at`, `numero_oficial`), por eso `invoice` fusiona ese jsonb en vez de pisarlo.
- **Decisión de producto y legal**: ningún trabajo se oculta ni existe un «no declarar» (art. 201 bis LGT: programas que permiten contabilidades distintas). Lo que no se pasa sigue «por facturar». Desde `gestoria`, el trabajo no se edita ni se borra.
- **Código**: acciones `registry` y `registry_mark {ids, estado, numero?}` en `quotes.js`; filas y hoja en `lib/registry.js`; Excel en `quote-registry.js` (`GET /api/quote-registry?slug&token[&ids]`) con `lib/xlsx-mini.js` (sin dependencias).
- **Conservación** (`WORK_RETENTION_YEARS`, `workCutoff`): un trabajo se guarda hasta el 31/12 del quinto año siguiente. Los 4 años de Hacienda no cuentan desde el trabajo sino desde que acaba el plazo de declarar (art. 66-67 LGT): lo de 2026 se puede revisar hasta mediados de 2031. Lo que no es un trabajo (sin aceptar, borradores), 365 días. Si cambias un plazo, cambia también `privacidad.html`, la FAQ de la portada y el aviso del registro (`rAviso`), en es y ca.

### Materiales con foto (Kit del Autónomo)

En el editor, «📷 Materiales con foto» (1–4 fotos de albaranes o tiques) lee los artículos con IA y los mete en el presupuesto o la factura. Es opcional y sin migración: todo vive en **una sola partida** con `detalle` (`lib/materials.js`).

- **Partida**: `{concepto, tipo:'material', precio:<suma>, detalle:[{concepto, cantidad, unidad, coste, tarifa, pvp, manual, dudoso}], margen:{modo:'tarifa'|'pct', pct}, vista}`. `sanitizeBlock` recalcula el precio en el servidor.
- **Privacidad del margen**: `coste` y `tarifa` solo los ve el autónomo. Todo lo que ve el cliente (`quote-page`, PDFs) usa `QT.clientLines(q)`, **nunca `q.partidas`**. `vista`: `agrupado` (una línea, por defecto), `detallado` (cada artículo) o `todo` (el trabajo entero en una línea). El total es el mismo en las tres.
- **Margen**: precio de tarifa del papel, o coste + %. El último elegido se recuerda en `localStorage.pp_mat_margen` (por dispositivo). Un precio tocado a mano (`manual`) ya no cambia con el margen.
- **Lectura**: `quotes` acción `materials {foto}`, una foto por llamada, no guarda nada. La IA copia lo impreso y las cuentas las hace `parseReading`: el importe de la línea manda, precio y descuento («40+5») lo comprueban, detecta precios por 100 o 1.000 unidades, quita el IVA de los tiques y compara la suma con la del papel. Lo que no cuadra sale `dudoso` (naranja) y el envío avisa. Timeout 25 s (Netlify permite 60 s en las síncronas).
- **IVA del 10 %**: exige que el material no pase del 40 % de la base (art. 91.Uno.2.10.º LIVA). El editor avisa si se pasa, ofrece añadir la frase si no, y el PDF de la gestoría lleva el importe y el porcentaje. Se mide con lo que se cobra, no con el coste: pendiente de confirmar con un gestor.
- **Pendiente**: probar con albaranes reales; recordar precios de compras anteriores para albaranes sin precio.

### Factura proforma (Kit del Autónomo · Fase 2b)

Cuando el cliente acepta un presupuesto, el autónomo prepara desde él una **factura proforma**: los mismos conceptos e importes, sus datos fiscales, los del cliente y, si factura a una empresa o a otro autónomo, la retención de IRPF. **No es una factura**: PerfilaPro no emite facturas por el autónomo (Verifactu exige un programa de facturación certificado). El PDF lo dice en la cabecera («Borrador para tu programa de facturación o tu gestoría») y en el pie, no lleva número de factura («el que te dé tu programa de facturación») y cita el presupuesto del que sale. Mismo interruptor que el resto del Kit (`QUOTE_REQUESTS_ACTIVE=1`); no consume la cuota de 5 gratis.

- **Flujo**: en `/{es,ca}/presupuestos?id=` un presupuesto `aceptado` muestra el bloque «🧾 Factura proforma» (tus datos fiscales —nombre o razón social, NIF, dirección fiscal—, datos del cliente —nombre, NIF opcional, dirección— e IRPF 0/7/15 %). «Descargar factura proforma (PDF)» guarda y abre el PDF. Ya preparada, el bloque ofrece la descarga directa y «Cambiar datos». El email de «presupuesto aceptado» lo anuncia.
- **Backend**: `quotes` acción `invoice {id, fiscal, factura}` — 409 si no está `aceptado` (o, si es una nota de trabajo, enviada), 400 con `field` si un dato falla. Guarda `quotes.factura` = `{cliente_nombre, cliente_nif, cliente_direccion, irpf, emisor:{nombre,nif,direccion}, generated_at}` (el emisor va dentro para que el PDF no dependa de nada más) y, best-effort, `cards.datos_fiscales` para no volver a pedirlos (`get` los devuelve como `fiscal`). PDF: `quote-pdf?slug&token&id&doc=factura` — solo con el token del autónomo (con `?t=` del cliente, 404), solo aceptados y con la propuesta ya preparada.
- **Lógica pura** en `lib/invoice-proposal.js`: `isValidNif` (DNI y NIE con letra de control; CIF solo por formato, para no bloquear un CIF real), `sanitizeFiscal` (los tres obligatorios), `sanitizeFactura` (NIF del cliente opcional —factura simplificada a particular— pero válido si viene), `invoiceTotals` (retención sobre la base: total = base + IVA − IRPF). PDF `buildInvoiceProposalPDF` en `lib/quote-pdf.js`, que comparte la tabla de líneas (`drawLines`) con el presupuesto.
- **Migración 054**: `cards.datos_fiscales jsonb` + `quotes.factura jsonb`. Si aún no está aplicada, `quotes` reintenta sin esas columnas (los presupuestos siguen funcionando; `invoice` devuelve 503) y `export-data` también.
- **RGPD**: el NIF del cliente es dato del cliente final, bajo el mismo encargo que el presupuesto y se borra con él. `export-data` incluye `factura` en `presupuestos` y `datos_fiscales` en la card. Evento PostHog `invoice_proposal_created`.

### Suscripción del Kit del Autónomo (Stripe · migración 055)

Planes en `lib/kit.PLANS`, **IVA incluido** (lo que se cobra es exactamente eso): **mensual 8 €**, **trimestral 20 €** (6,67 €/mes) y **anual 60 €** (5 €/mes). Cada plan es un Price recurrente de Stripe en `STRIPE_PRICE_KIT_MONTHLY` / `_QUARTERLY` / `_ANNUAL`; sin ellos, el aviso del editor cae al mailto de siempre y el founder activa el Kit a mano (`set_kit`). **Importante al crear los Prices**: el importe es el total con IVA; si se activa Stripe Tax, el Price debe ser `tax_behavior: inclusive` o Stripe sumaría el IVA encima.

- **Editor** (`/{es,ca}/presupuestos`): la lista muestra «Te quedan N de 5 · Ver planes del Kit →»; al agotarse la cuota (402) o desde ese enlace, el aviso pinta las tres tarjetas de plan (anual destacado con «Ahorras 36 €»). Cada tarjeta llama a `POST /api/kit-checkout {slug, token, plan}` → Stripe Checkout `mode:'subscription'` con `metadata` y `subscription_data.metadata` = `{kind:'kit', slug, plan}`, `allow_promotion_codes`, `locale`, reutiliza `kit_stripe_customer_id` si existe; vuelve a `/presupuestos?…&kit=ok`, donde se muestra «Estamos activando tu Kit» hasta que el webhook lo marca. Con el Kit por Stripe activo, «Gestionar mi suscripción» abre el portal de Stripe (`POST /api/kit-portal`, `billingPortal.sessions.create`) para cambiar de plan, ver facturas o cancelar. Auth slug + `edit_token`; solo autónomos propios activos/free (B2B y cantera, 409). Una suscripción viva no abre otra (409 `manage:true`).
- **Webhook** (`lib/kit-webhook.js`, enrutado en `stripe-webhook.js` ANTES del B2B, que trataría cualquier suscripción como de una org): `checkout.session.completed kind=kit` → guarda cliente/suscripción/plan por **slug** (si había cancelado y vuelve, la suscripción nueva sustituye a la vieja) y da acceso provisional ya; `customer.subscription.created|updated|deleted kind=kit` → `kit_until` = fin del periodo pagado (`current_period_end` de la suscripción o de su item, según versión de API) **+ 3 días** de margen para el cobro de renovación; cancelada/impagada → hasta el final de lo pagado, sin margen; `incomplete` no toca nada; el plan se deduce del Price (cambios desde el portal). Busca la tarjeta por `kit_stripe_subscription_id` y, si no, por `metadata.slug` solo si no tiene OTRA suscripción (un evento tardío de una suscripción vieja no pisa la nueva). `invoice.paid kind=kit` (metadata en `subscription_details` o `parent.subscription_details`) → factura `FAC-` (`invoice-utils.buildPDF` con `PLAN_INFO.kit_*`, concepto «Kit del Autónomo — suscripción …») en `facturas` (`stripe_payment_id` = id de la invoice → idempotente) y email al autónomo con el PDF («Kit del Autónomo activado» en el primer cobro, «Tu factura…» en las renovaciones). Cobro de 0 € (cupón del 100 %) → sin factura. Eventos PostHog `kit_subscribed`, `kit_canceled`, `kit_invoice_paid`.
- **Migración 055**: `cards.kit_stripe_customer_id`, `kit_stripe_subscription_id` (índice único parcial), `kit_plan` (CHECK mensual|trimestral|anual). `quotes` reintenta sin `kit_stripe_customer_id` si no está aplicada.
- **Términos** (`/{es,ca}/terminos`, apartado 6): renovación automática, cancelación sin permanencia (activo hasta el final de lo pagado), reembolsos según el apartado 4, aviso de 30 días ante cambios de precio, y que la factura proforma no es una factura.
- **Para operar**: crear los tres Prices recurrentes en Stripe (live) y poner sus ids en Netlify; activar el portal de clientes en Stripe (Settings → Billing → Customer portal: cancelar y cambiar entre los tres Prices); el endpoint de webhook ya existente debe recibir `checkout.session.completed`, `customer.subscription.created/updated/deleted` e `invoice.paid`.
- **Aviso al activar a mano**: `set_kit` con `meses` manda el correo de `lib/kit-manual-email.js` (`email_sent` en la respuesta). La portada describe la contratación a mano: al encender el pago online, cambia el pie de `#precios` y las preguntas de contratar y cancelar, en es y ca.
- **Pago online apagado por defecto** (`lib/kit.canCharge`): en producción hacen falta `KIT_PAGO_ONLINE=1` y la clave real de Stripe. Si falta algo, los planes salen sin pago online y queda «Quiero el Kit» por email; el founder lo activa con 🧾.
- **Pendiente**: comisión de agentes sobre el Kit; las facturas `FAC-` siguen sin enviarse a la AEAT (ver «Invoice generation»).

### Legal pages

`public/terminos.html`, `public/privacidad.html`, `public/legal.html` load owner identity data at runtime via `public/js/legal-data.js`, which fetches `/.netlify/functions/legal-settings` and fills `[data-legal="name|nif|address|email"]` attributes.

### Invoice generation

`invoice-utils.js` is a shared utility (not a Netlify Function). It exports:
- `buildPDF(card, invoiceRecord)` — generates a PDFKit buffer with 21% IVA, issuer info (hardcoded), and auto-incremented number `FAC-{year}-{count}`.
- `calcIva(amount)`, `roundTwo(n)`, `getNextInvoiceNumber(db, year)`, `PLAN_INFO`.

PDF generation is triggered non-blocking from `stripe-webhook` after card upsert. `resend-invoice` can regenerate and resend at any time.

**Limitation**: PDFs generated here are NOT sent to AEAT (Verifactu). Valid for the demo phase; for live commercial operation, every invoice must be transmitted to the Spanish tax authority via a registered provider (Quipu / Holded / FacturaDirecta).

### Printable kit (post-payment delivery)

`printable-card-utils.js` is a shared utility (not a Netlify Function) that materialises the digital product into tangible assets. Triggered non-blocking from `stripe-webhook` after card upsert; both files are attached to the post-payment email AND linked as direct re-downloads.

Exports:
- `buildPrintableCardPDF({ nombre, tagline, whatsapp, slug, cardUrl })` — A6 vertical PDF (105×148mm), no photo, with a prominent QR + identity (name, tagline, WhatsApp, URL). Helvetica only (no font loading). The PDF is vector + embedded high-res QR PNG, so it scales cleanly: print as-is for pocket size, ×2 for A5 wall poster, ×0.5 for ~A7 hand-out.
- `buildBusinessCardPDF({ card, org, logoBuffer, siteUrl })` — variante B2B formal en formato tarjeta de visita ISO 7810 (85×55mm horizontal). Franja superior con `color_primary` + logo + nombre de la org; cuerpo con nombre del miembro en serif grande + cargo + 3 líneas de contacto (☎ ✉ 📍); QR auxiliar de ~14mm en la esquina (no protagonista). Single-side, listo para mandar a cualquier imprenta digital. La dirección cae a `org.address` si la card no tiene `direccion` propia (fallback equipo distribuido vs sede única).
- `buildBusinessCardsBookletPDF({ cards, org, siteUrl })` — PDF multi-página con una tarjeta de visita por miembro (mismo formato 85×55mm). Pensado para descarga masiva del admin desde Studio antes de un evento. Logo fetched una sola vez y reusado en todas las páginas.
- `fetchLogoAsPngBuffer(url, opts)` — fetch defensivo del logo de la org a Buffer PNG para embeber en el PDF. Acepta PNG/JPG nativos y SVG (vía Resvg); WEBP y formatos no soportados → null. Timeout 3s, try/catch silencioso (si falla devuelve null, el PDF sigue sin logo).
- `generateQrPngBuffer(cardUrl, size)` — standalone QR PNG (default 1024px, max 2048px) for use in Instagram bios, escaparates, vinilos.
- `formatSpanishPhone(phone)` — pretty-prints Spanish numbers (`34633816729` → `+34 633 81 67 29`).

**Re-download endpoints** (auth via `edit_token`, same mechanism as `edit-card`):
- `download-card.js` — `/api/download-card?slug=&token=` returns the PDF. Es B2B-aware: si la card tiene `organization_id` válido (org no soft-deleted), resuelve la org y devuelve la tarjeta de visita 85×55mm branded (`buildBusinessCardPDF`, misma pieza que adjunta el welcome kit B2B y `invite_team`). Sin `organization_id`, devuelve el A6 vertical del autónomo (`buildPrintableCardPDF`). Antes era ciego al carril y el botón "Descargar tarjeta ↓" del welcome kit B2B devolvía la A6 aunque el adjunto del propio email fuera la 85×55mm.
- `download-qr.js` — `/api/download-qr?slug=&token=&size=` returns the PNG.

Both are rate-limited (10 req / 10 min per IP) and cached as `private, no-store` to prevent leakage. Visible to paid users from the editor's "Tu kit físico" section (`#kitBanner` in `editar.html`, complementary to `#freeBanner` for free users).

**Admin re-send** (`resend-kit.js`): cuando el usuario pierde el email completo o pide soporte, el admin puede regenerar y reenviar todo (welcome email + tarjeta + QR + factura) con un clic. Auth admin password + TOTP, mismo patrón que `resend-invoice`. Reusa la factura existente si la hay; si no, la regenera. Marca `cards.kit_email_sent_at` en éxito para visibilidad en el panel.

**Difference vs `qr-download.js`**: that endpoint is public (anyone with a Pro slug can pull a QR), used from the public card page. The new `download-qr.js` requires the owner's token and works for Base too — both Base and Pro paid for and receive the kit.

### Post-payment email structure ("caja de entrega")

`stripe-webhook.js` → `buildEmail()` produces an email organised as 5 visual compartments rather than a flat receipt. Each section is a separate HTML email-defensive table (Outlook-safe, no rgba, no CSS variables). Order is intentional — the asset (live URL) comes first, downloads second:

1. **Hero** — URL as a physical object in a bordered box + "Ver mi perfil →" CTA
2. **Tu kit físico** — descriptive box with two re-download buttons (PDF + PNG); also notes the attachments are in the email
3. **Lo que has contratado** — plan / fecha vence + secondary "Editar mi perfil" button
4. **Dónde ponerlo** — three reinforcing use cases (redes / WhatsApp / furgo-escaparate)
5. **Pie** — factura adjunta + reply-to-this-email + cierre personal

Hex colors hardcoded in `lib/email-layout.js` (synchronised with `tokens.css`). Any palette change must touch both files in the same commit.

### Promo de lanzamiento (acción comercial 100% bonificada)

Acción comercial reversible para que los primeros usuarios completen el flujo de activación sin pagar. Se enciende con `LAUNCH_PROMO_ACTIVE=1` (env var). Cualquier otro valor lo apaga limpiamente.

**Flujo del usuario:**
1. Alta gratuita por `/alta` → `register-free`. Card en `status='active', plan='base'` (free), sin `kit_email_sent_at`.
2. En `/editar` aparece el banner promo dentro de `#freeBanner`: chip *"🎉 Promo lanzamiento"*, copy *"100% bonificado"*, planes con precio tachado (`<s>9€</s> Gratis`), CTA *"Activar gratis · Promo lanzamiento →"*.
3. Click → POST `/api/claim-launch-promo` (auth = slug + edit_token). Stripe NO interviene.
4. Backend: pasa `plan` y `expires_at` (90/365 días), marca `kit_email_sent_at`, genera tarjeta PDF + QR PNG + Comprobante de Promoción PDF, manda email con prefix `[Promo lanzamiento]` / `[Promo llançament]`. Redirect a `/{idioma}/success?slug=&promo=1`.

**Comprobante de Promoción** (NO factura): `invoice-utils.buildPDF` acepta `promo: true` + `bonificacion: 9|19`. Cambia el header a `COMPROBANTE DE PROMOCIÓN`, intercala una línea *"Bonificación lanzamiento: -9,00€"* antes del total y deja `TOTAL: 0,00 €`. Footer: *"Documento informativo. No es una factura. Bonificación 100% durante la campaña de lanzamiento."* La numeración usa prefijo `PROMO-YYYY-...` para no colisionar con la serie `FAC-YYYY-...` ni alimentar Verifactu (sin contraprestación = sin obligación fiscal).

**Idempotencia**: si la card ya está `status='active'` con `plan` distinto de `'free'`, devuelve 409 sin reactivar. La gate del `#freeBanner` en el editor mira `!stripe_session_id && !kit_email_sent_at`, así un perfil promo-redimido oculta el banner correctamente al recargar `/editar`.

**Apagado**: borrar la env var. El editor vuelve a llamar a `create-checkout` (Stripe), el endpoint `/api/claim-launch-promo` devuelve 410 Gone, los perfiles ya redimidos conservan su plan + expires_at sin cambios.

### Cards demo (marketing wedge)

Material de captación: tarjetas reales en producción que representan a profesionales-tipo (Mariola peluquera, Paco reformista, etc) y se reparten físicamente (QRs en El Rastro, posters, redes). Sirven dos funciones simultáneas — escaparate de producto y embudo de captación.

**Slug pattern** `demo-*` — todas las seed cards las crea manualmente el founder con un nombre que normalice a slug `demo-...` (ej. "Demo Paco Reparaciones del Hogar" → `demo-paco-reparaciones-del-hogar`). Tres comportamientos se gatan por este prefijo:

1. **Render en `/c/demo-*`** (`card.js`): pinta una franja fija arriba y la etiqueta «Perfil de ejemplo», emite `robots noindex,nofollow`, y la franja lleva al alta (`?via=demo-pill`). Los botones de cliente (presupuesto y WhatsApp) no llevan al alta: ver «Perfiles de ejemplo».
2. **Editor en `/editar?slug=demo-*`** (`editar.html`): JS detecta el prefijo y mueve la foto al top, encima del `#freeBanner` de upgrade, para que la card parezca completa al visualizarse.
3. **Activación seed**: `/api/activate-demo` (POST con slug + edit_token). Gate por prefijo `demo-*` — sin el prefijo devuelve 403 aunque el token sea válido. Marca `plan='pro'`, `expires_at` a +365 días, `kit_email_sent_at` y manda email recortado (subject `[Demo]`, footer "Sin valor fiscal", tarjeta A6 adjunta · **sin factura · sin QR PNG suelto · sin comprobante**). Idempotente: re-llamadas devuelven 200 sin re-tocar. Se llama desde la pantalla de éxito de `alta.html` cuando el slug recién creado empieza por `demo-*`.

**Auto-activación gratuita** — dos puertas independientes y reversibles en `register-free.js` que activan la card como Pro tras el INSERT, sustituyendo el welcome email por el demo email con tarjeta A6 adjunta. Ambas reusan `lib/demo-activation.js → activateAndSendDemoKit()` (la misma función que usa `/api/activate-demo`).

- **`DEMO_FUNNEL_FREE_ACTIVE=1`** → solo altas con `?via=demo-*` (campaña dirigida desde cards seed). Cualquier valor que empiece por `demo-` activa (`demo-wa`, `demo-pill`, `demo-qr`, `demo-rastro`, etc) — sin tocar código se pueden añadir variantes para tracking de canal.
- **`WEB_FUNNEL_FREE_ACTIVE=1`** → TODA alta orgánica (con o sin `via`) entra como Pro. Es el wedge B2C → B2B llevado al extremo: el autónomo individual nunca paga, la red de profesionales se hace grande, el revenue viene de organizaciones (Sprint 3 + Quipu). Cuando este flag está activo, Stripe queda dormido para el carril autónomo pero presente en código por si la conversación cambia más adelante.
- Precedencia: si ambas envvars están activas con `via=demo-*`, demo gana (evento PostHog `signup_completed_demo_funnel`). Web es el catch-all (evento `signup_completed_web_funnel`).
- Frontend (`alta.html` es + ca): lee `?via` del URL, lo añade al payload, y si la respuesta lleva `demo_activated: true` redirige directamente a `edit_url` saltándose la pantalla de éxito (el usuario aterriza viendo su perfil Pro completo, con QR + visitas).
- Si la activación falla en BD (UPDATE error), el handler cae al carril free normal: la card ya existe como free, el usuario recibe welcome email genérico, no se pierde el alta.
- Apagado: borrar la env var correspondiente. Las cards ya activadas conservan `plan='pro'` y `expires_at`. El frontend sigue mandando `via` pero el backend lo ignora; el banner Stripe del editor vuelve.

**Diferencia con seed cards**: las cards demo-funnel tienen slugs normales (`pepito-perez`, no `demo-*`), así que NO muestran la pill "Ejemplo" en `/c/:slug`, NO mueven la foto al top en el editor, y SÍ se indexan en Google. Son cards reales de usuarios reales que recibieron Pro gratis como gancho de la campaña. La distinción es importante: el prefijo `demo-*` reserva los tres comportamientos visuales para el material de marketing del founder, no para usuarios captados.

**Eventos PostHog**:
- `whatsapp_click` con `via=demo-*` (desde `/c/demo-*`).
- `signup_completed_demo_funnel` con `via` y `sector` (desde `register-free`).
- `demo_activated` con `slug` y `email_sent` (desde `lib/demo-activation`).

### B2B demo (organizations + /e/:slug)

Sprint reversible para enseñar que PerfilaPro puede alojar un "equipo branded" de profesionales bajo una organización. Activa el scaffolding dormido de la migración 007 (`organizations` + `cards.organization_id`) añadiendo branding (logo + color + slug público + tagline) en migración 019.

**Flujo de gestión** (white-label, marca de cliente configurable sin tocar código):
- **B2B Demo Studio** en `/admin-orgs.html` — UI dedicada protegida por `ADMIN_PASSWORD` + TOTP. Permite crear/editar/eliminar orgs, subir logo con drag-and-drop, elegir color con picker nativo, asignar cards con selector buscable y ver vista previa en vivo de `/e/:slug` en un iframe lateral. Pensado para que el founder o admin demo monte una org branded en 30 segundos durante una conversación comercial.
- Endpoint `POST /api/admin-orgs` (acciones: `list`, `create`, `update`, `delete_org`, `assign_card`, `list_cards_for_assignment`, `org_card_stats`, `org_get_stats_link`, `send_edit_link`, `get_edit_url`, `delete_card`, `offboard_card`, `invite_team`, `cantera_enrollment_invite`, `leads_list`, `leads_assign`, `leads_resend`, `download_team_cards`, `download_member_card`, `transfer_resolve`). Mismo auth que el resto del admin (password + TOTP). `transfer_resolve` (CANTERA · capa 3b) es el override del founder sobre un traspaso atascado: `decision='force_accept'` ejecuta la RPC atómica `cantera_execute_transfer` con `granted_by_role='founder'`; `decision='cancel'` marca el `club_transfers` cancelado.
- El botón **"Invitar"** de cada org en el Studio es **consciente del `kind`**: para `business` abre el modal B2B de operarios (`invite_team` → crea cards + tarjeta de visita). Para `sports_club` abre el modal **"Invitar familias"** que dispara `cantera_enrollment_invite` (gateada por `isCanteraActive()`): manda el enlace de la campaña de inscripción ABIERTA del club a una lista de emails (espejo founder de `org-panel → enrollment_invite`, reusa `lib/enrollment-invite`). NO crea cards (el padre rellena la ficha del menor al inscribirse, LOPD-limpio); 409 si el club no tiene inscripciones abiertas. Auditada en `admin_audit_log`. Es la alternativa correcta al invite B2B para clubes — el invite de "operarios" no aplica a un club que inscribe jugadores con su tutor.

**Consola de incidencias del founder (CANTERA)** — acciones `cantera_*` en el mismo endpoint `admin-orgs` (auth password+TOTP), lógica en `lib/cantera-incidents.js`, cada acción sensible auditada en `admin_audit_log` (acción + slug + ip). Cuatro familias: (1) **traspasos+membresías** — `cantera_player_overview` (vista de investigación: card + membresías + admins + consents + transfers), `cantera_preview_carnet` (render del carnet PVC+NFC de UN jugador en PDF directo desde el roster, **sin** depender de un pedido pagado en `card_print_orders` — reusa `buildPlayerCardPVC`; lo que el founder ve es lo que se imprimirá; el front lo abre en pestaña nueva con el botón 🪪 "Ver carnet" del overview, solo para `card_kind='player'`), `cantera_edit_membership` (dorsal/posición/equipo/categoría de una membresía abierta), `cantera_close_membership` (baja vía RPC), `cantera_reassign_club` (reasignación atómica de club reusando `cantera_execute_transfer`); (2) **tutores** — `cantera_revoke_admin`, `cantera_add_admin` (genera `edit_token`); (3) **consentimiento+visibilidad** — el overview expone el audit `card_consents` read-only, `cantera_set_visibility` fuerza/revoca `public_card`; (4) **PII+LOPD** — `cantera_reveal_birthdate` (descifra `birth_date_encrypted` para soporte, auditado), `cantera_delete_player` (soft-delete `deleted_at` por defecto; `hard:true` borra la card → cascade member_club_seasons + card_admins, pero `card_consents` es RESTRICT y protege el audit trail). Sin migración ni env nuevos. **UI**: sección colapsable "🚑 Incidencias Cantera" en `admin-orgs.html` — buscador por slug → `cantera_player_overview` → ficha + membresías + tutores + consents (read-only) + traspasos, con botones por acción (revelar fecha, visibilidad, reasignar, baja/editar membresía, revocar/añadir tutor, borrar soft/hard, forzar/cancelar traspaso).
- Tarjeta de visita 85×55mm para miembros del equipo: cada `invite_team` adjunta `tarjeta-{slug}.pdf` (branded con `color_primary` + logo de la org + nombre + cargo + email del miembro + QR) al email de invitación. El admin puede descargar todas las tarjetas del equipo en un PDF booklet único desde el botón "📥 Descargar tarjetas del equipo (PDF)" del panel de profesionales — action `download_team_cards`. Para previsualizar la tarjeta de un solo miembro sin abrir su buzón ni bajarse el booklet entero, el admin tiene un icono 🪪 en cada fila del listado de miembros — action `download_member_card`, exactamente el mismo render que el adjunto del email de invitación. El render reusa `buildBusinessCardPDF` / `buildBusinessCardsBookletPDF` de `printable-card-utils.js`.
- Volver al Studio desde la card pública del miembro: cuando el admin abre `/c/:slug` desde el botón "↗ Abrir en pestaña" del drawer, la URL lleva `?from=admin-orgs`. `card.js` lo detecta y pinta una franja oscura arriba con un link "← Volver al panel B2B Studio". El click intenta `window.close()` si el tab tiene `window.opener` vivo (el caso normal: cerrar el popup y devolver foco al admin-orgs original con su sesión intacta); si no, cae a navegar a `/admin-orgs.html`. La franja solo aparece con ese query param, así que la card pública compartida no la enseña a visitantes.
- Endpoint `POST /api/upload-org-logo` (auth password + TOTP): recibe `{slug, base64, contentType}`, sube al bucket `Avatars` bajo `org-logos/{slug}-{timestamp}.{ext}` y hace `UPDATE organizations.logo_url` en una sola llamada. Acepta png/jpg/webp/svg, máx 2 MB. La org debe existir antes de subir el logo (404 si no).
- `delete_org` es soft-delete (`deleted_at = NOW()`). Antes de marcar la org, desvincula todas sus cards (`organization_id = NULL`) para que ninguna quede colgando.

**Render público**:
- `/e/:slug` (función `org.js`) — hero con fondo `color_primary`, logo de la org y tagline; debajo, grid de profesionales activos (`pp-dir-grid` reusado de `dir-utils`). 404 si la org no existe o está soft-deleted. Solo español por ahora. Emite `<meta name="robots" content="noindex,nofollow">` siempre — las páginas B2B se difunden por URL directa, no via Google, y noindex protege de fugas de branding de terceros mientras el piloto no esté cerrado.
- `/e/:slug/stats?token=…` (función `org-stats-page.js` + `org-stats.js` JSON) — panel privado de estadísticas agregadas de la organización. Token-protegido (`organizations.stats_token`, 32-byte hex, TTL 90 días) generado por el founder desde admin-orgs (acción `org_get_stats_link`) y compartido manualmente con el cliente. Renderiza KPIs (visitas 7d/30d/all + profesionales activos), sparkline SVG inline de los últimos 30 días y tabla de miembros ordenada por visitas 30d. `Cache-Control: private, no-store` + `X-Robots-Tag: noindex`. Rate-limited a 60 req/10min/IP. La acción admin reutiliza el token vigente si existe; con `force_refresh: true` rota (invalida el enlace antiguo).
- `/c/:slug` (función `card.js`) — cuando la card tiene `organization_id` resuelto, pinta una franja superior de 6px con `color_primary`, una atribución al pie ("Parte de [Org]") que enlaza a `/e/:slug`, y emite `robots noindex,nofollow`. Sin `organization_id` la card se renderiza idéntica que antes y se indexa normalmente (cambios gateados defensivamente).

**Validaciones backend** (`lib/org-utils.js`):
- `isValidOrgSlug` — `[a-z0-9-]{2,40}`, sin guiones al inicio/fin.
- `isValidHex` — solo `#RRGGBB`.
- `isSafeLogoUrl` — solo `https://` + sufijo `supabase.co/storage` o `supabase.in/storage` (mismo whitelist que `cards.foto_url` en `edit-card.js`).
- `isValidTagline` — string ≤140 chars.

**Reversibilidad**: si la demo se descarta basta con (a) borrar la route `/e/:slug` y `/api/admin-orgs` en `netlify.toml`, (b) quitar el bloque condicional `if (data.organization_id) { ... }` en `card.js`. Las columnas SQL pueden dejarse dormidas sin coste o eliminarse con una contramigración. Como `organization_id` es NULL por defecto, cero cards existentes se ven afectadas si nunca se asigna.

**Fuera de scope** (deuda consciente):
- Stripe billing B2B / facturación a la organización en lugar de al autónomo → Sprint 3.
- Catalán en `/e/:slug` → la página solo renderiza en español; se añade cuando haya un lead B2B catalanoparlante real.
- `organizations.idioma` o multilingüismo por org → diferido hasta tener cliente.
- Tab integrada en `admin.html` para gestión de orgs → vive en su propia página `/admin-orgs.html` para no abultar el dashboard principal. Cuando el B2B sea producto estable se valora consolidar.

### Panel cliente B2B self-serve (`/panel.html`)

Sprint Bloque 2 #1. Permite al **responsable de una organización** gestionar branding, equipo y estadísticas sin pasar por el founder. Activado por magic-link al email registrado en `organizations.email`.

**Auth model — passwordless + JWT 7d:**
- Cliente abre `/panel.html` → introduce email de su organización → `POST /api/panel-auth { email }`.
- Backend hace lookup en `organizations.email` (índice parcial `organizations_email_active_idx` creado por migración 028). Si match: firma un JWT con `{ purpose:'org-panel', orgId, orgSlug }`, TTL 7d, secreto `ORG_PANEL_JWT_SECRET` (fallback `AGENT_JWT_SECRET`), y manda email con `${SITE_URL}/panel.html?session=<jwt>`.
- Devuelve **siempre 200** (anti-enumeration, mismo patrón que `send-edit-link`).
- Cliente abre email → click → frontend extrae `session=` de la URL, lo guarda en `localStorage.pp_panel_session`, limpia el query string con `history.replaceState`, carga el dashboard.
- Visitas posteriores: localStorage tiene el JWT → bypasses login.
- Logout = `localStorage.removeItem`.

**Endpoint `org-panel.js`** (`POST /api/org-panel`, header `Authorization: Bearer <jwt>`):

Toda acción está forzosamente scoped a `orgId` del JWT. No existe `org_slug` en el body — un cliente NUNCA puede operar sobre otra org porque no puede falsificar el JWT. Si la org del JWT está soft-deleted, la sesión queda inservible (401).

| Action | Función |
|---|---|
| `get_org` | Devuelve org + lista de miembros + stats agregadas (totals 7d/30d/all + sparkline 30d). Marca `panel_last_login_at` best-effort para que el founder vea desde admin-orgs si el cliente usa el panel. |
| `update_branding` | Actualiza `tagline`, `description`, `website`, `address`, `phone`, `color_primary`. **NO permite** cambiar `name`, `slug`, `email` ni `logo_url` (founder-only por riesgo de auto-bloqueo / ruptura de URLs / sin upload-org-logo scoped a cliente). |
| `invite_team` | Alta en lote (≤100). Reusa `lib/team-invite.js` (extracción de la lógica de `admin-orgs.js → invite_team`). Cada miembro recibe email de invitación con tarjeta de visita PDF branded adjunta. |
| `update_payment_info` | CANTERA · datos de pago manual del club (`organizations.payment_iban` / `payment_bizum` / `payment_instructions`, migración 044). Texto saneado (strip tags + longitud); NULL si vacío. Gateado por flag + `sports_club`. Lo configura el club en la pestaña Cobros; el panel del padre los muestra cuando el club no tiene Stripe Connect. |

Rate-limit 120 req / 10 min por IP — holgado para operativa normal (cargar panel + editar branding + invitar lote).

**Reusable `lib/team-invite.js`**: la lógica del loop de invite_team (sanitizar plantilla, cachear logo, generar slug + token + PDF + email + marcar `edit_link_sent_at` por miembro) vive aquí. La importan tanto `admin-orgs.js` (founder) como `org-panel.js` (cliente self-serve). Si añadimos un campo de plantilla nuevo, se añade una sola vez.

**Frontend (`public/panel.html`)**: SPA vanilla JS (sin framework). 3 tabs: Estadísticas (KPIs + sparkline SVG inline), Equipo (tabla ordenada por visitas 30d + form de invite con plantilla colapsable + filas dinámicas), Branding (form con color picker sincronizado a hex input + textarea con maxlength). Login screen con copy "Sin contraseñas" para resaltar el flow. Topbar negra con enlace "Ver página pública ↗" a `/e/:slug`.

**Migración 028**:
- `organizations.panel_last_login_at timestamptz NULL` — visibility para founder.
- Índice parcial `organizations_email_active_idx` sobre `email` donde `email IS NOT NULL AND deleted_at IS NULL` — lookup rápido del magic-link.

**Fuera de scope MVP** (Bloque 2 #1):
- ❌ Offboard de miembros con cortesía 90 días → founder-only via admin-orgs.
- ❌ Borrar cards / soft-delete miembro → founder-only.
- ❌ Download PDF de tarjetas del equipo → founder-only.
- ❌ Resend edit-link a miembro individual → founder-only.
- ✅ Upload de logo → cliente vía `upload-org-logo-panel.js` (Bloque E).
- ❌ Ver/rotar `stats_token` → el link público a `/e/:slug/stats` lo sigue generando founder.
- ❌ Cambiar `slug`, `name`, `email` propios → founder-only (riesgo de auto-bloqueo).
- ✅ Múltiples admins / roles por org → **entregado** (migración 049, ver «Cuerpo técnico del club»). `organizations.email` sigue siendo la dueña con permisos totales; `org_admins` añade accesos acotados.

### Wizard onboarding post-checkout (`/panel.html` · Bloque E)

Cuando un cliente B2B aterriza por primera vez en su panel desde el magic-link del welcome email (Bloque B), `loadDashboard()` detecta que `organizations.logo_url IS NULL` y muestra un **wizard de 3 pasos lineales** en lugar del dashboard normal. Cada paso es saltable individualmente — el cliente puede dimissar el wizard en cualquier momento y completar el branding desde la pestaña Branding como antes.

**Pasos:**
1. **Logo** — dropzone con drag-and-drop + file picker (PNG/JPG/WEBP/SVG, ≤2 MB). Preview local antes de subir. Al pulsar "Subir y continuar →", POST a `upload-org-logo-panel.js` con base64 + contentType.
2. **Color** — grid de 12 swatches preseleccionados (PerfilaPro verde, tinta, azul, rojo, naranja, mostaza, violeta, rosa, cyan, gris, burdeos, oliva) + color picker nativo + input hex sincronizados. Al guardar → POST a `org-panel.js update_branding { color_primary }`.
3. **Equipo** — formulario simple (nombre + email + cargo opcional) que invita al primer miembro. Reusa `org-panel.js invite_team` con `team: [{...}]`. Al saltar entra directamente al dashboard.

**Triggers de visibilidad:**
- Se muestra cuando `org.logo_url == null && !localStorage.pp_panel_wizard_dismissed_<slug>`.
- Se dimisses (set localStorage flag) al completar el step 3 (botón "Entrar al panel →") o al pulsar "Saltar y entrar al panel" en cualquier paso final que termine el wizard.
- Una vez dimissado, el wizard no vuelve a aparecer aunque el cliente no haya subido logo — para no agobiar a quien explícitamente dijo "ahora no".

**Endpoint nuevo `upload-org-logo-panel.js`** (`POST /api/upload-org-logo-panel`):
- Espejo de `upload-org-logo.js` pero auth via JWT del panel (`lib/panel-auth.authFromEvent`) en lugar de admin password + TOTP.
- Body: `{ base64, contentType }` — **sin `slug`**. La org se resuelve desde `session.orgId` del JWT, así que el cliente NUNCA puede subir el logo de otra org aunque manipule el body.
- Mismo bucket (`Avatars/org-logos/{slug}-{timestamp}.{ext}`), mismo MAX_BYTES (2 MB), misma whitelist MIME.
- Rate-limited a 20 req / 10 min por IP — cubre re-subir el logo varias veces sin permitir abuso del bucket.
- Devuelve 401 si la org está soft-deleted (sesión inservible, mismo patrón que `org-panel.js`).

**Reversibilidad**: borrar la route `/api/upload-org-logo-panel` en `netlify.toml`, el archivo del handler, los pasos del wizard en `panel.html` y la condición `logo_url == null` en `loadDashboard()`. El bucket queda intacto y `upload-org-logo.js` (admin) sigue funcionando.

**Reversibilidad**: borrar las rutas `/api/panel-auth`, `/api/org-panel`, `/panel` en `netlify.toml` + los 3 archivos. La columna `panel_last_login_at` puede dejarse dormida sin coste.

### Landing B2B (`/es/empresas` + `/ca/empresas`) — RETIRADA el 26/12

> Las páginas se borraron (quedan en el historial) y sus direcciones redirigen 301 a la portada (`netlify.toml`). Lo que sigue describe el código de backend (`lead-b2b`, que también usan `/es/clubes` y `/ca/clubs`) y la página tal como era.

Página pública (indexable, no requiere auth) que vende el producto a **organizaciones con red profesional**: empresas, despachos, colegios profesionales, asociaciones, administraciones públicas, ONGs. URL `/es/empresas` por SEO ("empresas" tiene volumen de búsqueda, "organizaciones" no), pero el copy es de amplio espectro. La versión catalana `/ca/empresas` es traducción 1:1; ambas se cruzan con `<link rel="alternate" hreflang>` + `og:locale:alternate`. El header B2C (es y ca) enlaza directo a su versión del landing — espejo simétrico del "Soy autónomo / Sóc autònom →" que el landing B2B tiene hacia el B2C.
- **Hero** con un claim único + 2 CTAs: form de demo (primario) + scroll al vídeo. Subtítulo enumera explícitamente los tipos de organización para que el visitante "se vea" en el primer scroll.
- **Switcher sectorial** con 4 ángulos preconfigurados — Empresas y redes (retención de marca), Despachos y consultoras (imagen homogénea), Colegios y asociaciones (pertenencia como activo digital), Sector público y ONGs (identidad institucional sin CMS interno). Cada uno con su copy, sin reload — vanilla JS.
- **Disclaimer del sector público**: el panel "Sector público y ONGs" incluye una nota visible advirtiendo que requisitos específicos (ENS, residencia de datos en España, accesibilidad WCAG AA, contratación por pliego) se evalúan caso por caso. Evita sobre-prometer compliance que el producto no tiene certificado.
- **Sección de vídeo** `<video>` apuntando a `/videos/b2b-studio-demo.mp4`. Si el archivo no existe (404 o timeout 2.5 s), se muestra un fallback "Vídeo en breve" en lugar de un reproductor roto. Para activar la demo en vídeo: grabar Studio en acción → exportar MP4 < 5 MB → subir a `public/videos/b2b-studio-demo.mp4` + poster a `public/videos/b2b-studio-demo-poster.png`.
- **Form** con honeypot (campo `website` oculto; si viene relleno, devolvemos 200 sin enviar). Campos: nombre, organización, email, tamaño de equipo (enum), tipo de organización (enum: `empresa`, `despacho`, `colegio`, `publico`, `ong`, `otro`), mensaje opcional, **`plan_interes`** (hidden, enum `equipo`|`organizacion`|`enterprise`|`no_se`) — lo prellena el JS al pulsar el CTA de un tier en la sección de pricing.
- **Sección Pricing** entre los pasos y el vídeo. Tres tarjetas (Equipo, Organización, Enterprise) con toggle anual/mensual: anual 4/5/desde 6 €/profesional/mes con 2 meses gratis · mensual 5/6/desde 7 €/profesional/mes. La tarjeta «Organización» va destacada con badge «Más popular». Cada CTA hace scroll al form y prellena `plan_interes` con el tier correspondiente para que el founder sepa por qué entrada llega el lead.
- **Sección Garantías** (reembolso 30 días, sin permanencia, datos exportables, founding partner 50 %) en fondo verde-light, debajo de pricing.
- **FAQ** con 6 preguntas frecuentes (facturación por profesional, offboarding limpio, tarjetas físicas en PDF, prueba antes de pagar, sector público / requisitos especiales, facturación legal). Cada item es `<details>` con summary clickable; el `<style>` reemplaza el marker nativo por un `+` que rota a `−` cuando se abre.
- **Trust signals** + **footer** con enlace cruzado a la landing B2C ("¿Eres autónomo individual?").

**Endpoint `lead-b2b.js`** (`POST /api/lead-b2b`): valida campos, ejecuta el honeypot, persiste el lead en `b2b_leads` (con `invite_token` reservado pero **no enviado al lead automáticamente**) y manda dos emails vía Resend — uno interno a `B2B_LEAD_INBOX` (siempre en español, con el magic-link visible para el founder) y un **acuse de recibo** al lead localizado según `body.idioma` (`LEAD_ACK_STRINGS = { es, ca }`). El acuse **no contiene el magic-link**: solo confirma recepción y anuncia contacto en 24-48h. Los mensajes de validación HTTP devueltos al frontend también respetan el idioma (`ERROR_STRINGS = { es, ca }`) — un lead catalán que se equivoque al rellenar el form recibe el error en catalán. Sin auth (es un form público), pero defensa via honeypot + validación estricta de enums + tamaño máximo de campos.

**Landing de clubes + `modalidad` (fútbol femenino)**: `/es/clubes` y `/ca/clubs` comparten este mismo endpoint con `sector='club_deportivo'` fijo, y añaden un campo propio: `modalidad` (enum `masculino` | `femenino` | `mixto` | `otro_deporte`), obligatorio en el front y **lenient en backend** (fuera del enum o ausente → `null`, sin 400 — mismo criterio que `plan_interes`). Se persiste en `b2b_leads.modalidad` (migración 046) y sale como fila *"Modalidad"* en el email interno. Como esa migración se ejecuta a mano, el INSERT tiene un **reintento sin el campo** si PostgREST se queja de la columna: si el deploy adelanta al SQL se pierde el dato, nunca el lead. La landing enseña el carril femenino como sección propia (mockup CSS del desplegable de competiciones con el optgroup `Femenino` del catálogo de la 041) + FAQ; el soporte real ya existía en producto (14 competiciones femeninas sembradas + `cards.gender` capturado en la inscripción), solo no se comunicaba.

**Gate manual del magic-link**: el magic-link se manda al lead a mano desde el Studio (admin-orgs → acción `leads_resend`) una vez el founder ha hablado con él. Si para entonces el founder ha creado la organización en admin-orgs y ha asociado el lead, `buildLeadEmail` recibe `org={name, logoUrl, color}` y pinta un banner branded en el email (logo + `color_primary` + nombre de la org bajo el label "Demo personalizada"/"Demo personalitzada"). Sin org asociada, el email va con identidad PerfilaPro genérica. Si la org existe pero está soft-deleted, fallback a genérico también. Este flujo evita que cualquier formulario público genere un onboarding-link funcional antes de que haya conversación comercial.

**Env vars**:
- `B2B_LEAD_INBOX` — email que recibe los leads (ej. `leads@perfilapro.es`, o un Forward del founder). Si no está configurado, el endpoint devuelve 500.

**Reversibilidad**: si el ángulo B2B no encaja, basta con borrar `public/es/empresas.html` + `public/ca/empresas.html` + la route `/api/lead-b2b` en `netlify.toml` + `lead-b2b.js`. Sin BD, sin dependencias.

### Observability (PostHog)

Sprint 1: analítica de producto vía PostHog Cloud (región EU). Carga **solo tras consentimiento explícito** del usuario en el banner de privacidad.

**Frontend** (`public/js/posthog-init.js`):
- Define `window.ppLoadAnalytics`, que el banner (`privacy-banner.js`) invoca cuando el usuario acepta cookies. Si rechaza o `POSTHOG_API_KEY` no está configurada en backend, no se carga PostHog.
- La key se obtiene vía `GET /api/analytics-config` (función `analytics-config.js`), no se hardcodea en HTML — permite cambiarla sin tocar código y desactivar la analítica con solo borrar la env var.
- Helpers globales seguros de llamar (no-op si PostHog no está cargado): `window.ppEvent(name, props)`, `window.ppIdentify(id, traits)`, `window.ppReset()`.

**Server-side** (`netlify/functions/lib/posthog-server.js`):
- `capture(distinctId, event, properties)` hace `POST` a `${POSTHOG_HOST}/capture/`. No-op silencioso si la env var no está. Errores se loguean pero no se relanzan; el llamador hace `.catch(() => {})`.

**Eventos emitidos hoy**:
- Frontend: `signup_step_view` (alta paso 1/2/3), `signup_submit_started`, `signup_completed_free` (con `ppIdentify`), `whatsapp_click` (en `/c/:slug`).
- Server: `signup_completed_free` desde `register-free`, `signup_completed_paid` desde `stripe-webhook`.

**Banner consentimiento** (`public/js/privacy-banner.js`): refactor de informativo a consent gate con dos botones (Aceptar / Rechazar). Flag `pp_privacy_ack` en `localStorage` con valores `accepted` / `rejected` (compat con valor legacy `1` = `accepted`).

### B2B Stripe Subscription (Bloque A — monetización recurrente por org)

Carril en construcción para llevar las orgs a Stripe Subscription en lugar del flujo manual de admin-orgs. Modelo: **seat-based** (€/profesional/mes con Stripe `quantity`), comisión **recurring** sobre cada `invoice.paid` para el agente que cerró la org, **Enterprise gated** vía form `lead-b2b` (no precio recurrente self-serve).

**Endpoint `create-org-checkout.js`** (`POST /api/create-org-checkout`):
- Body: `{ tier: 'team'|'org', cycle: 'monthly'|'annual', seats: int 1-500, org_name, email, agent_code?, slug?, idioma? }`.
- Mapea `(tier, cycle)` a uno de los 4 prices Stripe (`STRIPE_PRICE_TEAM_MONTHLY`/`_ANNUAL`, `STRIPE_PRICE_ORG_MONTHLY`/`_ANNUAL`). Si el env var está vacío → 503 (permite activar tiers por separado).
- `mode='subscription'`, `line_items: [{ price, quantity: seats }]` — Stripe controla el MRR; cambios futuros de seats van via `customer.subscription.updated`.
- `agent_code` (de `?via=agent-XXXX` en la landing) viaja en `session.metadata` **Y** en `subscription_data.metadata` para que el webhook lo encuentre en `invoice.paid` sin tener que retro-buscar la session original. `agent_code` malformado se silencia (cae a venta directa).
- Sin `agent_code` → `organizations.agent_code = NULL` post-webhook (bolsa founder; el admin podrá reasignar desde admin-orgs en Bloque D).
- Rate-limit 10 req / 10 min / IP, mismo patrón que `create-checkout`.
- `success_url` / `cancel_url` apuntan a `/${idioma}/empresas` con flag `?subscribed=1` en success.

**Schema (migración 029)** — extiende `organizations` y crea `org_invoices`:
- `organizations.agent_code text NULL` — atribución comercial. NULL = bolsa founder. Indexado parcial.
- `organizations.stripe_customer_id text NULL` — para resolver org desde `customer.subscription.*` (Stripe sólo manda el customer en algunos eventos).
- `organizations.stripe_subscription_id text NULL UNIQUE` — clave de upsert en eventos de subscription.
- `organizations.tier text NULL` — CHECK `'team' | 'org' | 'enterprise'`.
- `organizations.cycle text NULL` — CHECK `'monthly' | 'annual'`.
- `organizations.seats integer NULL` — cantidad actual.
- `organizations.subscription_status text NULL` — mirror del estado Stripe (`active`, `past_due`, `canceled`, etc). Sin CHECK para no acoplarse al enum si Stripe añade estados.
- `organizations.current_period_end timestamptz NULL` — para notificaciones y display de "renueva el ...".
- `org_invoices` — histórico de `invoice.paid`. Permite al portal de agentes calcular comisión recurrente sin re-llamar a Stripe. `agent_code` se persiste como snapshot al momento del invoice (atribución histórica estable si la org se reasigna). Indexada por `(agent_code, paid_at DESC)` y por `organization_id`.

**agent-data.js extendido**:
- Carga `org_invoices` propias (`agent_code = agentCode`) y de sub-agentes (`in subCodes`).
- Carga `organizations` activas atribuidas al agente para calcular MRR estimado (monthly → directo, annual → /12).
- `months[]` ahora incluye `card_commission`, `org_commission` y un `commission` total. Cada periodo también lleva `own_org_invoices` y `sub_org_invoices`.
- Nuevos campos en `summary`: `org_count` (orgs activas), `org_mrr_eur`.
- Nuevos campos top-level: `recent_org_invoices` (últimos 20), `orgs` (todas las atribuidas, no soft-deleted).
- Comisión org: `agentRate%` directo sobre `amount_cents`. L2-on-L1 override 5% sobre invoices de sub-agentes (mismo modelo que cards).
- Try/catch defensivo en las queries de `org_invoices` y `organizations` — si la migración 029 aún no se ha ejecutado en un entorno, agent-data sigue funcionando para el carril autónomo.

**Eventos Stripe (Bloque B)** — `stripe-webhook.js` delega los 4 eventos de subscription al lib `lib/org-subscription.js`:

| Evento Stripe | Acción |
|---|---|
| `checkout.session.completed` con `metadata.kind='org-subscription'` | Inserta `organizations` con slug único (resuelve colisiones con sufijo `-2/-3/…`), persiste `tier/cycle/seats/agent_code/stripe_customer_id/stripe_subscription_id`, envía welcome email con magic-link al panel (`signPanelSession` 7d). Idempotente: replay del mismo `stripe_subscription_id` devuelve `replayed=true` sin re-insert. |
| `customer.subscription.updated` y `customer.subscription.created` | UPDATE en `organizations` por `stripe_subscription_id`: `subscription_status`, `seats` (de `items.data[0].quantity`), `current_period_end`. Si la sub aún no está en BD (carrera con el checkout), no-op silencioso — el siguiente evento la encontrará. |
| `customer.subscription.deleted` | UPDATE `subscription_status='canceled'`. **No** soft-deleta la org (los cards públicos siguen funcionando hasta `current_period_end`). El admin decide la limpieza efectiva desde admin-orgs. |
| `invoice.paid` con `subscription` no-null | UPSERT en `org_invoices` con `onConflict='stripe_invoice_id'`. Snapshot de `agent_code/tier/cycle/seats` preferentemente de la org en BD (refleja estado actual); fallback a `subscription_details.metadata` si la org aún no existe. Invoices sin subscription (one-shot autónomo) se ignoran. |

El carril autónomo (`checkout.session.completed` sin `metadata.kind`) sigue intacto.

**Welcome email B2B** (`buildOrgWelcomeEmail` en `lib/org-subscription.js`):
- Asunto + cuerpo localizados es/ca según `session.metadata.idioma`.
- CTA principal: `${siteUrl}/panel.html?session=<jwt>` (JWT firmado por `signPanelSession`, TTL 7d).
- Bloque "¿Qué hacer ahora?" con 3 pasos: logo+color, invitar equipo en lote, compartir `/e/:slug`.
- Si Resend falla, el cliente puede pedir el magic-link estándar en `/panel.html` con su email — `panel-auth.js` lo regenera.

**Bloques aterrizados**:
- Bloque A — `create-org-checkout` (Stripe Subscription).
- Bloque B — `stripe-webhook` enruta 4 eventos de subscription al lib `org-subscription`.
- Bloque C — migración 029 + `agent-data` con comisión B2B recurrente.
- Bloque D — UI agente (tabs Autónomos/B2B + generador `?via=`) + captura de atribución en landing → `b2b_leads.agent_code` (migración 030). **Phase 2** ✅ — carry-over automático `b2b_leads.agent_code → organizations.agent_code` al asociar el lead a la org desde el Studio (`leads_assign`), sin pisar atribución existente.
- Bloque E — wizard onboarding 3 pasos en `/panel.html` cuando `logo_url IS NULL` + `upload-org-logo-panel.js` scoped al JWT del cliente.

### Quipu integration (Verifactu/AEAT)

`netlify/functions/lib/quipu-client.js` is a **skeleton** with the contract (`createInvoice`, `voidInvoice`, `getInvoice`) but no real implementation — every method throws `not implemented`. It is intentionally unwired so that any accidental call fails loudly instead of silently emitting nothing to AEAT.

The implementation lands in Sprint 3, after:
- the provider is selected (Quipu preferred, plan B Holded, plan C FacturaDirecta) and the API validation week closes with a GO,
- the issuer's autónomo registration is formalised (NIF active),
- Stripe live and Stripe Subscription are activated.

Env vars (see `.env.example`): `QUIPU_CLIENT_ID`, `QUIPU_CLIENT_SECRET`, `QUIPU_API_BASE`, `QUIPU_ENV`.

### Cantera · vertical deporte base

Carril sports_club montado sobre la infra B2B existente (no es un fork, es una extensión gateada por discriminadores). Activación runtime con `CANTERA_VERTICAL_ACTIVE=1`; cualquier otro valor lo apaga limpiamente. Las tablas y columnas creadas por la migración 033 quedan dormidas — cero impacto en autónomos y B2B genérico.

> **Estado actual del sprint + decisiones pendientes**: ver `docs/cantera-handoff.md`. Cuando arranque un hilo nuevo, leerlo después de esta sección.

**Decisiones-marco** (D1/D2/D3 — heredadas, no re-debatir):

- **D1** · Una sola tabla `cards` con discriminador `card_kind` (`autonomo` | `player` | `club_staff`). Reusa foto_url, edit_token, kit_email_sent_at, visits, slug-as-PK, idioma, downloads. Campos no aplicables (sector, servicios, whatsapp comercial) quedan NULL para cards no-autónomas.
- **D2** · `cards.organization_id` se mantiene como "club actual activo" (estado denormalizado, fast queries). La verdad histórica vive en `member_club_seasons`. El handoff entre clubes = transacción que cierra la fila vieja, abre la nueva y actualiza `cards.organization_id`. Esto preserva `card.js` y `org.js` sin tocarlos.
- **D3** · `organizations.kind` (`business` | `sports_club`) + `organizations.sport` (`futbol`, `baloncesto`, …) permiten que despachos/consultoras y clubes deportivos convivan. El Studio, panel cliente y `/e/:slug` ramifican por `kind`. Multi-deporte está por diseño aunque el seed sólo contiene fútbol.

**Tablas (migración 033)**:

- **`cards` extendida** — `card_kind` (default `'autonomo'`), `birth_date_encrypted` (bytea; cifrado AES-256-GCM app-side con `CANTERA_PII_KEY` vía `lib/pii-crypto.js` — ver nota de capa 1 abajo), `birth_year` (en claro, único campo necesario para queries de categoría), `gender` (`M`/`F`/`X` nullable), `public_card` (boolean; para `card_kind='player'` arranca `false` hasta consentimiento parental, gatea `/c/:slug`).
- **`organizations` extendida** — `kind`, `sport`, `stripe_connect_account_id`, `stripe_connect_charges_enabled`, `stripe_connect_payouts_enabled`. Connect **Express** con onboarding incremental (la responsabilidad fiscal queda 100% en el club; PerfilaPro cobra `application_fee_percent`).
- **`card_admins`** — multi-admin sobre la card del jugador. Roles: `tutor_legal`, `tutor_secundario`, `player_self`, `club_admin`. Cada admin tiene su propio `edit_token` (32-byte hex). Reemplaza el modelo single-token `cards.edit_token` sólo cuando `card_kind='player'`; para autónomos sigue intacto.
- **`card_consents`** — audit trail LOPDGDD append-only. Tipos: `parental_initial`, `data_processing`, `public_visibility`, `club_handoff`, `image_rights`, `transfer_to_player`. RLS bloquea UPDATE/DELETE (`REVOKE UPDATE, DELETE ... FROM PUBLIC`) incluso para service_role — blindaje contra un endpoint mal escrito que borre evidencias.
- **`sports_categories`** — lookup multi-deporte. Sport + code (`alevin`, `infantil`, `cadete`, …) + display_name_es/ca + offsets birth_year. Seed inicial sólo fútbol (7 categorías). Read-only público vía policy.
- **`member_club_seasons`** — *core relacional*. Una fila por `(card, club, temporada, role)`. Para jugadores: dorsal + position + category + stats_jsonb. Para staff (entrenador, delegado, médico, fisio, preparador, presidente, directiva): mismos campos pero sin dorsal/position. CHECK `dorsal IS NULL OR role='jugador'` lo garantiza. Índice único parcial `idx_player_active_globally` (sobre `card_slug WHERE left_at IS NULL AND role='jugador'`) implementa la regla federativa de "un jugador no puede estar fichado por dos clubes a la vez" (se relaja a `(card_slug, sport)` cuando se active multi-deporte). Al cerrar fila (`left_at NOT NULL`), `closed_snapshot_jsonb` congela stats + dorsal + categoría — histórico inmutable aunque luego cambien las stats por correcciones.
- **`card_print_orders`** — pedido de carnet PVC + NFC. Status (`pending` → `paid` → `sent_to_printer` → `shipped` → `delivered`). Kind (`setup`/`renewal`/`replacement`). El cobro va directo a PerfilaPro (no Connect): 12€ setup, 6€ renovación anual. NFC UID se registra al impresionar; índice único parcial sobre `nfc_uid` para que un chip no pueda asignarse a dos cards.
- **`parent_subscriptions`** — cuotas mensuales padre→club vía Stripe Connect. Diferenciada de `org_invoices` (que es B2B genérico no-Connect). Cobro a la cuenta conectada del club; `application_fee_bps` cae en la cuenta platform.
- **`match_stats`** — eventos crudos de partido. Opcional (clubes que usen la app de stats). Lo agrega `member_club_seasons.stats_jsonb` periódicamente.

**Tablas/columnas (migración 034 · capa 0.5)** — aterriza Q1=sí (Bizum/efectivo en MVP) y Q2=texto libre (histórico pre-plataforma) del handoff:

- **`external_payments`** — cobros manuales fuera de Stripe Connect (Bizum personal del coordinador, efectivo, transferencia). Una fila por pago: `card_slug` + `organization_id` + `period` (mes facturado, nullable para pagos sueltos) + `amount_cents` + `currency` + `method` (`bizum`/`efectivo`/`transferencia`/`otro`) + `recorded_by` (email del admin que lo apuntó) + `paid_at` + `receipt_number` (nullable, número del recibo informativo si el padre lo pide) + `notes` + `concepto` (migración 042, nullable; nombre del concepto del plan a medida que cubre el cobro, p.ej. "Inscripción" — espejo de texto, no FK; lo usa la matriz de Cobros para casar el pago manual con su columna cuando el club cobra por plan). La pestaña **Cobros** del Studio une `parent_subscriptions` (Stripe) + `external_payments` (manual) en una sola vista de "quién pagó". **NO es registro fiscal**: la factura/recibo SEPA legal la emite el club fuera de PerfilaPro; `receipt_number` es para el recibo informativo (plantilla "recibo", no "factura", de `invoice-utils.js`). FK sin `ON DELETE` (mismo criterio que `parent_subscriptions`): un cobro no se borra en cascada al limpiar la card. Índice único parcial sobre `receipt_number` cuando no es NULL.
- **`member_club_seasons.previous_club_name`** (text, nullable) — nombre legible del club del que llega el jugador cuando ese club **no** está en PerfilaPro (caso dominante en fase 1: casi todos los fichajes entrantes vienen de clubes off-platform). No enlaza a `organizations` — es captura de histórico legible, no relación. El handoff transaccional entre clubes PerfilaPro sigue usando `organization_id`.

**Helpers (capa 1)** — ladrillos puros que reusan todos los endpoints del carril; cada uno aislado y testeado (`tests/lib-cantera-*.test.js`, `lib-card-kind`, `lib-pii-crypto`, `lib-sports-categories`, `lib-external-payments`):

- **`lib/cantera-flag.js`** — `isCanteraActive()` (true sólo con `CANTERA_VERTICAL_ACTIVE='1'`) + `canteraDisabledResponse()` (410 Gone). El gate que abre cada endpoint del carril.
- **`lib/card-kind.js`** — constantes `CARD_KINDS` + guards `isAutonomo/isPlayer/isClubStaff/isClubMember`. `cardKindOf` normaliza undefined/null/'' → `'autonomo'` (default de BD), así una card legacy nunca se confunde con player.
- **`lib/pii-crypto.js`** — **decisión de implementación**: la fecha de nacimiento se cifra con **AES-256-GCM en Node** (no pgcrypto DB-side). Motivo: pgcrypto vía supabase-js exigiría funciones SQL SECURITY DEFINER y pasar la clave a la BD en cada query; con AES app-side la clave nunca sale del entorno Netlify y es testeable offline. La columna sigue siendo `bytea` (se guarda el blob `[iv|authTag|ciphertext]` como hex `\x…`). `CANTERA_PII_KEY` se lee LAZY (importar el módulo nunca rompe si falta la env var). `decryptBirthDate` es defensivo (devuelve null, no lanza). `birthYearFromDate` puebla el `birth_year` en claro.
- **`lib/sports-categories.js`** — resuelve categoría desde `birth_year` + offsets del catálogo, relativos al año de inicio de temporada (`categoryForBirthYear`). `currentSeasonStartYear` usa cutoff julio (temporada española arranca en verano). `parseSeasonStartYear`/`formatSeason` manejan `YYYY-YY`. `listSportsCategories(db, sport)` carga el catálogo ordenado.
- **`lib/external-payments.js`** — `PAYMENT_METHODS` + `buildPaymentRow` (valida/normaliza, devuelve `{row,error}` sin tocar BD) + `recordExternalPayment` (inserta tras validar) + `listPaymentsByClub`/`listPaymentsByCard`. Period opcional `YYYY-MM`, amount entero ≥ 0, currency default `eur`.

**Ownership y portabilidad de la card**:

La card pertenece al jugador, no al club. Cuando un chaval cambia de club, su `cards` row no se duplica — viaja con él. Lo que cambia es:

1. `member_club_seasons` cierra la fila vieja (`left_at = NOW()`, `exit_reason = 'fichaje'`, `closed_snapshot_jsonb` = stats finales).
2. Inserta fila nueva (mismo `card_slug`, nuevo `organization_id`, dorsal/categoría del club nuevo).
3. `cards.organization_id` se actualiza al nuevo club.
4. `card_consents` recibe insert con `consent_type = 'club_handoff'` y `related_club_id = club_anterior`.

Las 4 ops viven en una transacción. El visit log (`visits`), foto, edit_tokens de los tutores y todo el histórico previo queda intacto.

**Roles y permisos**:

- **Tutor legal** (padre/madre con potestad) — admin completo de la card del menor mientras éste no haya transferido la titularidad. Aprueba handoffs entre clubes. Único que puede ejercer `delete-account` y `export-data` para datos del menor.
- **Tutor secundario** (segundo progenitor, abuelo, tutor pedagógico) — admin compartido. Puede editar foto/datos, no puede aprobar handoff ni ejercer derechos LOPD.
- **Club admin** — escribe `dorsal`, `category`, `position`, `team_name`, `stats_jsonb` mientras la membership esté activa. No toca nombre, foto ni datos del menor. Pierde acceso al cerrar `left_at`.
- **Player self** — se activa a los 16 años con opt-in parental (`consent_type='transfer_to_player'`). Los tutores NO se revocan automáticamente; el chaval decide si los mantiene o no.

**Consentimiento parental LOPDGDD (art. 7 LO 3/2018)**:

Doble verificación obligatoria antes de marcar `public_card=true`, antes del primer handoff y antes de cualquier `image_rights`. Mecanismo: (1) click en magic-link enviado al `tutor_legal.email`, (2) confirmación adicional via code SMS al teléfono que el club registró al fichar o validación NIF parcial. Sólo entonces se inserta `card_consents` con `granted_by_email`, `ip_address`, `user_agent` y `evidence_jsonb` con snapshot del documento aceptado + hash. El audit trail es append-only por construcción RLS.

**Implementación (capa 3c)** — `parent-consent.js` (`POST /api/parent-consent`) + `lib/consent.js`. Auth parent-panel (1er factor = control del email). **2º factor MVP = la fecha de nacimiento del menor** (`body.birth_date`, verificada contra `birth_date_encrypted` vía `lib/pii-crypto`, con fallback a `birth_year` si no hay `CANTERA_PII_KEY`): es el dato que el club registró al fichar, un factor de conocimiento sin infra extra, **reemplazable/reforzable por OTP SMS** cuando se cablee un proveedor (solo toca `lib/consent.verifySecondFactor`). Tipos que concede el tutor: `parental_initial`, `data_processing`, `public_visibility` (pone `cards.public_card=true`), `image_rights`. `lib/consent.recordConsent` inserta en `card_consents` con `evidence_jsonb` = `{document_version, document_hash (sha256), second_factor, accepted_at, ip_address, user_agent}`. El gate del 2º factor también se aplica en **`accept-transfer`** (el handoff exige doble verificación): sin `birth_date` correcto, el traspaso no se ejecuta. `club_handoff` lo graba la RPC de 3b; `transfer_to_player` (opt-in jugador 16+) queda fuera de MVP.

**Cobros · Stripe Connect (capa 4)**:

- **Onboarding (capa 4a)** — `stripe-connect-onboard.js` (`POST /api/stripe-connect-onboard`, auth org-panel del club, solo `kind='sports_club'`). Connect **Express** (NIF/IBAN/responsabilidad fiscal del club; PerfilaPro cobra `application_fee` sobre las cuotas; Stripe hospeda onboarding+verificación). Onboarding **API-based vía Account Links** (no OAuth → no necesita `STRIPE_CONNECT_CLIENT_ID`): `action:'onboard'` crea la cuenta `express` (`country:'ES'`, capabilities `card_payments`/`sepa_debit_payments`/`bizum_payments`/`transfers`) si falta (persiste `stripe_connect_account_id`) y devuelve un Account Link hospedado con `collection_options.fields='currently_due'` (**onboarding incremental**: el club empieza a cobrar con lo mínimo y completa el resto según sube volumen); `action:'status'` hace retrieve y persiste `stripe_connect_charges_enabled`/`payouts_enabled`. 503 si Stripe no está configurado. El Studio (capa 6) consumirá ambos. La frescura proactiva de los flags vendrá del evento `account.updated` en la capa 4d. **Bizum** entra como capability de la cuenta Express del club, pero solo se ofrece en checkouts one-shot puros (ver más abajo). **Nota de migración**: el cambio Standard→Express solo aplica a cuentas NUEVAS (las cuentas Standard ya creadas no se pueden convertir); seguro porque no había cuentas conectadas reales al hacer el cambio.
- **Cuota mensual padre→club (capa 4b)** — `create-parent-checkout.js` (`POST /api/create-parent-checkout`, auth parent-panel del tutor). Q3=voluntario: el tutor activa la cuota de su hijo/a desde el panel. Checkout Session en modo `subscription` como **direct charge sobre la cuenta conectada del club** (header `stripeAccount`), con `price_data` inline (€ mensual = `organizations.cantera_monthly_fee_cents`, migración 036) y `application_fee_percent = STRIPE_PLATFORM_FEE_BPS/100` (omitido si 0). 409 si el club no está conectado / sin `charges_enabled` / sin cuota configurada / ya hay cuota activa para el jugador. La fila `parent_subscriptions` la materializa el webhook (capa 4d); aquí solo se genera la sesión. La cuota por club (no por categoría) es MVP; per-categoría es refinamiento futuro.
- **Setup-fee carnet + cobros manuales (capa 4c)** — `create-setup-fee-checkout.js` (auth org-panel): el club paga a PerfilaPro la impresión de carnets PVC+NFC (12€ setup / 6€ renovación, Stripe Price IDs `STRIPE_PRICE_PLAYER_SETUP_FEE`/`_RENEWAL`) en una Checkout Session modo `payment` **directa a la plataforma** (no Connect), `quantity` = nº de jugadores válidos del club. Crea filas `card_print_orders` `pending` enlazadas a la sesión (`stripe_payment_intent_id=session.id`); el webhook (4d) las marca `paid`. `record-external-payment.js` (auth org-panel, acciones `record`/`list`) registra cobros manuales Bizum/efectivo/transferencia en `external_payments` (vía `lib/external-payments`), `recorded_by='org:<slug>'`, solo jugadores del propio club — NO mueve dinero, es la "lista de quién pagó" que une Stripe + manual en la pestaña Cobros.
- **Eventos webhook Connect (capa 4d)** — `lib/cantera-webhook.js`, enrutado desde `stripe-webhook.js` ANTES del carril B2B/autónomo. Verificación de firma **dual**: primero `STRIPE_WEBHOOK_SECRET`, fallback a `STRIPE_CONNECT_WEBHOOK_SECRET` (las cuotas direct-charge llegan desde cuentas conectadas y pueden ir firmadas con secreto separado). Eventos: `account.updated` → refresca `stripe_connect_charges_enabled`/`payouts_enabled` del club; `checkout.session.completed kind=cantera-parent-fee` → upsert `parent_subscriptions` (idempotente por `stripe_subscription_id`); `customer.subscription.{created,updated,deleted}` con `metadata.kind=cantera-parent-fee` → estado/periodo/importe (deleted → `canceled`); `checkout.session.completed kind=cantera-print` → marca `card_print_orders` `paid` por `stripe_payment_intent_id=session.id`; `invoice.paid` de cuota padre se reconoce (`subscription_details.metadata`) y se ACKea sin tocar el handler B2B. Sin migración ni route nueva (reusa el endpoint webhook existente).

**Plan de pagos a medida cobrado por Stripe (migración 039 · 4 fases)**:

El plan de pagos a medida de la campaña (conceptos con fecha en `enrollment_campaigns.concepts_jsonb`) se puede cobrar por Stripe Connect (no solo manual), para que el dinero — y la `application_fee` — pase por Stripe. **Manual (`external_payments`) sigue como alternativa** para clubes sin Stripe.

- **`enrollment_charges` (migración 039)** — un cargo por concepto y jugador: `concepto`, `amount_cents`, `due_date`, `status` (`scheduled`/`processing`/`paid`/`failed`/`canceled`/`manual`), `application_fee_cents` (snapshot), `stripe_customer_id`, `stripe_payment_method_id` (mandato guardado), `stripe_payment_intent_id`. RLS on + REVOKE. Índice parcial `(due_date) WHERE status='scheduled'` para el cron.
- **`lib/enrollment-charges.js`** (puro) — `splitPlanByDue` (qué vence ya vs futuro, ventana 14 días), `buildChargeRows`, `applicationFeeCents`, `sumCents`.
- **Inscripción online (Fase 2)** — cuando el club tiene Connect activo y la campaña tiene plan, `enrollment-page` ofrece "pagar online (SEPA/tarjeta)". `create-enrollment-checkout` detecta el plan → materializa los `enrollment_charges` (todos `scheduled`) y abre un Checkout `kind='cantera-plan'`: modo `payment` que cobra lo que vence ya + `application_fee_amount`; modo `setup` si nada vence aún. Idempotente por jugador. **Mandato + Bizum (`lib/enrollment-checkout.buildPlanCheckoutSessionParams`, param `hasScheduled`)**: si quedan plazos futuros que cobrará el cron, el checkout añade **`setup_future_usage='off_session'`** (+ `customer_creation:'always'`) para guardar el mandato y se limita a `['card','sepa_debit']`. Si el plan entero vence ya (**one-shot puro**, `hasScheduled=false`), NO guarda mandato y ofrece además **`bizum`** en `payment_method_types` — pago push autenticado sin contracargos, pero que no deja mandato, por eso solo cabe aquí. El default del param es conservador (`hasScheduled=true`: guarda mandato, sin Bizum); el endpoint pasa `scheduled.length > 0`.
- **Webhook (`lib/cantera-webhook.handlePlanCheckoutCompleted`)** — `checkout.session.completed kind=cantera-plan`: resuelve el `payment_method` (vía PI/SetupIntent en `event.account`), lo guarda + `customer` en los cargos del jugador, y marca `paid` los que vencían ya.
- **Cron (Fase 3, `charge-due-enrollment-concepts`)** — diario 06:00: cobra los `scheduled` vencidos con mandato (PaymentIntent off-session, `idempotencyKey` por cargo). `handlePlanPaymentIntent` cierra el estado en `payment_intent.succeeded/payment_failed` (metadata `kind=cantera-plan` + `charge_id`) — cubre tarjeta y la liquidación SEPA diferida (`processing` → `paid`/`failed`).

**Aviso al club en cada inscripción** — además del email de confirmación al tutor, `enrollment-submit` manda un email best-effort al admin del club (`organizations.email`, el mismo del magic-link del Studio) con el mínimo para encuadrar al jugador: **nombre · año de nacimiento · categoría resuelta** (+ temporada y CTA al panel). Siempre en español (el Studio del club es es-only). Gateado por `org.email` presente — si el club no tiene email configurado, se omite sin romper la inscripción. `buildClubEnrollmentEmail` exportado para test. (Canal email; WhatsApp quedaría como segundo canal cuando se cablee un proveedor BSP — Twilio/Meta Cloud API — con plantilla aprobada.)
- **Cobros (Fase 4)** — acción org-panel `plan_charges` agrupa los cargos por jugador (estado por concepto + cobrado/total); `panel.html` lo pinta en la pestaña Cobros con un pill por concepto (✅ pagado · ⏳ programado · ⌛ en curso · ⚠️ fallido).

**Matriz de Cobros consciente del modelo (migración 042)** — la "Matriz de la temporada" de la pestaña Cobros se adapta al modelo de cobro del club, que fija la campaña (`enrollment_campaigns`): si la campaña tiene un plan a medida (`concepts_jsonb.plan`), `billing_matrix` devuelve `model:'plan'` con una **columna por concepto** (Inscripción, Material, 2º plazo…) en vez de por mes; si no, `model:'monthly'` con la rejilla mensual de siempre (matrícula + N mensualidades). En modo plan, el estado de cada concepto concilia dos fuentes casadas por nombre de concepto: `enrollment_charges` (Stripe, estado granular paid/scheduled/processing/failed) y `external_payments.concepto` (cobros manuales Bizum/efectivo apuntados a ese concepto). El modal "Apuntar pago manual" muestra un selector de concepto en lugar del campo de mes cuando el club está en modelo plan, y `record-external-payment` persiste `concepto`. Así un club tipo *Murcia Promesas* ve su propia estructura de cobro en vez de la rejilla de mensualidades genérica.

Los **KPIs de la pestaña Cobros y la tabla "Estado por jugador"** también ramifican por modelo: `get_club_stats` carga la campaña abierta y, si lleva plan, devuelve `payments.model='plan'` con la semántica del plan en vez de la mensual — "Al día"→**Plan completo** (jugadores con todos los conceptos pagados), "Pendientes"→**Plan pendiente**, "MRR estimado"→**Recaudado** (`collected_cents`), "Cobertura"→**cobertura del plan** (`collected_cents ÷ expected_cents`, con `expected_cents = plan_total × nº jugadores`), más `concepts_paid/concepts_total` y un array `players[]` con el progreso por jugador (`status` paid/partial/pending + `concepts_paid/concepts_total` + cobrado/total). La tabla "Estado por jugador" pasa a columnas Jugador · Categoría · Plan (X/Y conceptos) · Cobrado/Total. La reconciliación reusa `computePlanBilling` (Stripe `enrollment_charges` + `external_payments.concepto`), el mismo núcleo que la matriz. Sin plan, `payments.model='monthly'` y los KPIs mensuales (cuota/MRR del periodo vigente) quedan idénticos. Los chips de cobros de la pestaña Estadísticas (`renderClubStats`) se adaptan al mismo `payments.model`.

**Carnet físico PVC + NFC**:

`printable-card-utils.js` extendido con `buildPlayerCardPVC({ card, club, season, nfcUrl })` — formato ISO 7810 (85×55mm, mismas dims que la tarjeta de visita B2B), branded con `color_primary` del club, escudo (logo_url fetcheado defensivo), foto del jugador (`card.foto_url`), dorsal grande, categoría/equipo y QR que apunta a `/c/:slug` (objetivo del NFC). `buildPlayerCardsBookletPDF({ players, club, siteUrl })` genera el booklet multi-página (un carnet por jugador, escudo cacheado una vez, fotos en paralelo). Setup fee 12€ por fichaje / 6€ renovación los cobra la capa 4c.

**Export e impresión (capa 5)** — `print-order-export.js` (`POST /api/print-order-export`, auth founder password+TOTP): `format='csv'` (default) devuelve el lote de `card_print_orders` filtrado por `status` (default `paid`) y opcional `org_slug`, con el nombre del jugador resuelto — es el CSV que el founder manda a la imprenta (`PRINT_PROVIDER='manual'`); `format='pdf'` arma el booklet de carnets (`buildPlayerCardsBookletPDF`) para los pedidos del club, devuelto como `pdf_base64`. `nfc-register.js` (`POST /api/nfc-register`, auth founder): el operario registra el `nfc_uid` del chip al impresionar (por `order_id` o último pedido del `card_slug`), avanza el estado a `sent_to_printer`; colisión de UID (índice único parcial de la 033) → 409.

**Studio del club** (`/panel.html` con `org.kind='sports_club'`):

Tabs: Plantilla (acordeón de categorías + grid de jugadores/staff por categoría con dorsal/cuota), Stats (KPIs club + partidos), Fichajes (bandeja entrante/saliente + form alta), Carnets (impresión batch + tracking), Cobros (MRR del club + status cuotas + onboarding Stripe Connect), Branding (escudo + colores, reusa B2B), ⚙ (legal + cuota por categoría + invitar otros admins). La barra de pestañas reflota a varias filas en móvil (`flex-wrap` bajo `@media (max-width:600px)`) — antes desbordaba en horizontal sin affordance y Carnets/Cobros/Branding quedaban ocultas.

**Modelo de cobro único en Inscripciones** — el club elige UN modelo con el selector `#enrModel`: **plan de pagos a medida** (conceptos con fecha, cobrable por Stripe) o **cuota mensual simple** (matrícula + mensualidades). `applyEnrollModel()` muestra solo los campos del modelo activo (`#enrPlan` vs `#enrMonthlyFields`); al abrir la campaña el modelo queda fijado por sus datos (concepts presentes → plan) y el selector se bloquea. El handler de "Abrir inscripciones" envía únicamente los campos del modelo elegido (plan → solo `concepts`, exige ≥1; mensual → matrícula/cuota/mensualidades + `concepts:[]`), así la campaña abierta nunca queda con los dos modelos mezclados.

**Equipos gestionados del club (migraciones 040 + 041)** — el coordinador define los equipos reales del club, pero un equipo NO es texto libre: es **el club encuadrado en una competición** del cuadro federativo (la competición ya define la categoría de edad). Tabla `club_teams` (`organization_id`, `name` —derivado—, `category_id` FK → `sports_categories` nullable, `competition_id` FK → `sports_competitions`, `label` sufijo A/B, `color` opcional `#RRGGBB`, `sort_order`, soft-delete) + columna `member_club_seasons.team_id` (FK → `club_teams`, `ON DELETE SET NULL`). `team_name` se conserva como **espejo denormalizado** (lo leen `billing_matrix`/CSV): cuando hay `team_id`, `org-panel` sincroniza `team_name`; sin `team_id`, el texto libre antiguo se sigue mostrando.

**Región federativa por club (migración 047)** — `organizations.region` dice de qué federación es el club y, por tanto, qué cuadro de competiciones ve al crear equipos. `NULL` = `'murcia'` (lo resuelve `lib/club-teams.competitionRegion`), así que los clubes anteriores a la 047 no notan el cambio. `loadCompetitions` filtra por `(sport, region)` y `team_create`/`team_update` rechazan un `competition_id` de otra federación aunque llegue por body forjado — sin ese filtro, sembrar una segunda federación haría que todos los clubes vieran las dos mezcladas. El founder marca la región desde admin-orgs (campo *Federación* del form de org, visible solo con `kind='sports_club'`); `admin-orgs list` reintenta el SELECT sin `region` si la 047 aún no se ha ejecutado, para no dejar el Studio sin listado. La 047 siembra el **cuadro femenino de la FCF** con `region='catalunya'`: estatal (Liga F → Tercera Federación Femenina), territorial sènior (Preferent, Primera, Segona, Amateur F-7) y base (Juvenil F-11; Cadet F-11 y F-7; Infantil F-7 y F-11; Aleví F-7; Benjamí F-7). La **048** completa el masculino: estatal (Primera División → Tercera Federación), territorial (Lliga Elit, Primera/Segona/Tercera/Quarta Catalana) y base. Ojo a la particularidad catalana: la FCF compite en base **por año de nacimiento**, así que Benjamí, Aleví, Infantil y Cadet llevan dos competiciones paralelas cada una (S9/S10, S11/S12, S13/S14, S15/S16) apuntando a la misma categoría de edad — un club con equipo de cada año los encuadra por separado en vez de tirar del sufijo A/B. Formatos catalanes: F-5 en debutant, F-7 hasta aleví, F-11 desde infantil (en Murcia ese tramo es F-8). Ninguna de las dos siembra copas ni fases finales — un equipo no se encuadra en ellas, se clasifica — ni los grupos territoriales (los 10 grupos de Tercera Catalana en Barcelona, etc.), que cambian por sorteo cada temporada.

**Catálogo de competiciones (migración 041)** — `sports_competitions` es un catálogo de lectura pública (mismo patrón que `sports_categories`) sembrado con el cuadro de la Federación de Murcia, masculino + femenino: `sport`, `region` ('murcia'), `gender` ('M'/'F'/'X'), `category_group` (cabecera 'Cadetes', 'Femenino'…), `category_id` (FK → `sports_categories`, NULL cuando la competición cruza edades), `name` ('Primera Cadete'), `format` ('F-11'/'F-8'/'F-9'/'F-5'), `sort_order`. El equipo se crea eligiendo una competición; nombre = `name` + `label` opcional, categoría = la de la competición.
- Backend (`org-panel.js`, auth org-panel, gate flag + `sports_club`): acciones `teams_list` / `team_create` (recibe `competition_id` + `label` + `color`, deriva nombre y categoría) / `team_update` (recalcula nombre desde la competición resultante) / `team_delete` (soft-delete + desasigna `team_id=team_name=NULL`). `get_roster` devuelve `teams` (con `category_name`, `competition_id`, `label`, `player_count`) y `competitions` (catálogo agrupado para el desplegable), y resuelve `team_name` desde `team_id`. `enrollment_assign` acepta `team_id` por jugador, valida que pertenece a ESTE club (cross-club → fila fallida) y denormaliza `team_name`. Validaciones puras en `lib/club-teams.js` (`normalizeTeamColor` hex, `normalizeTeamLabel` ≤8, `isValidTeamId` uuid).
- Frontend (pestaña Plantilla): bloque plegable **"⚙ Gestionar equipos"** donde se crea/edita cada equipo con un **`<select>` agrupado de competiciones** (optgroups = `category_group`) + etiqueta A/B + color (CRUD inline) + **barra de filtros** (buscar por nombre · equipo · categoría · estado de cuota, client-side sin re-render) + **toggle "Agrupar por: Categoría ▸ Equipo"**. La columna **Equipo** del roster es un `<select>` con los equipos de la categoría del jugador (los de categoría NULL —competición que cruza edades— aparecen para todos) + "Sin equipo"; el encuadre en lote envía `team_id`.

**Panel del padre** (`/panel.html` con JWT de `card_admins`):

Vista simple: card del hijo (o tabs si tiene varios hijos), stats temporada, histórico de clubes. Banner contextual cuando llega solicitud de handoff con doble verificación inline.

El bloque de cobro se reconcilia con el modelo del club (`parent-data` devuelve `child.plan`): si hay **plan de pagos** (cargos materializados en `enrollment_charges` o campaña abierta con conceptos), oculta "Cuota mensual"/"Estado del pago" y pinta el desglose por concepto con su estado (✅/⏳/⌛/⚠️) + cobrado/total; el botón "Pagar el plan de la temporada" (solo cuando `plan.payable`, i.e. aún sin cargos) llama a `create-enrollment-checkout` con `campaign_id`. Si es **cuota mensual**, mantiene los campos de cuota + "Pagar la cuota con tarjeta" (sin `campaign_id`). El padre **ya no puede dar de baja del club** desde su panel (la baja la tramita el club ante la federación): `cancel-membership` queda restringido a auth org-panel; los derechos LOPD (exportar/borrar datos del menor) se conservan aparte por la vía del edit-token.

**Pago sin Stripe Connect — instrucciones de transferencia/Bizum** (migración 044): el botón de pago online (`data-pay`/`data-payplan`) solo se pinta si `child.club.pay_online` (= `organizations.stripe_connect_charges_enabled`). Cuando el club **no** cobra online — el caso común al arrancar — el panel del padre muestra en su lugar un bloque **"💸 Cómo pagar al club"** con el IBAN + Bizum + instrucciones que el club publicó (`child.club.pay_instructions = {iban, bizum, text}`), el **importe** (pendiente del plan o cuota mensual) y un **concepto auto-generado** (`nombre · categoría`) para que el club concilie. Si el club no ha publicado datos, mensaje genérico ("el club te indicará cómo abonar"). El padre paga por su banco/Bizum y el club apunta el ingreso en Cobros (`external_payments`). El club configura estos datos en la pestaña **Cobros** del Studio (`update_payment_info`).

**Foto del menor desde el panel** — bajo el avatar de cada hijo hay un botón "📷 Añadir/Cambiar foto" que sube o reemplaza la foto del menor vía `upload-player-photo.js` (`POST /api/upload-player-photo`, auth JWT parent-panel). Cierra el hueco del onboarding: en la inscripción la foto solo se captura si el padre marca derechos de imagen; aquí la puede añadir/corregir después y el carnet deja de usar el placeholder. El endpoint verifica que `session.email` es `card_admins` activo (rol `tutor_legal`/`tutor_secundario`/`player_self`) de ESA card, reusa `lib/player-photo.uploadPlayerPhoto` (bucket `Avatars/players/`, ≤2 MB, png/jpg/webp) y escribe `cards.foto_url`. **No** hace pública la card: la visibilidad (`public_card`) sigue gobernada por `parent-consent` (acto separado) — subir la foto nunca expone al menor. Rate-limit 20 req / 10 min / IP, gateado por `isCanteraActive()`.

**Auth del tutor (capa 2)** — `parent-auth.js` (`POST /api/parent-auth { email, idioma? }`) es el espejo de `panel-auth.js` para padres/tutores. Magic-link passwordless: si el email coincide con al menos un `card_admins` activo de rol `tutor_legal`/`tutor_secundario`/`player_self` (NO `club_admin` — ése entra por el Studio B2B), firma un JWT `purpose:'parent-panel'` (TTL 7d, secreto `PARENT_PANEL_JWT_SECRET` con fallback `ORG_PANEL_JWT_SECRET` → `AGENT_JWT_SECRET`) y manda `${SITE_URL}/panel.html?session=<jwt>`. La sesión está scoped al **email**, no a una card: un tutor con varios hijos administra todas las cards donde aparece con ese email. Siempre devuelve 200 (anti-enumeration, igual que `send-edit-link`/`panel-auth`); gateado por `isCanteraActive()` (410 si el carril está off); rate-limit 5 req / 10 min / IP. Las primitivas JWT (`signParentSession`/`verifyParentSession`/`parentAuthFromEvent`) viven en `lib/panel-auth.js` junto a las de org, aisladas por el claim `purpose` (un token org-panel nunca verifica como parent-panel y viceversa).

**Alta de jugador/staff (capa 3a)** — `register-player.js` (`POST /api/register-player`). Lo llama el admin del club desde el Studio (auth JWT **org-panel**, scoped a `session.orgId`; el alta queda forzosamente atada a ese club). Crea: (1) una `cards` con `card_kind='player'` (o `'club_staff'` si `role!='jugador'`), slug **opaco `p-xxxxxxxx`** (anti-doxxing de menores, NO derivado del nombre), `public_card=false` (el menor no es público hasta consentimiento, capa 3c), `birth_year` en claro + `birth_date_encrypted` (si `CANTERA_PII_KEY` está configurada, vía `lib/pii-crypto`); (2) una fila `member_club_seasons` de la temporada vigente (cutoff julio) con dorsal/posición/categoría — la categoría se resuelve con `lib/sports-categories` desde `birth_year` + `organizations.sport`; (3) los `card_admins` (tutor legal obligatorio + tutor secundario opcional, cada uno con su `edit_token`). Cubre dos de los tres caminos del fichaje: **nuevo en plataforma** y **llega de club off-platform** (campo libre `previous_club_name`); el tercero (handoff entre clubes PerfilaPro) es la capa 3b sobre una card existente — `register-player` SIEMPRE crea card nueva. Email best-effort al tutor legal con magic-link parent-panel. Sin transacción multi-statement en la Data API: ante fallo de membership o admins se compensa borrando la card (FK `ON DELETE CASCADE`). Gateado por `isCanteraActive()` (410 off).

**Handoff transaccional entre clubes (capa 3b · migración 035)** — el traspaso de un jugador de un club PerfilaPro a otro (camino 2 del fichaje). A diferencia del alta (3a, compensación app-side), la atomicidad vive en **funciones `SECURITY DEFINER` que corren en una sola transacción Postgres** — un fallo a media operación revierte todo. Migración 035 crea `club_transfers` (solicitud `pending`/`accepted`/`cancelled`/`rejected`, único índice parcial de un pendiente por jugador) + dos RPCs:
- `cantera_execute_transfer(p_transfer_id, p_actor_email, p_actor_role)` — cierra la `member_club_seasons` activa (snapshot inmutable, `exit_reason='fichaje'`), resuelve la categoría en el club nuevo (birth_year + offsets), abre la membresía nueva, actualiza `cards.organization_id` y graba `card_consents(club_handoff)`.
- `cantera_close_membership(p_card_slug, p_exit_reason, p_actor_email)` — cierra la membresía y deja la card sin club activo (baja / fichaje off-platform), cancelando cualquier traspaso pendiente.

Flujo: el club que ficha llama `request-transfer.js` (auth org-panel; valida player con membresía activa en OTRO club; crea `club_transfers pending`; avisa al tutor con magic-link). El **tutor legal** aprueba con `accept-transfer.js` (auth parent-panel; verifica `tutor_legal` activo; dispara `cantera_execute_transfer`). `cancel-membership.js` (auth **solo org-panel** del club dueño — el founder impersonando al club llega con el mismo `purpose`; el tutor NO da de baja desde su panel, la baja la tramita el club ante la federación) cierra la membresía vía `cantera_close_membership` (jugador) o app-side (cuerpo técnico, la RPC es player-only). La migración 035 amplía el CHECK de `card_consents.granted_by_role` con `'founder'` para el override de admin-orgs (`transfer_resolve`). La 2ª verificación LOPDGDD (SMS/NIF) sobre `accept-transfer` la añade la capa 3c; hoy la prueba de identidad del tutor es el control del email (magic-link). Las RPCs se invocan solo desde service_role (`REVOKE ... FROM PUBLIC` + `GRANT EXECUTE TO service_role`).

**Tres operaciones distintas sobre la plantilla (no mezclar)** — el front del club las separa por diseño: (1) **cambiar de equipo** dentro del club = desplegable Equipo + `enrollment_assign` → NO cierra membresía, NO toca cobro; (2) **baja del club** = botón "Baja" (`cancel-membership`) / consola founder (`cantera_close_membership`) → cierra membresía Y desconecta el cobro; (3) **traspaso a otro club** = `cantera_execute_transfer` → el jugador sigue activo en otro club, NO se desconecta cobro aquí (lo monta el club nuevo). El roster (`getRoster`), KPIs (`get_club_stats`), Cobros (`billing_matrix`) y el contador de inscripciones (`enrollment_get`) filtran todos `left_at IS NULL`, así que una baja desaparece de todas las vistas a la vez.

**Teardown de cobro en la baja** (`lib/cantera-billing-teardown.js → teardownPlayerBilling`): SOLO se invoca en la baja del club (cancel-membership camino jugador + founder `cantera_close_membership`), nunca en cambio de equipo ni traspaso. Scoped a `(card_slug, organization_id)`: (a) `enrollment_charges` `scheduled` → `canceled` (plazos futuros del plan sin cobrar; no toca paid/processing/failed); (b) `parent_subscriptions` activas → `stripe.subscriptions.cancel(sub, {stripeAccount})` en la cuenta Connect del club + marca `canceled`. Best-effort y honesto: si Stripe falla o no se puede cancelar (sin cliente/cuenta) NO marca `canceled` (mentiría: Stripe seguiría cobrando) e incrementa `sub_errors`; la baja se completa igual. La respuesta devuelve `{ billing: { charges_canceled, subs_canceled, sub_errors } }` y el front lo muestra en el toast. `cancel-membership` y `admin-orgs` reciben el cliente Stripe inyectable (`makeHandler(db, stripe)` / `makeHandler(db, emailClient, stripe)`).

**Cuerpo técnico del club · `org_admins` (migración 049)**:

Fase 1 de la fusión CATORZE → CANTERA (documento de mapeo en el repo `CatorzeFc`). Hasta aquí un club = un email = un admin: quien tuviera `organizations.email` entraba al Studio con permisos totales. Suficiente para un despacho B2B, no para un club de cantera donde preparación física, fisio, psicología y docencia necesitan entrar cada uno a ver lo suyo.

- **Dos tablas, no una** — `org_admins` es la PERSONA (email + club + `revoked_at` + `last_login_at`); `org_admin_roles` es la relación **(persona, rol, equipo)**. Separadas a propósito: una persona puede tener varios roles (al arrancar, la coordinadora es también nutricionista) y un rol puede tener distinta persona según el equipo (la entrenadora de benjamín no es la de juvenil). Fundirlas perdería el reparto por equipo. `team_id NULL` = todos los equipos del club.
- **Catálogo de roles cerrado** en `lib/club-staff.js` (`direccion_deportiva`, `coordinacion`, `entrenador`, `preparador`, `fisio`, `medico`, `psicologia`, `nutricion`, `aula_academica`, `analisis`, `delegado`, `directiva`), replicado en el CHECK de la 049. **Si añades un rol, toca los dos sitios** — hay un test que lo vigila. La etiqueta libre por club («Mister físico») llega en la fase siguiente, mismo patrón que `club_teams` (competición del catálogo + `label`).
- **Login** — `panel-auth.js` es dueña-primero: si el email está en `organizations.email` manda ese enlace y no mira `org_admins`. Si no, busca accesos vivos en `org_admins` y manda **un enlace por club** (una fisio puede trabajar para dos). Consecuencia aceptada: quien sea dueña de un club Y técnica en otro recibe sólo el enlace de dueña. Todo el bloque va en try/catch para que un entorno sin la 049 aplicada no afecte al flujo de la dueña.
- **Sesión** — `signPanelSession` acepta `staffId` y lo lleva como claim. **Sólo el id**: los roles y equipos se resuelven contra la BD en cada request, nunca desde el token, para que revocar a alguien surta efecto al instante en vez de esperar 7 días a que caduque su JWT.
- **Autorización** (`org-panel.js`, antes de despachar) — se comprueba que la fila existe, no está revocada **y pertenece a la org del token** (sin esto, un `staffId` ajeno colado en un JWT válido daría acceso cruzado entre clubes); después, **lista blanca** de acciones. Fase 1 es sólo lectura: `get_org`, `get_roster`, `get_club_stats`, `teams_list`. Lista blanca y no negra a propósito — una acción nueva del panel no la hereda el cuerpo técnico por accidente.
- **Alcance** — `get_roster` se recorta a sus equipos con `filterRosterForScope` (se filtra la RESPUESTA, no la query, para no tocar `getRoster`, que es el camino que ya usa la dueña), recalculando totales y sin exponer el listado del resto de técnicos. `get_org` devuelve `members: []` y añade `staff_session` con nombre, roles y alcance. Sin equipos asignados el alcance es vacío: entra pero no ve jugadoras — más seguro que enseñar de más, y el panel lo dice explícitamente.
- **Gestión (founder)** — acciones `staff_list` / `staff_invite` / `staff_revoke` en `admin-orgs` (auth password + TOTP, auditadas en `admin_audit_log`, gateadas por `isCanteraActive()`). `staff_invite` valida todos los roles antes de insertar nada y comprueba que los equipos son DE ESE club. **No manda email**: la persona pide su enlace en `/panel.html` con su email, así el acceso sólo funciona si controla el buzón. `staff_revoke` nunca borra la fila, marca `revoked_at` — el rastro de quién tuvo acceso y hasta cuándo es justo lo que hay que poder demostrar.
- **Frontend** — `panel.html` oculta al cuerpo técnico las pestañas que le darían 403 (Inscripciones, Carnets, Cobros, Branding) y pinta un aviso con su alcance. Es cosmético: quien manda es la lista blanca del servidor.
- **Alta autoservicio por el club** (que el club declare su estructura y active módulos) es la fase siguiente; hoy los accesos los da el founder.

**Expediente y alta autoservicio del club (migración 050)**:

Fase 2 de la fusión CATORZE → CANTERA. La 049 dio acceso al cuerpo técnico; ésta le da al club la capacidad de declarar **su** estructura y activar los módulos que use, sin pasar por el founder. Es lo que decide si el club nº 2 se monta solo o requiere una llamada.

**Qué es un módulo** (importa, porque no es obvio): NO es contenido. Es un **compromiso de registro periódico con un rol responsable y un ritmo que depende de la categoría**. El motor lee (módulo × categoría) → periodicidad → y produce los hitos fechados de la temporada. Los 10 módulos no tienen campos ni formulario: eso llega con la capa de contenido.

**Reparto de propiedad** (decisión del cliente, 20/08):
- `expediente_modulos` → **global, sin `organization_id`**. Es producto: si cada club inventa módulos se pierde la comparabilidad, y en cuanto un módulo tenga contenido, definirlo será construir y no configurar.
- `expediente_matriz` → **por club**. Es metodología: «Aula 14 no aplica a amateur» no es un ajuste técnico, es cómo trabaja ese club.

**Tablas (050)**:
- `org_roles` — los roles que el club declara: `role_code` del catálogo cerrado de `lib/club-staff.js` + `label` libre («Mister físico»). Estructura comparable por dentro, lenguaje del club por fuera — mismo patrón que `club_teams` (competición federativa + `label`). Soft-delete con índice único parcial sobre los vivos.
- `expediente_modulos` — catálogo global, `id` slug estable (no uuid: se referencia desde código y hace legibles las queries de soporte). Sembrado con los 10. `default_role_code` es sólo la sugerencia del alta; el rol real lo fija la matriz, porque no todos los clubes tienen los ocho roles cubiertos.
- `expediente_matriz` — una fila por (club, módulo, categoría) con `aplica`, `periodicidad`, `role_code`, `variante_notas` y `activated_at`. Se guarda la fila **también con `aplica=false`** para conservar la decisión y la periodicidad por si el club reactiva el módulo.

**`lib/expediente.js`** (puro, sin BD) — port del dominio de CATORZE: `PERIODICIDADES` (alta · inicial-final · trimestral · mensual · por-evento · continua), `hitosDe` (etiquetas y fechas límite por periodicidad), `proyectarObligaciones`, `buildMatrizRow`, `seasonRange` (cutoff julio, coherente con `lib/sports-categories`). Márgenes a la vista porque son la clase de número que un club real querrá discutir: alta +14 días, inicial +30, final −14, ámbar 14. `por-evento` y `continua` no generan hitos programados.

**Regla «activar genera hacia delante»** — `hitosDe` acepta un suelo `desde`, y `activated_at` lo materializa. Si el club enciende un módulo en marzo, los hitos ya vencidos de esa temporada **no se inventan**: activar a mitad de curso pintaría de golpe una obligación vencida por jugadora, que es la forma más rápida de que un club deje de mirar el tablero. `activated_at` se sella la primera vez que el módulo pasa a activo y **no se vuelve a tocar** — moverlo cada vez que el club edita una nota borraría el histórico de lo ya exigido.

**`lib/club-structure.js`** — la lógica de las acciones, fuera de `org-panel.js` (que ya pasa de 1.800 líneas) y **compartida con `admin-orgs.js`**: `staff_list`/`staff_invite`/`staff_revoke` tienen una sola implementación para el club (self-serve) y el founder (soporte, auditado en `admin_audit_log`). Cada función devuelve `{status, body}` en plano y el llamador formatea.

**Acciones de `org-panel`** (todas de la DUEÑA; ninguna está en la lista blanca del cuerpo técnico, así que un técnico las recibe con 403): `structure_get`, `role_upsert`, `role_delete`, `staff_list`, `staff_invite`, `staff_revoke`, `expediente_get`, `expediente_preview`, `expediente_save`.

- **Los módulos se asignan a ROLES, no a personas.** Una persona puede tener varios roles (al arrancar, la coordinadora es también nutricionista) y un rol puede tener distinta persona según el equipo (la entrenadora de benjamín no es la de juvenil). Fundirlos perdería el reparto por equipo. El caso «todos los módulos a la misma responsable» sigue cubierto: se declara un rol, se le asigna a ella y se le cuelgan los diez.
- **`expediente_preview` enseña el precio antes de confirmar** — cuántas obligaciones genera la configuración y a quién le caen, con nombre y apellido en vez de código de rol. En los datos de prueba de CATORZE, 62 jugadoras con 7 módulos daban 960 obligaciones; si esas 960 apuntan a una persona, su panel es un muro rojo que no informa de nada. No se prohíbe: se avisa. Lo que no tiene responsable se cuenta aparte (`sin_responsable`) para que el hueco se vea.
- **`role_delete` es soft-delete y no toca nada más** — quitar un rol no borra en cascada quién lo tenía ni los módulos que dependían de él; la respuesta devuelve `modulos_sin_responsable` para que el front lo diga en el momento.
- **`expediente_save` exige equipos antes** (409): el expediente se configura por categoría y las categorías del club salen de sus `club_teams`. No tiene sentido pedirle que configure Prebenjamín si no tiene prebenjamines.

**Frontend** — pestaña **⚙ Estructura** del Studio (`panel.html`), con los tres pasos: (1) roles declarados + personas con acceso, (2) matriz módulo×categoría con periodicidad y responsable por celda, (3) proyección + guardar. Carga perezosa al abrir la pestaña. Oculta al cuerpo técnico (`STAFF_HIDDEN_TABS`).

**Pendiente de esta fase** (no implementado, decidido a conciencia): la **generación y persistencia** de las obligaciones (`expediente_obligaciones`) y el tablero de seguimiento. Hoy la matriz se configura y se proyecta; materializar las filas es el paso siguiente. También quedan abiertas dos reglas: qué pasa al **desactivar** un módulo con registros ya hechos, y al **reasignar** un rol a mitad de temporada.

**Env vars Cantera** (todas opcionales — el carril se apaga limpio borrándolas):

```
CANTERA_VERTICAL_ACTIVE          # "1" enciende. Sin ella, endpoints devuelven 410 Gone.
CANTERA_PII_KEY                  # AES key (32 bytes hex, `openssl rand -hex 32`) para AES-256-GCM app-side sobre birth_date_encrypted (lib/pii-crypto.js). NO rotar con datos cifrados sin re-cifrar.
STRIPE_CONNECT_CLIENT_ID         # OAuth client ID Standard accounts.
STRIPE_CONNECT_WEBHOOK_SECRET    # Webhook secret separado para eventos Connect.
STRIPE_PLATFORM_FEE_BPS          # bps comisión platform sobre cuota padre. Default 0.
CANTERA_CARNET_FEE_CENTS         # Carnet embebido: importe (céntimos) que PerfilaPro skimea del primer pago del plan vía application_fee. Default 0 (off → carnet por fallback al club). Ej. 1200 = 12€.
STRIPE_PRICE_PLAYER_SETUP_FEE    # 12€ carnet setup.
STRIPE_PRICE_PLAYER_RENEWAL      # 6€ renovación anual.
STRIPE_PRICE_PARENT_PREMIUM      # 4-6€/mes premium padre (opcional Sprint 2).
STRIPE_PRICE_CARD_MAINTENANCE    # 1€/mes mantenimiento entre clubes (opcional Sprint 2).
PRINT_PROVIDER                   # 'manual' (founder exporta CSV) | 'helloprint' | 'tarjetasdpvc'.
PRINT_PROVIDER_API_KEY           # sólo si PRINT_PROVIDER != 'manual'.
PARENT_PANEL_JWT_SECRET          # fallback a ORG_PANEL_JWT_SECRET si no está.
```

**Reversibilidad**:

- Apagado runtime: borrar `CANTERA_VERTICAL_ACTIVE`. Las orgs `kind='sports_club'` siguen existiendo pero ningún endpoint del carril responde.
- Apagado quirúrgico (pieza a pieza): borrar la env var del precio Stripe correspondiente o de la pieza concreta. Por ejemplo `PRINT_PROVIDER` vacío → carnet físico off.
- Apagado total: contramigración SQL al final de `033_cantera_v1.sql` (DROP en orden inverso). Cero efecto sobre autónomos y B2B genérico — `card_kind` default `'autonomo'` y `organizations.kind` nullable preservan el comportamiento legacy.

**Fuera de scope MVP** (deuda consciente):

- W3C Verifiable Credentials firmadas — el `card_consents.evidence_jsonb` es preparación; firma + DID llega en fase 2.
- ~~`org_admins` con permisos diferenciados dentro del club~~ → **entregado** (migración 049, ver «Cuerpo técnico del club»). Fase 1 es sólo lectura acotada por equipos; la escritura (registro de obligaciones) llega con la capa de expediente.
- Integración federativa autonómica — fase 2 cuando haya primera federación firmada.
- Sincronización con Verifactu/Quipu del cobro padre→club — la factura SEPA al padre la emite el club fuera de PerfilaPro hasta Sprint 3.
- App nativa móvil — todo email + web al menos 12 meses.
- Marketplace de ojeadores, vídeo highlights, multi-idioma fuera es/ca — explícitamente post-MVP.

### Environment variables required

```
STRIPE_SECRET_KEY
STRIPE_WEBHOOK_SECRET
STRIPE_PRICE_BASE
STRIPE_PRICE_PRO
STRIPE_PRICE_RENOVACION  # renew-checkout.js — renovación self-service, 5€/12 meses (plan 'renovacion')
STRIPE_PRICE_MONTHLY  # Legacy dormido (sprint 3 antiguo) — no usado por carril B2B
STRIPE_PRICE_ANNUAL   # Legacy dormido (sprint 3 antiguo) — no usado por carril B2B
STRIPE_PRICE_TEAM_MONTHLY  # Bloque A B2B — €/profesional/mes, tier Team
STRIPE_PRICE_TEAM_ANNUAL   # Bloque A B2B — €/profesional/año, tier Team
STRIPE_PRICE_ORG_MONTHLY   # Bloque A B2B — €/profesional/mes, tier Organización
STRIPE_PRICE_ORG_ANNUAL    # Bloque A B2B — €/profesional/año, tier Organización
SUPABASE_URL
SUPABASE_SERVICE_KEY
ADMIN_PASSWORD
ADMIN_TOTP_SECRET     # optional — enables TOTP 2FA for admin panel
ADMIN_JWT_SECRET      # signs admin session JWT (fallback: AGENT_JWT_SECRET)
ADMIN_SESSION_TTL_MINUTES # optional — admin session TTL, default 60, min 5
RESEND_API_KEY
GEMINI_API_KEY        # Google AI Studio — used by lab-gemini + seed regeneration. Empty disables those tools.
SITE_URL              # e.g. https://perfilapro.es
AGENT_JWT_SECRET      # signs agent JWT tokens
ORG_PANEL_JWT_SECRET  # signs B2B client panel JWT (fallback: AGENT_JWT_SECRET)
POSTHOG_API_KEY       # PostHog project key — empty disables analytics
POSTHOG_HOST          # default https://eu.i.posthog.com
B2B_LEAD_INBOX        # email que recibe los leads del form /es/empresas y /ca/empresas
LAUNCH_PROMO_ACTIVE   # "1" activa la promo de lanzamiento 100% bonificada
CARRILES_ANTIGUOS     # "1" enciende lo apagado (ver «Qué está encendido»). Vacío en producción
QUOTE_REQUESTS_ACTIVE # "1" activa «Pedir presupuesto con fotos» en /c/:slug (Kit · Fase 1) y los presupuestos (Fase 2a)
ANTHROPIC_API_KEY     # Kit · Fase 2a · borrador de presupuesto con IA. Vacío = presupuestos a mano.
BACKUP_PASSPHRASE     # frase de la copia diaria (20 caracteres o más). Sin ella no hay copia; si se pierde, no se abren
QUOTE_AI_MODEL        # opcional, por defecto claude-haiku-5-5
KIT_PAGO_ONLINE       # "1" enciende el pago online del Kit en producción (exige además clave sk_live_/rk_live_)
STRIPE_PRICE_KIT_MONTHLY   # Kit del Autónomo · 8 €/mes IVA incl. (Price recurrente)
STRIPE_PRICE_KIT_QUARTERLY # Kit del Autónomo · 20 €/3 meses IVA incl.
STRIPE_PRICE_KIT_ANNUAL    # Kit del Autónomo · 60 €/año IVA incl.
FOUNDER_REPORT_EMAIL  # informe mensual de las tarjetas de prueba del founder (founder-cards-report)
DEMO_FUNNEL_FREE_ACTIVE # "1" activa Pro gratis para usuarios que entran a /alta vía ?via=demo-*
WEB_FUNNEL_FREE_ACTIVE # "1" activa Pro gratis para TODA alta orgánica (wedge B2C → B2B)
QUIPU_CLIENT_ID       # Sprint 3 — Verifactu/AEAT invoice provider
QUIPU_CLIENT_SECRET   # Sprint 3
QUIPU_API_BASE        # Sprint 3 — default https://getquipu.com/api/v2
QUIPU_ENV             # Sprint 3 — sandbox | production
```

### URL routing (netlify.toml)

| Public path | Netlify Function |
|---|---|
| `/c/:slug` | `card` |
| `/e/:slug` | `org` |
| `/api/create-checkout` | `create-checkout` |
| `/api/create-org-checkout` | `create-org-checkout` |
| `/api/renew-checkout` | `renew-checkout` |
| `/api/kit-checkout` | `kit-checkout` (Kit · suscripción Stripe) |
| `/api/kit-portal` | `kit-portal` (Kit · portal de Stripe) |
| `/api/stripe-webhook` | `stripe-webhook` |
| `/api/admin-data` | `admin-data` |
| `/api/admin-actions` | `admin-actions` |
| `/api/admin-invoices` | `admin-invoices` |
| `/api/admin-agents` | `admin-agents` |
| `/api/admin-orgs` | `admin-orgs` |
| `/e/:slug/stats` | `org-stats-page` |
| `/api/org-stats` | `org-stats` |
| `/api/upload-org-logo` | `upload-org-logo` |
| `/api/upload-org-logo-panel` | `upload-org-logo-panel` |
| `/panel` (→ `/panel.html`) | (static) |
| `/api/panel-auth` | `panel-auth` |
| `/api/org-panel` | `org-panel` |
| `/api/lead-b2b` | `lead-b2b` |
| `/api/legal-settings` | `legal-settings` |
| `/api/card-status` | `card-status` |
| `/api/edit-card` | `edit-card` |
| `/api/send-edit-link` | `send-edit-link` |
| `/api/upload-avatar` | `upload-avatar` |
| `/api/quote-request` | `quote-request` (Kit · Fase 1, público) |
| `/api/quote-requests` | `quote-requests` (Kit · Fase 1, autónomo) |
| `/{es,ca}/presupuesto` | (static) formulario «Pedir presupuesto con fotos» |
| `/api/acceso` | `acceso` (entrar con código y sesión del aparato) |
| `/{es,ca}/entrar` | (static) entrar con código |
| `/api/quotes` | `quotes` (Kit · Fase 2a, autónomo) |
| `/api/quote-pdf` | `quote-pdf` (Kit · Fase 2a; `doc=factura` → factura proforma, Fase 2b) |
| `/api/quote-registry` | `quote-registry` (Kit · registro de trabajos en Excel) |
| `/api/ai-control` | `ai-control` (founder, gasto e interruptor de la IA) |
| `/api/backup-download` | `backup-download` (founder, contraseña + TOTP) |
| `/api/quote-respond` | `quote-respond` (Kit · Fase 2a, cliente) |
| `/q/:token` | `quote-page` (Kit · Fase 2a, cliente) |
| `/{es,ca}/presupuestos` | (static) editor de presupuestos del autónomo |
| `/api/agent-auth` | `agent-auth` |
| `/api/agent-data` | `agent-data` |
| `/api/resend-invoice` | `resend-invoice` |
| `/api/export-data` | `export-data` |
| `/api/delete-account` | `delete-account` |
| `/api/analytics-config` | `analytics-config` |
| `/api/download-card` | `download-card` |
| `/api/download-qr` | `download-qr` |
| `/api/resend-kit` | `resend-kit` |
| `/api/claim-launch-promo` | `claim-launch-promo` |
| `/api/activate-demo` | `activate-demo` |
| `/api/register-free` | `register-free` |
| `/api/register-b2b` | `register-b2b` |
| `/api/ocupaciones-search` | `ocupaciones-search` |
| `/api/cp-lookup` | `cp-lookup` |
| `/api/parent-auth` | `parent-auth` (CANTERA) |
| `/api/upload-player-photo` | `upload-player-photo` (CANTERA) |
| `/api/register-player` | `register-player` (CANTERA) |
| `/api/request-transfer` | `request-transfer` (CANTERA) |
| `/api/accept-transfer` | `accept-transfer` (CANTERA) |
| `/api/cancel-membership` | `cancel-membership` (CANTERA) |
| `/api/parent-consent` | `parent-consent` (CANTERA) |
| `/api/stripe-connect-onboard` | `stripe-connect-onboard` (CANTERA) |
| `/api/create-parent-checkout` | `create-parent-checkout` (CANTERA) |
| `/api/create-setup-fee-checkout` | `create-setup-fee-checkout` (CANTERA) |
| `/api/record-external-payment` | `record-external-payment` (CANTERA) |
| `/api/print-order-export` | `print-order-export` (CANTERA) |
| `/api/nfc-register` | `nfc-register` (CANTERA) |
| `/api/create-enrollment-checkout` | `create-enrollment-checkout` (CANTERA · inscripción) |
| `/api/enrollment-submit` | `enrollment-submit` (CANTERA · inscripción) |
| `/{es,ca}/inscripcion/:token` | `enrollment-page` (CANTERA · inscripción) |

### Internacionalización (es / ca)

PerfilaPro sirve dos idiomas: español (default) y catalán. Estructura:

- **Archivos**: las páginas client-facing viven bajo `public/es/*.html` y `public/ca/*.html` (mismos nombres de archivo). Las URLs son `/es/alta`, `/ca/alta`, etc. (Netlify pretty URLs sin `.html`).
- **Detección de idioma en `/`**: edge function `netlify/edge-functions/lang-detect.js` intercepta la raíz, lee cookie `pp_lang` o `Accept-Language` (catalán solo si es la primera preferencia del navegador) y redirige 302 a `/es/` o `/ca/`.
- **Legacy redirects**: 14 reglas 301 en `netlify.toml` mapean `/alta`, `/alta.html`, `/editar`, `/editar.html`, etc. a su equivalente bajo `/es/` para preservar links externos antiguos y emails enviados antes de la migración. URLs con query string (ej. `/editar?slug=&token=`) las preserva Netlify automáticamente.
- **SEO multilingüe**: cada HTML lleva `<link rel="alternate" hreflang="es|ca|x-default" href="...">` + `<link rel="canonical" href="...">` apuntando a la versión absoluta en `https://perfilapro.es/{lang}/{page}`.

**Cards.idioma** (migración 017) — cada autónomo tiene un idioma persistente:
- `idioma text NOT NULL DEFAULT 'es' CHECK (idioma IN ('es','ca'))`
- Lo elige el front (alta.html `/es/` o `/ca/` envía `idioma` en el JSON del POST a `/api/register-free` o `/api/create-checkout`).
- `create-checkout` lo añade a `session.metadata.idioma` y ajusta `success_url`/`cancel_url` a `${siteUrl}/${idioma}/success`.
- `stripe-webhook` lo lee de la metadata y lo upserta en `cards`.
- `card.js` lee `data.idioma` para renderizar la tarjeta pública (`/c/:slug`) en el idioma del autónomo — independientemente del idioma del visitante. Usa el dict `CARD_T = { es:{...}, ca:{...} }` para todas las strings (HTML + JS embebido + WhatsApp pre-fill + og:locale).
- Migración añade el campo con default `'es'`, así que perfiles pre-017 conservan el comportamiento actual.

**Emails transaccionales** (todos respetan `cards.idioma`):
- `lib/email-layout.js` acepta `opts.idioma` y traduce header tagline + footer + enlaces legales (`/${lang}/terminos`, etc.).
- Cada función tiene su propio dict de strings (`*_STRINGS = { es: {...}, ca: {...} }`) y recibe `idioma` desde el handler:
  - `stripe-webhook.buildEmail()` — `POST_PAY_EMAIL_STRINGS`, post-pago con kit + factura.
  - `register-free.buildWelcomeEmail()` — `WELCOME_EMAIL_STRINGS`, alta gratuita.
  - `remind-expiry.buildReminderEmail()` — `REMINDER_STRINGS`, urgencias 30/15/7 días + locale para `toLocaleDateString`.
  - `weekly-stats.buildStatsEmail()` — `STATS_STRINGS`, lunes Pro con visitas semana+mes.
  - `send-edit-link.buildEditLinkEmail()` — `EDIT_LINK_STRINGS`, enlace de edición (CTA → `/${lang}/editar`).
  - `resend-invoice` y `resend-kit` reusan `buildEmail()` / `sendConfirmationEmail()` y propagan `idioma`. El prefix admin se localiza también: `[Reenvío]` (es) / `[Reenviament]` (ca).

**Banner de privacidad** (`public/js/privacy-banner.js`): consciente del idioma — lee `document.documentElement.lang` y elige strings + link a privacidad en es o ca.

**Páginas legales**: las versiones `/ca/terminos`, `/ca/privacidad`, `/ca/legal` traducen el copy pero los datos del titular (nombre, NIF, dirección, email) se siguen cargando dinámicamente vía `/api/legal-settings` (no se traducen, son nombres propios).

**Fuera de scope inicial**: `directorio/` y los slugs SEO de directorio + `/p/:slug` (perfil-publico SEO) siguen monolingües en español. Admin (`admin.html`) y portal de agentes (`agente-login.html`, `agente.html`) tampoco se traducen — son back-office interno.

### Catálogo SEPE/SISPE de ocupaciones

**`ocupaciones` table** (migración 014) — catálogo oficial de ocupaciones del SEPE (CNO-SISPE 2011, 2.221 entradas de 8 dígitos en lenguaje natural). Mapeadas a sectores PerfilaPro vía mapping subgrupo→sector embebed en el procesamiento. Alimenta el autocomplete del picker `No me veo` en `alta.html`:

- `code` text PK (8 dígitos)
- `name` text
- `name_normalized` text (lowercase + sin acentos, indexado con GIN trigram para ILIKE rápido)
- `sector_slug` text (CHECK contra los 20 sectores internos)

`cards.ocupacion_code` (text, nullable) preserva el código si el alta usó el catálogo. El nombre canónico SEPE se persiste en `cards.specialty_custom` para que la tarjeta y la página pública muestren el oficio real (ej. "Mecánicos de Motor de Aviación").

`/api/ocupaciones-search?q=fonta&limit=10` (función `ocupaciones-search.js`) hace ILIKE doble pase (starts-with + contains) y devuelve top N. Cache CDN 5 min, rate limit 60 req / 10 min por IP.

### Copias y entorno de pruebas

- **Copia**: `backup-db` pide `backup_export()` (migración 060: estructura y filas en una sola lectura), comprueba los recuentos, cifra (`lib/backup.js`, AES-256-GCM) y relee lo guardado. Se descarga en `admin.html` y se convierte en SQL con `scripts/restaurar-copia.js`, para una base Supabase vacía. No incluye fotos ni variables de Netlify. Las copias nunca van a GitHub.
- **Base de pruebas**: proyecto de Supabase aparte. `supabase/schema.sql` es la estructura hasta la 058; encima van las migraciones 059 en adelante.
- **Seguros** (`lib/entorno.js`): los deploys de prueba ejecutan `scripts/comprobar-entorno.js`, que los para si `SUPABASE_URL` o su clave son las de producción o si Stripe es live. En ese caso se publica solo una página con el motivo, sin funciones. `tests/setup.js` corta cualquier llamada a la base real.
- **Publicar**: `ci.yml` lleva a la rama `produccion` cada commit de `main` que pasa las pruebas. Bloquea desde que Netlify tenga `produccion` como rama de producción.

### Testing conventions

- All tests live in `tests/` and use Vitest.
- `tests/setup.js` sets mock env vars so modules that initialise clients at import time don't throw.
- Tests use the `makeHandler(deps)` pattern — never call the real `handler` export in unit tests.
- Mock the `db` object as `{ from: () => ({ select, upsert, update, eq, single, ... }) }` chain.
- Mock `emailClient` as `{ emails: { send: vi.fn() } }`.
- Mock `stripe` with only the methods each test needs.
- Use `vi.setSystemTime()` when testing time-sensitive logic (TOTP windows, token expiry, scheduled reminders).

### Security features

- **TOTP 2FA** — RFC 6238 (HMAC-SHA1, 30s window, ±1 step). Implemented in `admin-auth.js` without external libraries; base32 decoded inline.
- **IP rate limiting** — in-memory map; 10 auth failures per 15 min triggers 429.
- **Edit token TTL** — 32-byte hex (crypto.randomBytes), 7-day expiry stored in `cards`.
- **Email enumeration prevention** — `send-edit-link` always returns 200.
- **Field allowlisting** — `legal-settings` and `edit-card` ignore unknown fields; `edit-card` additionally strips HTML tags and validates phone/email format.
- **Avatar URL whitelist** — `edit-card` only accepts `foto_url` values that start with the configured Supabase storage URL.
- **XSS prevention** — `card.js` escapes all user content via `esc()` before rendering HTML; `stripTags()` sanitises inputs on write.
