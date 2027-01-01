# Estado de la revisión previa al lanzamiento

Última actualización: 1 de enero de 2027, al cerrar la fase 1.

> Se actualiza al cerrar cada fase. Este repositorio es público: aquí no van claves, datos personales ni detalles de fallos de seguridad sin corregir.

| Fase | Contenido | Estado |
|---|---|---|
| Previa | Permisos de la base de datos, foto de perfil e importes | Publicada (PR #205) |
| 1 | Presupuestos: caducidad, borrado, altas a la vez y PDF | En la rama `claude/focused-archimedes-oytjf3`, sin publicar |
| 2 | Enlaces de edición y copias de seguridad | Sin empezar |
| 3 | Pruebas obligatorias en GitHub, precios dictados a la IA y facturas del Kit | Sin empezar |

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
| Un presupuesto aceptado no se borra | Pruebas automáticas, también si el cliente acepta a la vez, y móvil simulado |
| El límite de 5 gratis aguanta varias altas a la vez | Cinco a la vez con 4 gastados: se crea uno |
| Los números no chocan | Cinco a la vez: cinco números distintos |
| Los PDF salen sin símbolos raros | Pruebas automáticas, revisión visual y prueba con el código empaquetado |

Suite completa: 2.039 pruebas en verde. Las altas a la vez se han probado con una base de datos en memoria, no con la real.

## Qué ha fallado

- Al probar la fase previa en el móvil simulado, el aviso «No se ha enviado» quedaba fuera de la pantalla. Corregido: sale junto al botón.
- En la fase 1 fallaron cinco pruebas que ya existían. Dos usaban una base simulada que no devolvía la fila guardada y las demás, un presupuesto con fecha de noviembre, ya caducado. Se actualizaron esos datos de prueba, no lo que las pruebas exigen.
- No queda ningún fallo conocido de la fase 1 sin corregir.

## Qué queda pendiente

- Publicar la fase 1.
- Prueba de Rafa en producción con su móvil: cambiar la foto, enviar un presupuesto y aceptarlo.
- Sin probar en producción: entrar, crear y enviar un presupuesto; bajas y traspasos de Cantera.
- Renovar los enlaces de edición.
- Copias de seguridad de la base de datos.
- Hacer obligatorias las pruebas de GitHub antes de publicar.
- Que la IA respete los precios que dicta el autónomo en los presupuestos.
- Numeración de las facturas del Kit cuando coinciden dos cobros.
- Probar «Materiales con foto» con albaranes reales.

## Decisiones que necesita tomar Rafa

1. ¿Se publica la fase 1?
2. ¿Se renuevan los enlaces de edición? Los ya enviados dejarán de abrir.
3. ¿Copias de seguridad contratando un plan de Supabase o con una copia propia programada?
4. ¿Las pruebas de GitHub bloquean la publicación si fallan?
5. ¿Debe haber líneas de descuento? Hoy no se admiten importes negativos.
6. ¿Se puede borrar una factura proforma ya enviada? Hoy sí, mientras no se pase a la gestoría.
7. Consultar con un gestor, antes del primer cobro del Kit, qué exige Hacienda para esas facturas, y si el límite del 40 % de materiales con IVA del 10 % se mide sobre lo cobrado.

## Dudas para Claude

Preguntas técnicas abiertas, para la siguiente sesión o para quien revise el código:

1. Dos aperturas a la vez de la misma petición pueden crear dos presupuestos. ¿Conviene un índice único en `quotes.request_id`? Hoy no hay duplicados en producción.
2. Si se borra el último presupuesto sin aceptar, su número se reutiliza. ¿Puede confundir a un cliente que ya lo recibió?
3. El límite de llamadas por IP vive en la memoria de cada función. ¿Basta para el lanzamiento o hace falta uno compartido?
4. El editor repite en el navegador reglas del servidor. Los importes se comparan en una prueba; ¿se hace lo mismo con `esNota`, `canInvoice` e `isLocked`?
