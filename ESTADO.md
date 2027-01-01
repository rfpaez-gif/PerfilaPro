# Estado de la revisión previa al lanzamiento

Última actualización: 1 de enero de 2027, con las decisiones de Rafa aplicadas en la rama.

> Se actualiza y se sube al cerrar cada punto. Lo que bloquea va arriba. Este repositorio es público: aquí no van claves, datos personales ni detalles de fallos de seguridad sin corregir.

## Bloqueado: hace falta Rafa

1. **Visto bueno para publicar.** Rafa lo ha probado en su iPad, también con la IA, y funciona. Antes: clave de Anthropic y `BACKUP_PASSPHRASE` en «Production».
2. **Cobros.** Stripe nunca ha cobrado en real. No impide publicar: los 5 gratis funcionan y el Kit se pide por email. El pago online del Kit está apagado hasta poner `KIT_PAGO_ONLINE=1` en «Production», sea cual sea la clave de Stripe. Para cobrar: decidir el titular de la cuenta de Stripe, cuenta activada, clave real, los tres precios, el webhook y las facturas resueltas con la gestoría.
3. **Encender la IA por pasos** (decisión de Rafa). En el enlace de prueba ya está encendida y las 30 frases están superadas: 30 de 30 en las tres pasadas. Rafa la ha probado y funciona. Falta la clave propia de producción, con tope de gasto.
4. **Copia diaria.** Falta `BACKUP_PASSPHRASE` en Netlify, guardada también fuera. Empieza cuando se publique.

## Fases

| Fase | Contenido | Estado |
|---|---|---|
| Previa | Permisos de la base de datos, foto de perfil e importes | Publicada (PR #205) |
| 1 | Presupuestos: caducidad, anulación, altas a la vez y PDF | En la rama, sin publicar: falta la prueba de Rafa en el móvil |
| 2 | Enlaces de edición, copia diaria y entorno de pruebas | Enlaces renovados en producción. El resto, en la rama |
| 3 | Dictado, límite de IA y publicación solo con pruebas en verde | En la rama. 30 frases superadas con la IA real: 117 borradores por 0,04 $, la mitad en menos de 1,6 s y el más lento en 8,2 s |

## Qué se ha hecho y cómo se ha comprobado

### Previa (publicada)

| Cambio | Comprobación |
|---|---|
| La clave pública de la base de datos ya no tiene permisos (migración 057) | Acceso denegado con la clave pública; páginas principales correctas en producción |
| Límite de 2 MB y de tipos de imagen en `Avatars` y `fotos` (migración 058) | Configuración leída en producción después de aplicarla |
| La foto de perfil exige el enlace de edición y se comprueba que sea una imagen | Pruebas automáticas; en producción se rechaza sin enlace o con uno falso |
| Importes redondeados por línea, con el mismo cálculo en editor y servidor | 15 casos y 10.000 presupuestos al azar; ningún documento guardado cambió de importe |
| No se envía si el guardado falla, y el cliente no acepta una versión que no ha visto | Móvil simulado, en español y catalán |

### Fase 1 (sin publicar)

| Cambio | Comprobación |
|---|---|
| Un presupuesto caducado no se acepta; al reenviarlo, la validez cuenta de nuevo | Pruebas automáticas (con hora de España y cambio de hora) y móvil simulado |
| Lo enviado no se borra: se anula y conserva su número. Solo se borran los borradores (migración 059) | Pruebas en todos los estados y móvil simulado en español y catalán: editor, página del cliente, registro y PDF |
| Una petición tiene un solo presupuesto vivo (migración 059) | Tres aperturas a la vez: un presupuesto y un solo gratis gastado. Índice probado en Postgres |
| `esNota`, `canInvoice` e `isLocked` dicen lo mismo en navegador y servidor | 144 combinaciones por idioma |
| El límite de 5 gratis aguanta varias altas a la vez | Cinco a la vez con 4 gastados: se crea uno |
| Los números no chocan | Cinco a la vez: cinco números distintos |
| Los PDF salen sin símbolos raros | Pruebas automáticas, revisión visual y prueba con el código empaquetado |

### Fases 2 y 3 (en la rama, salvo lo indicado)

| Cambio | Comprobación |
|---|---|
| Enlaces de edición renovados, **ya en producción** | 25 de 25 cambiados, todos distintos. Los de tutores de Cantera no estaban afectados |
| Copia diaria cifrada en Netlify, 30 días (migración 060). Aviso por correo si falla | Restaurada en un Postgres local con la estructura real y datos inventados: 36 tablas y 4.204 filas iguales. Con la frase equivocada no se abre |
| El dictado del autónomo va aparte de lo que pide el cliente. Un precio solo sale como dicho si está en el texto | Pruebas con respuestas escritas a mano. Las 30 frases con la IA real, 30 de 30 en tres pasadas |
| Límite diario de IA por tarjeta: 20 borradores y 40 fotos, guardado en la base | Postgres: 20 llamadas a la vez con límite 5, pasan 5 |
| Base de pruebas separada, con datos inventados y sin las tablas de clubes | Creada en Supabase |
| Un enlace de prueba no se publica si usa la base o el Stripe reales; las pruebas automáticas no pueden llamar a la base real | Pruebas automáticas |
| GitHub lleva a la rama `produccion` solo lo que pasa las pruebas | Se verá funcionar en la primera publicación |

En el enlace de prueba, con base de datos real y datos inventados: dos aperturas a la vez de una petición dan un solo presupuesto; guardar, enviar, página del cliente, PDF y anular funcionan, y lo enviado no se puede borrar.

Suite completa: 2.118 pruebas en verde.

## Qué ha fallado

- Al probar la fase previa en el móvil simulado, el aviso «No se ha enviado» quedaba fuera de la pantalla. Corregido: sale junto al botón.
- En la fase 1 fallaron cinco pruebas que ya existían. Dos usaban una base simulada que no devolvía la fila guardada y las demás, un presupuesto con fecha de noviembre, ya caducado. Se actualizaron esos datos de prueba, no lo que las pruebas exigen.
- El primer enlace de prueba no se publicó: faltaban las variables de la base de pruebas en Netlify. Rafa las puso y el segundo intento también falló. El propio enlace explica ahora el motivo: las dos de Supabase siguen siendo las de producción.
- Rafa encontró en el enlace de prueba que, en la vista previa de un borrador, «Descargar PDF» daba error. Corregido, y la vista previa avisa ahora de que lo es y de dónde saldrá el botón «Aceptar».
- Nada decía que se puede dictar, ni Rafa lo veía. Ahora lo explica una frase bajo la casilla del trabajo, en español y catalán.
- La fecha del trabajo se salía de la caja en el iPad. Corregido; falta verlo en Safari.
- Con una clave de prueba de Stripe, la web ofrecía un pago que no admite tarjetas reales. Ahora ofrece pedir el Kit por email.
- Con una pestaña antigua abierta se podía anular un trabajo que el cliente acababa de aceptar, sin saberlo. Corregido: pide recargar.
- Seis pruebas que ya existían fallaron con los cambios. Una era un error de verdad (compatibilidad si falta la migración 056) y está corregido. Las otras cinco comprobaban reglas que han cambiado: borrar, los textos de la IA y las consultas.

## Qué queda pendiente

- Prueba de Rafa en el móvil y, después, publicar: primero las migraciones 059 y 060 y luego el código.
- Leer fotos de albaranes reales con la IA. Sus preguntas al autónomo a veces sobran («faltan datos del cliente»): afinarlas.
- A las frases del dictado que no nombraban un trabajo (7, 8, 12, 13, 15 a 18 y 26 a 28) se les añadió uno para poder probarlas.
- Primera copia real y prueba de restaurarla. La copia no incluye las fotos.
- En el iPad quedan pestañas vacías, parece que al abrir WhatsApp. Mirarlo después de publicar.
- Webhook de Stripe en modo test para el entorno de pruebas.
- Bajas y traspasos de Cantera, sin probar en producción.
- Numeración de las facturas del Kit cuando coinciden dos cobros.
- Probar «Materiales con foto» con albaranes reales.

## Decisiones que necesita tomar Rafa

Tomadas: publicar tras su prueba, enlaces renovados, copia propia, pruebas que bloquean, descuentos más adelante y anular en vez de borrar.

1. Cambiar en Netlify la rama de producción a `produccion`, después de la primera publicación. Desde ese momento, las pruebas bloquean.
2. Poner el repositorio en privado. Con el plan gratuito se puede, y el bloqueo funciona igual porque no depende del plan de GitHub.
3. Crear la frase de las copias y guardarla fuera de Netlify. Si se pierde, las copias no se abren.
4. Poner un tope de gasto en Anthropic.
5. Consultar con un gestor, antes del primer cobro del Kit, qué exige Hacienda para esas facturas, y si el límite del 40 % de materiales con IVA del 10 % se mide sobre lo cobrado.

## Dudas para Claude

1. Un presupuesto anulado sale en el registro con total 0. ¿Es mejor enseñar el importe original tachado?
2. Anular no devuelve el presupuesto gratis. ¿Debe devolverlo si el cliente no llegó a abrirlo?
