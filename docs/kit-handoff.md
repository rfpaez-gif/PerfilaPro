# Traspaso · PerfilaPro · Kit del Autónomo (inicio el 1/12/2026)

Toda la documentación técnica está en `CLAUDE.md`. Este documento recoge el estado del producto y la siguiente tarea.

## Qué es el producto ahora
**«Te piden → respondes con precio → cobras.»** Es un kit para autónomos de **oficios** (reformas, fontanería, electricidad…) y de **servicios** (peluquería, estética, limpieza, cuidados…).
- **Mini web (gratis):** es el mostrador por donde entran las peticiones, con enlace propio, QR y WhatsApp.
- **Peticiones de presupuesto con fotos:** gratis y sin límite.
- **Presupuestos:** 5 gratis; con IA, PDF y aceptación del cliente con un toque.
- **Propuesta de factura en un clic** desde un presupuesto aceptado. No es una factura.
- **Kit del Autónomo (de pago):** 8 € al mes, 20 € al trimestre o 60 € al año, **IVA incluido**, sin permanencia.

## Ya en producción (main)
| PR | Qué |
|---|---|
| #195–#198 | Peticiones con fotos, alta exprés en la portada, presupuestos con IA y Kit con 5 presupuestos gratis. Migraciones 051–053. |
| #199 | Propuesta de factura (migración 054), suscripción del Kit con Stripe (migración 055: checkout, portal, webhook y factura FAC por cobro), sección de precios en la portada, apartado 6 de los términos e informe mensual al founder. |
| #200 | Portada nueva: selector **Oficios / Servicios** (`?modo=servicios`), «Tu mini web es tu mostrador», ejemplos depurados y precios después del valor. |

Las migraciones **051 a 055 están aplicadas** en Supabase. Hay 1948 tests en verde.

## Decisión cerrada (29/11)
- **Un solo producto de pago: el Kit.** La mini web es gratis y completa para todos.
- **Se eliminan los planes de tarjeta** de 9 €, 19 € y la renovación de 5 €.
- **Todo lo anterior eran pruebas:** no hay clientes ni pagos que conservar.

## Primera tarea: alinear todo el recorrido con esa decisión
1. **Alta (`/alta`):** quitar «Activar todo (9€)» y el aviso de borrador; la mini web se publica completa.
2. **Email de bienvenida** (`register-free`): quitar «activa tu plan por 9€» y poner «comparte tu mini web para recibir tu primera petición».
3. **Editor:** el bloque «Activa tu plan» (furgoneta, Trimestral 9 € / Anual 19 €) pasa a ser **«Consigue tu primera petición»**: furgoneta, descarga del QR y del PDF, compartir en WhatsApp, y debajo un aviso discreto del Kit. Quitar también el aviso de renovación y la promo de lanzamiento.
4. **Tarjeta pública, estadísticas y directorio:** para todos, sin requisito de plan Pro (`profile-stats.js` y `card.js`).
5. **Términos (es/ca):** dejar solo «mini web gratis + Kit». Quitar los planes y la marca de agua.
6. **Limpieza:** retirar del recorrido `create-checkout` (tarjeta), `renew-checkout` y `claim-launch-promo`, para que nadie pueda llegar a pagar 9 €.

## Después
- **Modo servicio en el producto:** «Mis precios» (tarifa por servicio en la mini web), formulario «Pedir servicio» con día preferido y respuesta «Confirmar con precio». Cuando esté, el botón de la portada en modo Servicios pasa a «Pedir servicio».
- **«Consigue tu primera petición»** como empuje tras el alta. Es la métrica que manda: peticiones → presupuestos → aceptados.
- **Comisión de los agentes** sobre el Kit (por decidir).
- **Versión para equipos pequeños** (2–10 personas), cuando el Kit sea multiusuario.

## Para poder vender (tareas del founder, antes de enero)
1. **Stripe en modo real:** crear 3 precios recurrentes **con el IVA incluido** (8 € mensual, 20 € cada 3 meses, 60 € anual) y poner sus ids en Netlify: `STRIPE_PRICE_KIT_MONTHLY`, `STRIPE_PRICE_KIT_QUARTERLY` y `STRIPE_PRICE_KIT_ANNUAL`.
2. **Stripe:** activar el portal de clientes (cancelar y cambiar entre los 3 precios).
3. **Webhook:** comprobar que recibe `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted` e `invoice.paid`.
4. **Compra de prueba** en modo test.
5. **Netlify:** añadir `FOUNDER_REPORT_EMAIL` y `ANTHROPIC_API_KEY` si aún no está.
6. **Revisar los términos** (apartado 6, suscripción), el founder o su asesor.
7. **Fiscal:** las facturas FAC que emite PerfilaPro **no se envían a la AEAT**. Para vender en real, consultar con la gestoría cómo afecta Verifactu y qué proveedor usar (Quipu u otro).

## Sin probar todavía en real
- La IA con una clave de verdad.
- El recorrido completo: petición → presupuesto → WhatsApp → aceptación → propuesta de factura.
- El cobro del Kit con Stripe.
