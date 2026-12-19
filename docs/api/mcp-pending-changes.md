# Propuestas MCP y aprobación humana

La [opción Authentik](mcp-authentik.md) conserva este flujo y valida el vínculo,
los scopes y la caducidad de la conexión al recibir peticiones del agente.

Las escrituras del MCP de Relay son **propuestas pendientes**. No se ejecuta el
dominio, no se modifica el registro de idempotencia de ejecución y no se lanzan
jobs financieros o externos hasta que la persona aprueba desde **Ajustes →
Cambios pendientes**. No existe una opción de entorno para omitir esta aprobación.
Las lecturas siguen consultando los datos canónicos. La subida de bytes al canal
MCP es staging: no adjunta ni importa esos archivos antes de aprobar la operación.

## Uso desde el asistente

El catálogo conserva los nombres de las operaciones de dominio; las escrituras
anuncian un resultado de propuesta en lugar de un resultado de ejecución. Se añade
la consulta `get_pending_changes`, que muestra estados, recuentos y fallos propios,
sin exponer argumentos o resultados financieros almacenados de otras operaciones.
Además del dominio, se ofrecen el lote `propose_changes` y esta consulta; una clave
read solo recibe herramientas de lectura. El asistente no puede aprobar o rechazar.

Cada usuario y conexión tiene una propuesta abierta. Las nuevas operaciones se
añaden en orden hasta 100 operaciones y 2 MiB por propuesta. Cada llamada conserva
su `idempotency_key`: repetirla devuelve la misma propuesta, incluso si ya se
aplicó o descartó; cambiar argumentos o credencial con la misma clave se rechaza.
Una propuesta ya aprobada no admite añadidos: las llamadas nuevas abren otra.
Los límites de las operaciones de dominio siguen vigentes al ejecutarlas.

```json
{
  "status": "pending_approval",
  "change_set_id": "uuid-de-la-propuesta",
  "change_id": "uuid-de-la-operacion",
  "approval_path": "/settings/pending_changes/uuid-de-la-propuesta",
  "result_reference": "pending:uuid-de-la-operacion:id"
}
```

Para crear y después editar un movimiento en la misma propuesta, usar como
`transaction_id` el valor `pending:<change_id-de-la-creacion>:transaction_id`.
La referencia se resuelve después de ejecutar aquella operación aprobada.
Admite campos anidados e índices, por ejemplo `pending:<change_id>:children.0.id`.
Solo se permiten referencias a operaciones anteriores de la misma propuesta;
no se interpretan expresiones, métodos ni referencias a propuestas ajenas.
Los esquemas MCP anuncian estas referencias. Los esquemas REST no cambian.

Una lectura que usa una referencia pendiente también se añade como paso de la
propuesta, con scope read_write obligatorio; así puede consultar o previsualizar
un registro que se creará al aprobar. Las herramientas `preview_*` admiten
`defer_until_approval: true` e `idempotency_key` para preparar su resultado solo
al aplicar. Por ejemplo, encolar `preview_bulk_delete_transactions` con esa opción
y pasar `pending:<change_id-de-la-preview>:preview_token` al borrado posterior.
Esto evita preparar hoy un token que habría caducado antes de la revisión.
Las lecturas diferidas no cambian datos financieros por sí mismas, pero cuentan
como pasos y pueden detener una propuesta si su validación falla.

Las propuestas validan estructura, límites, scope de escritura y referencias.
La validación completa de dominio y permisos se hace al aplicar: proponer no
garantiza que el estado actual permita ejecutar la operación. No es una simulación
de una base de datos privada ni permite leer registros todavía no aprobados.

## Revisión y aplicación

La web muestra el origen, fecha, estado y un resumen agrupado por tipo y acción:
gastos, ingresos, transferencias, categorías, etiquetas y otras áreas. Distingue
las cuentas y el origen/destino de una transferencia, y muestra nombres de los
elementos de organización propuestos. Los nombres de cuentas y movimientos
existentes se consultan con los permisos actuales del usuario; una cuenta sin
acceso aparece como no disponible. El listado también resume los tipos de cambio.

Los importes explícitos de nuevas operaciones se suman por tipo, cuenta y moneda,
sin netear gastos e ingresos ni sumar los dos extremos de una transferencia.
No incluyen comisiones ni representan una variación neta de saldo; las ediciones,
borrados o referencias pendientes no se presentan como importes conocidos.
Cada grupo distingue las operaciones aplicadas, fallidas, descartadas o sin aplicar.
El progreso y el total de la propuesta cuentan operaciones. En los grupos de
revisión, una edición o eliminación masiva de transacciones cuenta y desglosa
los movimientos afectados; las demás operaciones cuentan como un elemento.
Una transferencia sigue siendo un elemento aunque afecte a dos cuentas.

Los cambios de agenda (series de pagos programados y sus ocurrencias) se agrupan
como «agenda». La revisión identifica la serie por su título y cuenta, muestra sus
valores actuales frente a los propuestos (importe, frecuencia, fechas, tipo,
estado…), la fecha programada afectada y una etiqueta legible de la operación.
Retraer una confirmación o purgar una ocurrencia pendiente se presentan como
eliminaciones. Una serie cuyas cuentas ya no son accesibles no revela sus datos.

Solo el usuario propietario, con su familia actual y una sesión web autenticada,
puede aprobar o descartar. Los formularios conservan CSRF. El token de revisión
firma el contenido exacto y caduca en una hora: si el asistente añade operaciones
mientras se revisa, hay que recargar antes de aprobar. Una API key o token MCP
no autentica la aprobación web. La decisión no está expuesta en MCP ni REST.

Si la conexión original ha caducado o se ha revocado, la revisión muestra un
aviso. El propietario puede aprobar o descartar desde Relay sin reconectar.
La aprobación pone en cola un job persistente. Para cada operación y sus jobs
derivados se comprueba la aprobación registrada, la actividad del usuario, su
familia, la configuración MCP y los permisos y validaciones nativas.
Cada operación y su estado de finalización se guardan juntos; los reintentos
reanudan sin duplicar cambios. Las ejecuciones aprobadas tienen un namespace
de idempotencia propio, separado de las llamadas REST anteriores.

Un deadlock de PostgreSQL revierte la operación en curso y permite hasta cinco
intentos del job, separados por la espera de Active Job. Cada intento continúa
desde la primera operación pendiente y vuelve a comprobar la autoridad; no
repite las operaciones completadas. Si se agotan los intentos, la propuesta
se marca como fallida con el resto sin aplicar.

**La propuesta no es una transacción global.** Se aplica en orden; ante un fallo,
se detiene. Las operaciones ya completadas quedan canónicas y se muestra cuántas
se aplicaron, el fallo y las restantes. Un job de importación/sync aprobado puede
seguir ejecutándose tras completar su operación de lanzamiento: consultar su estado
nativo. No hay rollback de llamadas remotas ni de trabajos ya comprometidos.
Descartar una propuesta fallida solo descarta lo que no se completó.

Las previsualizaciones inmediatas firmadas y subidas conservan su caducidad nativa. Si
caducan mientras se espera aprobación, la operación falla cerrada; hay que preparar
una nueva propuesta con referencias vigentes. No se regeneran aprobaciones ni
previsualizaciones destructivas automáticamente. Una edición posterior del usuario
puede invalidar una operación o ser sustituida por una edición explícitamente
aprobada; no se añade versionado de registros en esta entrega.

## Verificación y estado de partida

`verify_proposal` (con `open_proposal: true` o `change_set_id`) ensaya la
propuesta con las reglas nativas dentro de una transacción revertida y guarda el
resultado en la propuesta: saldos antes y después por cuenta, objetivos,
diferencias y el token de estado financiero de cada cuenta medida. La revisión
web lo muestra en «Verificación de saldos». Antes de aplicar la primera
operación aprobada se comparan esos tokens: si cambió algún movimiento que
afecta al saldo de una cuenta verificada, la propuesta falla sin aplicar nada.
Añadir operaciones después marca la verificación como desactualizada. Ver
[curación supervisada](curation.md).

## Alcance y despliegue

La API REST y la interfaz web conservan sus escrituras nativas inmediatas. La
bandeja protege las herramientas MCP, no transforma una API key reutilizable en
una credencial restringida exclusivamente a propuestas para otros transportes.

La migración `20261021160000` añade la tabla de propuestas. Se prepara y valida
en el entorno aislado; no se ejecuta contra la instalación del usuario. Desplegar
web y worker juntos. No se incluye papelera, versiones ni deshacer; los exports
y backups siguen siendo la recuperación externa. Los datos pendientes no se
mezclan con los informes ni con las exportaciones financieras canónicas.

## Revisión conjunta y renovación de conexión

`propose_changes` recibe `operations: [{ name, arguments }]` (1–100 escrituras).
Cada operación conserva su propia `idempotency_key`. La preparación del lote es
transaccional: si alguna operación es inválida, no se añade ninguna. No cambia
la aplicación posterior, que sigue siendo ordenada y puede fallar parcialmente.
Los lotes dependientes se añaden a la misma propuesta utilizando referencias
`pending` devueltas al preparar sus creadores. No se admiten lecturas en el lote;
las previsualizaciones diferidas siguen usando sus herramientas individuales.

La conexión mantiene una propuesta abierta. La renovación de un token Authentik
con la misma identidad, recurso y scopes, o de OAuth local con el mismo cliente,
usuario, recurso y scopes, conserva esa agrupación. `get_pending_changes` con una
credencial vigente actualiza la autoridad de las propuestas pendientes de esa
conexión. No se sustituyen API keys diferentes ni se renuevan propuestas aprobadas.
Actualizar los datos de la conexión invalida formularios de revisión anteriores:
hay que recargar. La renovación sirve para seguir trabajando desde el agente.

La revisión incluye tablas por grupo con valores actuales y propuestos de campos
financieros y de organización admitidos. Las referencias muestran etiquetas de
los registros propuestos y las etiquetas actuales se resuelven bajo los permisos
del revisor. No se muestran claves, tokens ni argumentos administrativos secretos.
Los valores actuales se leen al revisar: no son instantáneas históricas. Las
operaciones sin comparativa disponible se indican explícitamente.
