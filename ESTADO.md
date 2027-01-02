# Estado de la revisión previa al lanzamiento

Última actualización: 1 de enero de 2027, límites de IA publicados; apagado de lo que no es presupuestos, publicado.

> Se actualiza y se sube al cerrar cada punto. Lo que bloquea va arriba. Este repositorio es público: aquí no van claves, datos personales ni detalles de fallos de seguridad sin corregir.

## Copia diaria: la primera no se da por buena. Arreglo en la rama, sin publicar

Hace falta Rafa para:

1. **Dar el visto bueno a publicar el arreglo**, aparte de «Entrar» y el icono.
2. Con una copia ya comprobada, descargarla desde el panel y probar a restaurarla.

Qué pasó el 2 de enero a las 02:20 UTC: la base entregó los datos bien, pero la tarea se repitió tres veces en seis segundos, como cuando falla. La causa encaja y está reproducida: se pedía a Netlify un tipo de lectura que no admite en estas funciones, así que fallaba la comprobación después de guardar. Puede que el archivo esté guardado, pero no está comprobado. Es probable que también fallen la lista y la descarga del panel, porque leen igual. No se ha podido ver el registro de Netlify.

El arreglo quita esa lectura y reintenta si el archivo tarda en aparecer. Hay una prueba nueva con la biblioteca real de Netlify: falla con el código publicado y pasa con el arreglo.

## «Entrar» y el icono en el móvil: en la rama, sin publicar

Hace falta, por este orden:

1. Rafa: probarlo en el enlace de prueba de la PR #212, con su correo y su móvil (iPhone y, si puede, Android).
2. Revisión de Claude: toca la entrada a las cuentas.
3. Aplicar la 062 en la base real **antes** de publicar.

Hecho, en español y catalán:

- **«Entrar» en la portada**: email, código de 6 cifras y dentro. El código vale 10 minutos, una sola vez y con 5 intentos.
- **El aparato se queda conectado** hasta 180 días desde la última vez que se usa. Móvil y ordenador a la vez. «Cerrar en los demás aparatos» echa a los otros y anula los enlaces de correos anteriores.
- **Icono**: «Ponlo en tu móvil», con los pasos de iPhone y de Android. Abre en presupuestos, a pantalla completa.
- Saludo con el nombre, y su foto o inicial, encima de los botones. Quien se da de alta queda conectado sin hacer nada.
- Los enlaces de los correos siguen funcionando como antes.

Comprobado: 2.206 pruebas en verde (13 nuevas) y el recorrido entero en un navegador con tamaño de iPhone y de Android, con datos inventados. En la base de pruebas: a los 5 fallos el código muere, solo vale una vez, caduca y nadie de fuera lee las tablas. En el enlace de prueba, contra esa base: dos aparatos conectados, «cerrar en los demás» echa al otro y anula el enlace anterior, y salir cierra la sesión. Sin probar: que llegue el correo con el código y un móvil de verdad.

Dudas para Claude:

- Un enlace de correo vigente permite dejar un aparato conectado 180 días. ¿Basta con «Cerrar en los demás aparatos»?
- Topes: 8 códigos al día por email y 60 correos en total. Otra persona podría gastar los 8 de un autónomo; le quedaría el enlace de siempre al correo.

## Portada y lo que recibe quien contrata: publicado el 2 de enero (PR #211)

Hace falta Rafa para:

1. **Decidir los términos (apartado 6).** Dicen que se paga con tarjeta, que se renueva solo, que llega factura con cada cobro y que se cancela desde «Gestionar mi suscripción». Nada de eso funciona con el pago online apagado. No se han tocado.
2. **Aclarar con la gestoría la factura de los Kits cobrados a mano.** La portada ya no promete factura, pero quien pague la puede pedir.

Hecho, en español y catalán:

- Al activar el Kit por meses desde el panel, el autónomo recibe un correo con la fecha de fin y lo que incluye. El panel dice si el correo ha salido. No se manda en las tarjetas de prueba, en los ejemplos ni al quitarlo.
- La portada explica cómo se contrata hoy (por correo y a mano), separa lo gratis de lo que da el Kit, dice el tope de la IA y cuenta «Ajustar el precio», la tarjeta y el QR.
- El correo de alta dice dónde están la tarjeta y el QR. En el editor, «Tu kit completo» pasa a «Para darte a conocer».

Cuando se encienda el pago online hay que volver a cambiar la portada (pie de precios y las preguntas de contratar y cancelar).

Comprobado: 2.177 pruebas en verde y las pantallas y correos en un navegador, con datos inventados. El correo nuevo no se ha enviado de verdad.

## «Pedir presupuesto con fotos» en los ejemplos: publicado el 1 de enero (PR #210)

Hace falta Rafa para:

1. **Probarlo en un móvil de verdad**, si no lo ha hecho ya.

El fallo estaba solo en los perfiles de ejemplo, en español y catalán. Los reales ya abrían el formulario de cliente, y es el que se reutiliza.

| Cambio | Dónde |
|---|---|
| El botón abre el formulario de cliente. Avisa de que es un ejemplo, no envía ni guarda nada, y al final enseña cómo llegaría la petición y el botón al alta | Ejemplos |
| El botón de WhatsApp también llevaba al alta: ahora muestra un aviso | Ejemplos |
| Franja: «¿Eres profesional? Haz tu primer presupuesto →», ahora más fina y con los colores de la web, y etiqueta «Perfil de ejemplo» bajo el oficio | Ejemplos |
| Primero se elige el servicio (los suyos u «Otra cosa»), y se pide la población, obligatoria, en vez de dirección o zona | Todos |
| La franja del presupuesto de ejemplo lleva los mismos colores | Ejemplos |
| El servicio elegido llega al principio del texto de la petición | Todos |

Comprobado: 2.191 pruebas en verde en GitHub, 16 de ellas nuevas. En el enlace de prueba de la PR #210, con tamaño de iPhone: los ejemplos en es y ca no envían nada, y cuatro peticiones a dos perfiles de prueba (es y ca, con y sin foto) se guardan en el profesional correcto. Sin migración. Falta un móvil de verdad y ver llegar un correo: los perfiles de prueba usan direcciones ficticias.

## Ajustar el precio y límite: publicado el 1 de enero (PR #209)

Publicado por orden de Rafa, sin probarlo antes en un enlace de prueba ni revisión de Claude.

Rafa lo ha probado en la web real el 1 de enero y dice que funciona perfectamente. No queda nada suyo pendiente en este punto.

Debajo del total hay un botón «Ajustar el precio». Se escribe la cifra que ofrece el cliente, con IVA o sin él, y el presupuesto se ajusta con una línea «Descuento acordado» que se puede quitar. Si se ponen los costes y lo mínimo que se quiere ganar, calcula el límite y avisa cuando la oferta queda por debajo. Es una cuenta, no usa la IA. Los costes y el límite no salen en nada de lo que ve el cliente.

También cambia: un presupuesto al que el cliente dijo «ahora no» vuelve a quedar pendiente cuando se reenvía.

Comprobado: 2.175 pruebas en verde, el editor en un navegador en español y catalán, y los dos PDF. Sin migración. En la web real, el editor es el del repositorio y los ejemplos abren. La prueba en la web real la ha hecho Rafa; no consta si llegó a enviarlo y aceptarlo como cliente.

Dudas para Claude:

- Al 10 % de IVA, el material se mide contra la base ya rebajada (lo más prudente). ¿Conviene repartir el descuento entre material y mano de obra?

Después, si Rafa quiere: que la IA proponga cómo acercar posturas.

## Apagar lo que no es presupuestos: publicado el 1 de enero (PR #208)

Publicado con el visto bueno de Rafa. No queda nada suyo pendiente en este punto. En la web real, 14 direcciones apagadas responden apagadas y 15 vivas abren.

Rafa confirmó el 1 de enero que ningún club cuenta con entrar.

Apagado: clubes, equipos y su panel, agentes, directorio, planes de tarjeta con sus correos semanales y de renovación, subastas y pruebas internas. Son 47 funciones y 14 páginas. No se borra código ni datos.

Sigue igual: presupuestos, proformas, registro, Kit, mini web, alta, panel del founder, avisos de Stripe, derechos sobre los datos, copias y purgas.

| Comprobación | Resultado |
|---|---|
| Uso real (solo recuentos) | Ninguna suscripción de empresa; la única cuota de un padre, cancelada. Ninguna visita a fichas de clubes o equipos en 90 días. Último acceso a un panel: 9 de septiembre |
| Las 47 funciones, llamadas una a una | Todas responden apagadas |
| Páginas vivas | Ninguna enlaza a lo apagado |
| Perfiles de autónomos | Siguen abriendo aunque caduquen; no dependen del aviso de renovación |

Comprobado en el enlace de prueba de la PR #208: 39 direcciones apagadas llevan a la portada o responden «no disponible», 21 vivas abren, y un presupuesto se crea, se guarda, sale en PDF y se borra.

## Límites de IA y dictado: publicados el 1 de enero (PR #207)

Límites de IA, dictado, petición pública y anulados. Publicados por orden de Rafa, sin que conste en la PR la revisión de Claude. Si Claude encuentra algo, se corrige en otra PR. La migración 061 se aplicó antes en la base real.

Hace falta Rafa para:

1. **Probar un dictado en la web real** con su cuenta y ver el gasto en el panel, en «Ayuda con IA».
2. **Probar fotos de albaranes reales.**

Comprobado tras publicar, sin escribir datos: portada, editor, panel, perfil, presupuesto y PDF de ejemplo abren bien, y el editor publicado es idéntico al del repositorio.

Coste medido con la IA real el 1 de enero, con albaranes inventados: 7 llamadas, 0,0091 $ en total.

| Uso | Coste | Tiempo |
|---|---|---|
| Dictado sin fotos | 0,0003 $ | 5 a 7 s |
| Albarán de 6 líneas | 0,0007 a 0,0009 $ | 4 a 6 s |
| Albarán de 40 líneas | 0,0025 a 0,0027 $ | 16 s (se corta a los 25) |
| Dictado con 4 fotos | 0,0017 $ | 6 s |

Los 4 albaranes se leyeron con todas sus líneas y la suma cuadraba. Son imágenes limpias: falta probar fotos reales. Los 100 usos al mes de una cuenta de pago costarían como mucho unos 0,27 $ con estos albaranes.

| Cambio | Comprobación |
|---|---|
| Con Kit, 15 usos al día y 100 al mes; gratis, 15 en total. Dictados y fotos en la misma cuenta | Postgres local: 40 llamadas a la vez, pasan 15 |
| Topes de 1 €/día, 20 €/mes y 5 €/mes para las gratis | Postgres local: con tope de 1 €, 30 llamadas a la vez de 0,10 € gastan 1,00 €. Si se acaban los 5 €, las de pago siguen |
| El coste de cada llamada queda guardado. Antes de llamar se reserva el máximo posible | Pruebas automáticas y 7 llamadas con la IA real en el enlace de prueba |
| Aviso a Rafa al 70 % y al cortar, una vez por periodo | Pruebas automáticas; correo real, sin enviar |
| Interruptor y gasto en el panel de administración | Navegador, con respuestas simuladas |
| «plaza Nueva, 60 euros»: 60 sale como dicho. «Cambiar tres enchufes»: 3 no | Las dos añadidas como pruebas, con 12 variantes, y probadas con la IA real. Las 30 frases, sin repetir |
| 20 peticiones al día por profesional y 50 correos al día en total | Postgres local: 60 a la vez, entran 20. Sin correo, la petición se guarda y se ve en el editor |
| El anulado muestra su importe tachado y no suma, en pantalla y en Excel | Navegador en español y catalán; el Excel, con pruebas automáticas |
| Anular no devuelve el gratis | Prueba automática |

Suite completa en la rama: 2.156 pruebas en verde.

La migración 061 está aplicada en la base de pruebas: de 17 usos gratis pasan 15, y la clave pública no tiene acceso. En la real también está aplicada desde el 1 de enero.

Cómo se cuenta:

- Un uso es una llamada a la IA: un dictado con sus fotos, o cada foto de un albarán. Si la IA rechaza la llamada, no gasta uso; si se corta a medias, sí.
- 1 $ se cuenta como 1 €, sin IVA. Las tarjetas de prueba de Rafa cuentan como de pago.
- El tope de 50 correos lo he elegido yo: deja libre la mitad de los 100 diarios que da el plan gratuito de Resend, si es el que hay.

## Publicado el 1 de enero de 2027. Hace falta Rafa para:

1. **Netlify:** cambiar la rama de producción de `main` a `produccion`. Hasta entonces, las pruebas en rojo no frenan la publicación.
2. **Probar la IA en la web real** con un dictado: aún no se ha usado allí. Si no responde, el presupuesto se hace a mano.
3. **Copia diaria:** ver arriba.
4. **Repositorio en privado** en GitHub.
5. **Cobros, más adelante.** El pago online del Kit está apagado hasta poner `KIT_PAGO_ONLINE=1` en «Production», y exige la clave real. Antes: decidir el titular de la cuenta de Stripe, activarla, crear los tres precios y el webhook, y resolver las facturas con la gestoría. Mientras, el Kit se pide por email.

## Fases

| Fase | Contenido | Estado |
|---|---|---|
| Previa | Permisos de la base de datos, foto de perfil e importes | Publicada (PR #205) |
| 1 | Presupuestos: caducidad, anulación, altas a la vez y PDF | Publicada (PR #206), probada antes por Rafa en su iPad |
| 2 | Enlaces de edición, copia diaria y entorno de pruebas | Publicada (PR #206). La copia necesita un arreglo, ver arriba |
| 3 | Dictado, límite de IA y publicación solo con pruebas en verde | Publicada (PR #206). 30 frases superadas con la IA real: 117 borradores por 0,04 $, la mitad en menos de 1,6 s y el más lento en 8,2 s |

## Qué se ha hecho y cómo se ha comprobado

### Previa (publicada)

| Cambio | Comprobación |
|---|---|
| La clave pública de la base de datos ya no tiene permisos (migración 057) | Acceso denegado con la clave pública; páginas principales correctas en producción |
| Límite de 2 MB y de tipos de imagen en `Avatars` y `fotos` (migración 058) | Configuración leída en producción después de aplicarla |
| La foto de perfil exige el enlace de edición y se comprueba que sea una imagen | Pruebas automáticas; en producción se rechaza sin enlace o con uno falso |
| Importes redondeados por línea, con el mismo cálculo en editor y servidor | 15 casos y 10.000 presupuestos al azar; ningún documento guardado cambió de importe |
| No se envía si el guardado falla, y el cliente no acepta una versión que no ha visto | Móvil simulado, en español y catalán |

### Fase 1 (publicada)

| Cambio | Comprobación |
|---|---|
| Un presupuesto caducado no se acepta; al reenviarlo, la validez cuenta de nuevo | Pruebas automáticas (con hora de España y cambio de hora) y móvil simulado |
| Lo enviado no se borra: se anula y conserva su número. Solo se borran los borradores (migración 059) | Pruebas en todos los estados y móvil simulado en español y catalán: editor, página del cliente, registro y PDF |
| Una petición tiene un solo presupuesto vivo (migración 059) | Tres aperturas a la vez: un presupuesto y un solo gratis gastado. Índice probado en Postgres |
| `esNota`, `canInvoice` e `isLocked` dicen lo mismo en navegador y servidor | 144 combinaciones por idioma |
| El límite de 5 gratis aguanta varias altas a la vez | Cinco a la vez con 4 gastados: se crea uno |
| Los números no chocan | Cinco a la vez: cinco números distintos |
| Los PDF salen sin símbolos raros | Pruebas automáticas, revisión visual y prueba con el código empaquetado |

### Fases 2 y 3 (publicadas)

| Cambio | Comprobación |
|---|---|
| Enlaces de edición renovados, **ya en producción** | 25 de 25 cambiados, todos distintos. Los de tutores de Cantera no estaban afectados |
| Copia diaria cifrada en Netlify, 30 días (migración 060). Aviso por correo si falla | Restaurada en un Postgres local con la estructura real y datos inventados: 36 tablas y 4.204 filas iguales. Con la frase equivocada no se abre |
| El dictado del autónomo va aparte de lo que pide el cliente. Un precio solo sale como dicho si está en el texto | Pruebas con respuestas escritas a mano. Las 30 frases con la IA real, 30 de 30 en tres pasadas |
| Límite diario de IA por tarjeta: 20 borradores y 40 fotos, guardado en la base (en la rama se sustituye por los nuevos) | Postgres: 20 llamadas a la vez con límite 5, pasan 5 |
| Base de pruebas separada, con datos inventados y sin las tablas de clubes | Creada en Supabase |
| Un enlace de prueba no se publica si usa la base o el Stripe reales; las pruebas automáticas no pueden llamar a la base real | Pruebas automáticas |
| GitHub lleva a la rama `produccion` solo lo que pasa las pruebas | Visto en la primera publicación: `produccion` recibió el commit tras pasar las pruebas |

En el enlace de prueba, con base de datos real y datos inventados: dos aperturas a la vez de una petición dan un solo presupuesto; guardar, enviar, página del cliente, PDF y anular funcionan, y lo enviado no se puede borrar.

Suite completa: 2.119 pruebas en verde.

Después de publicar: páginas principales, presupuesto de ejemplo y su PDF abren bien; sin enlace válido no se entra; mismas tarjetas, presupuestos y facturas que antes. La función de la copia lee las 36 tablas de la base real.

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
- Las 30 frases con la IA real se lanzaban solas en cada subida a la rama: cinco veces el 1 de enero, 0,21 $. Ahora solo se lanzan a mano, unos 0,04 $ cada vez.

## Qué queda pendiente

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

1. Cambiar en Netlify la rama de producción a `produccion`. Desde ese momento, las pruebas bloquean.
2. Poner el repositorio en privado. Con el plan gratuito se puede, y el bloqueo funciona igual porque no depende del plan de GitHub.
3. Hecho: la frase de las copias está en Netlify. Si se pierde, las copias no se abren.
4. Poner un tope de gasto en Anthropic.
5. Consultar con un gestor, antes del primer cobro del Kit, qué exige Hacienda para esas facturas, y si el límite del 40 % de materiales con IVA del 10 % se mide sobre lo cobrado.

## Dudas para Claude

1. ¿Vale 50 como tope diario de correos de peticiones?
2. Cuatro fotos de albarán gastan cuatro usos; un dictado con cuatro fotos, uno. ¿Es lo que se quería?

Resueltas: el anulado enseña su importe tachado, y anular no devuelve el gratis.
