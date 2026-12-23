# Curación supervisada: conocimiento, revisión, consolidación y verificación

Entregado el 19 de diciembre de 2026. Permite que los agentes aprendan de las
auditorías y correcciones del usuario, acumulen conocimiento persistente y
sincronicen las cuentas con más autonomía, sin perder el control humano.

**Principio rector:** Relay es la fuente de verdad financiera. Nada de esta capa
depende de Enable Banking, de una conexión bancaria activa ni de la evidencia
bancaria: el conocimiento es texto autónomo y los saldos objetivo pueden venir
de una API, un extracto, una captura o el propio usuario.

## Piezas

| Pieza | Modelo | Qué es | Qué no es |
| --- | --- | --- | --- |
| Conocimiento semántico | `KnowledgeEntry` (`knowledge_entries`) | Entradas de texto de un usuario que explican cómo interpretar, nombrar, clasificar y agrupar sus movimientos | Instrucciones de operación, reglas automáticas, un motor de reglas o conocimiento compartido de la instalación |
| Punto de revisión | `Account::ReviewPoint` (`account_review_points`) | Foto de la curación de una cuenta tras una sincronización o auditoría, para ver después qué corrigió el usuario | Un registro de decisiones, ni una declaración de que la cuenta está bien |
| Consolidación | `Account::Consolidation` (`account_consolidations`) | Certificación del usuario de que saldo y curación de todo el histórico son correctos hasta una fecha, con su saldo verificado | Un bloqueo de edición, ni un tramo de una cadena |
| Verificación de propuestas | `ProposalVerification` (PORO) | Ensayo determinista de operaciones con las reglas nativas, que se revierte siempre | Una simulación aproximada del modelo de IA ni un generador de ajustes |

`Account::CurationSnapshot` es el componente común: guarda en JSON los campos
curados de los movimientos de una ventana de fechas (fecha, importe, moneda,
nombre, notas, exclusión, categoría, comercio, etiquetas, tipo, transferencia y
división) y los compara con el libro vivo. Las consolidaciones lo amplían con
`Account::CertifiedSnapshot`. `Account::LedgerState` resume en un
token el estado que afecta a los saldos (existencia, fechas, importes, monedas y
estructura de división); los cambios de nombre o categoría no lo alteran.
`Account::BalanceProbe` mide el saldo de fin de día con `Account::Recalculator`
dentro de un savepoint que se revierte.

## Conocimiento semántico

Separado de las [instrucciones MCP](../../config/mcp/instructions.md), que son
genéricas, comunes a todos los usuarios y explican cómo operar. El conocimiento
es **personal**: cada entrada pertenece a un usuario (`user_id`, obligatorio) y
solo ese usuario, o un agente que actúa en su nombre, la lee o la cambia. Cada
entrada tiene título, explicación, ejemplos
opcionales, hasta 20 conceptos reconocibles (textos del concepto bancario, el
comercio o la contraparte), un tema (`identification`, `classification`,
`grouping`, `refunds`, `transfers`, `balances`, `other`) y un ámbito: global
(todas las cuentas de su propietario, nunca de otros usuarios) o una cuenta.

- **Validada / hipótesis.** Una validada es una convención confirmada por el
  usuario y prevalece sobre los criterios conservadores por defecto de las
  instrucciones (nunca sobre las garantías de operación). Una hipótesis es una
  pista que no se aplica como regla. Lo que escribe una persona en Relay nace
  validado; lo que propone un agente nace como hipótesis salvo que indique otra
  cosa con la confirmación del usuario. `validated_at` registra la validación.
- **Búsqueda sin vectores.** `search_knowledge` filtra por texto libre
  (`query`), por cuenta (incluye las globales), estado y tema. `recognize`
  recibe textos como conceptos bancarios y devuelve las entradas cuyos
  conceptos aparecen dentro de ellos, sin distinguir mayúsculas.
- **Duplicidades y contradicciones.** Al crear, consultar o modificar se
  devuelven las entradas del mismo usuario que comparten algún concepto, en
  cualquier ámbito.
  No se bloquea: el agente debe mejorar la existente o preguntar. La versión
  optimista (`expected_version`, `lock_version`) impide sobrescribir una edición
  posterior del usuario.
- **Permisos.** Solo las entradas propias. Las de una cuenta exigen además
  poder leerla (y anotarla para crear o modificar); si se pierde el acceso a la
  cuenta, sus entradas dejan de verse. Ser administrador no da acceso al
  conocimiento de otros miembros. Borrar el usuario borra su conocimiento.
- **Sin siembra en código.** Ninguna migración ni archivo del repositorio
  contiene convenciones personales: cada usuario (o su agente, por MCP con
  aprobación) puebla su propio conocimiento. Una instalación nueva y cada
  usuario nuevo empiezan con el conocimiento vacío.

## Ciclo de aprendizaje supervisado

1. El usuario pide sincronizar una cuenta.
2. El agente lee el conocimiento (`search_knowledge`), la última consolidación y
   si quedan correcciones sin analizar (`get_context` → `curation`,
   `get_curation_changes` → `pending_review`).
3. Prepara una propuesta que cuadra matemáticamente, aunque algunos movimientos
   queden pendientes de verificación semántica, y la verifica con
   `verify_proposal`.
4. El usuario aprueba. Al terminar de aplicarse la propuesta, Relay crea un
   punto de revisión (canal `system`) en cada cuenta cuya curación cambió; el
   agente no tiene que recordarlo. Después el usuario audita en Relay.
5. A petición del usuario, el agente lee `get_curation_changes` (antes/después de
   cada campo, eliminados y añadidos desde el punto abierto, más los puntos
   anteriores con correcciones pendientes).
6. Extrae convenciones generalizables y propone entradas o mejoras de
   conocimiento, cerrando con `create_review_point` y
   `corrections_reviewed: true`.
7. Los agentes futuros parten de ese conocimiento.

Una corrección puntual no se convierte automáticamente en regla: el agente
propone, explica y pregunta; la entrada se aplica solo cuando está validada.

El punto de revisión cubre por defecto desde el día siguiente a la última
consolidación o los últimos 90 días (lo más reciente), hasta hoy; admite
`start_date` y como máximo dos años. Los movimientos creados después del punto
aparecen como añadidos. Las etiquetas son personales: solo se comparan y se
muestran las del usuario que consulta.

### Correcciones pendientes de analizar

Cada cuenta tiene como mucho un punto **abierto** (`corrections_status: open`),
que se compara con el libro vivo. Al crear uno nuevo, el abierto queda
**sustituido** y conserva sus correcciones tal como estaban
(`corrections_snapshot`), de modo que ninguna sincronización posterior las
mezcla ni las borra:

- Sin correcciones, pasa directamente a `reviewed`.
- Con correcciones, queda `pending_review` hasta que un agente que las haya
  analizado cree un punto con `corrections_reviewed: true`.
- Al aplicar una propuesta, Relay guarda antes de la primera operación el estado
  de curación de las cuentas (`mcp_change_sets.curation_baseline`): las
  correcciones se congelan tal como estaban antes de la propuesta y los cambios
  de la propia propuesta nunca se toman por correcciones del usuario. Un
  `create_review_point` incluido en la propuesta usa la misma referencia.
- Si la propuesta falla a mitad, también se crean los puntos de las cuentas que
  alcanzó a cambiar, por el mismo motivo.

`get_context` resume por cuenta los puntos `pending_review`;
`get_curation_changes` los lista en `pending_review` y cada uno se lee con su
`review_point_id`.

## Consolidaciones

> Una consolidación certifica el estado íntegro del histórico hasta una fecha en
> el instante de su creación. Solo los cambios relevantes posteriores a esa
> certificación pueden invalidarla.

- **Límite temporal inequívoco.** `as_of` es inclusivo: entran todos los
  movimientos con fecha igual o anterior, sea cual sea su estado bancario y
  hubiera o no consolidaciones previas. Los movimientos que Relay registra para
  retenciones pendientes forman parte del saldo disponible, que es el que se
  declara. Cuando la retención se contabiliza se actualiza el mismo movimiento,
  sin duplicarlo.
- **Solo si cuadra.** Relay recalcula su saldo nativo de ese día y rechaza la
  consolidación si no coincide al céntimo con el declarado. Se registra el
  origen del saldo (`manual`, `statement`, `bank_api`, `screenshot`,
  `bank_evidence`, `other`) y notas.
- **Independientes.** La última declarada es la **referencia** de la cuenta y
  la única que se compara con el libro vivo. No hereda nada de las anteriores,
  que quedan como histórico de auditoría con su foto original. No hace falta
  borrar ninguna para volver a tener la cuenta consolidada. Mientras la
  referencia siga vigente se rechaza declarar otra con fecha anterior, que ya
  está cubierta; si está afectada, sí se puede.
- **Sin bloqueo.** Los movimientos consolidados se pueden editar.
  `verify_proposal` avisa cuando una propuesta toca movimientos consolidados, y
  la API de movimientos expone `consolidated_through` para que Relay web avise
  al editar uno.

### Estados

| `status` | Significado |
| --- | --- |
| `current` (vigente) | Referencia sin cambios relevantes en su período desde que se declaró |
| `affected` (afectada) | Referencia con cambios relevantes; `changes` los detalla |
| `superseded` (sustituida) | Declarada antes que la referencia; no se vuelve a evaluar (`changes: null`) |
| `partial` (parcial) | Referencia del modelo anterior que solo cubre su propio período (ver compatibilidad) |

`list_consolidations` las devuelve de la más reciente a la más antigua por
momento de declaración: la primera es la referencia. `consolidated_through` es
su fecha solo si está vigente y `latest_status` su estado. Al borrar la
referencia, la anterior vuelve a serlo y se compara de nuevo con el libro.

### Qué afecta a una consolidación

`Account::CertifiedSnapshot` guarda la foto y decide qué es relevante:

- **Sí:** altas y bajas dentro del período (o mover un movimiento dentro o fuera
  de él); fecha, importe, moneda, nombre, exclusión, categoría, comercio,
  etiquetas, tipo, transferencia y división; gasto compartido, reparto, ajuste y
  aportaciones del hogar; comportamiento en previsiones; actividad de inversión,
  cantidad, precio y valor de una operación; y las notas del usuario.
- **No:** referencias bancarias, evidencia bancaria, estado de contabilización de
  una retención, identificadores y metadatos del proveedor, protecciones, y el
  nombre que Relay genera para las valoraciones.

**Notas y referencias bancarias.** Ambas conviven en `notes`.
`Entry::BankReferenceNotes` reconoce como referencia una línea completa con el
formato que siguen los agentes (`Alias · DD/MM/AAAA · Concepto · Importe con
signo y moneda`, con `· Ref. <id>` opcional) o solo `Ref. <id>`, y la aparta al
comparar. Cualquier otro texto se considera del usuario: ante la duda la
consolidación queda afectada, nunca al revés. No se modifica ninguna nota. Los
puntos de revisión siguen comparando la nota completa.

### Cuadrada no es consolidada

El saldo se informa aparte del estado: `balance` (certificado),
`current_balance` (el de Relay en esa fecha), `balance_difference` y `balanced`.
Una diferencia de saldo sin cambios en el período no marca la consolidación como
afectada, porque nada de lo certificado ha cambiado; pero se avisa. Ocurre
mientras la cuenta recalcula (`recalculating`), en cuentas con historial inverso
(saldo anclado a hoy: un movimiento posterior desplaza los saldos anteriores) o
por precios y tipos de cambio. Una cuenta también puede cuadrar (`verify_proposal`
con `targets`) sin estar consolidada.

### Compatibilidad con las consolidaciones del modelo anterior

Hasta el 23 de diciembre de 2026 cada consolidación guardaba solo la foto de su
ventana (desde la anterior) y `affected_by_earlier` encadenaba los estados: una
consolidación nueva no podía certificar los períodos anteriores, así que
heredaba sus cambios aunque el usuario los hubiera revisado.

No hay migración de datos: el esquema es el mismo y ninguna fila se reescribe.
Al leerlas,

- las que tienen `window_start` son `coverage: partial`: como referencia
  aparecen como `partial` y no consolidan la cuenta; hay que declarar una nueva;
- las que no lo tienen ya contenían la foto de todo el historial y siguen siendo
  completas. Solo se compara lo que registraron (sin reparto ni previsiones, y
  las notas hasta 500 caracteres).

La API deja de devolver `intact`, `affected_by_earlier`, `affected_by` y
`last_intact_as_of`.

### Coste

Cada consolidación guarda la foto completa: con 5.000 movimientos, unos 0,6 MB
en la base de datos (4 MB de JSON en una copia de seguridad), unos 2 s al
declararla y 1,5 s al consultarla (medido en el entorno de pruebas). Las
sustituidas no se cargan ni se comparan. No se guardan diferencias entre fotos
porque volverían a depender unas de otras.

## Verificación matemática de propuestas

`verify_proposal` ensaya operaciones con el mismo adaptador compartido
(`Api::DailyOperations`), los permisos y validaciones del actor y las reglas
nativas, dentro de una transacción que siempre se revierte. Cada operación
tiene su savepoint: la primera que falla detiene el ensayo como detendría una
propuesta aprobada. Después recalcula con `Account::Recalculator` las cuentas
cuyo estado cambió y las de los objetivos.

- **Entrada.** La propuesta MCP abierta de la conexión (`open_proposal: true`) o
  una concreta (`change_set_id`), más `operations` adicionales `{ name,
  arguments }` que pueden referenciarla con `pending:<change_id>:<campo>`, y
  `targets` `{ account_id, balance, date }` (saldo disponible; fecha de hoy por
  defecto). Sin operaciones, solo comprueba si las cuentas cuadran.
- **Salida por cuenta.** Saldo inicial y final al cierre de la fecha, impacto
  neto, objetivo, diferencia exacta y si cuadra; estrategia (`forward` o
  `reverse`, con nota: en historial inverso el saldo actual está anclado y los
  movimientos desplazan los saldos anteriores). Aritmética `BigDecimal` en
  Ruby y decimales como cadenas. Nunca se proponen ajustes.
- **Alcance.** Transacciones, transferencias entre cuentas (con comisiones),
  borrados, ediciones, divisiones, agrupaciones, fusiones de duplicados,
  devoluciones, organización y agenda. No se ensayan las operaciones con efectos
  fuera de la base de datos (sincronizaciones, importaciones, archivos, banco,
  Drive, credenciales): aparecen como `not_simulable` y el ensayo no es
  completo. Las operaciones de conocimiento, revisión y consolidación se
  marcan `skipped` porque no afectan al libro.
- **Sin efectos.** Ni movimientos, ni saldos, ni registros de idempotencia, ni
  syncs; los jobs de la aplicación se encolan tras el commit
  (`ApplicationJob.enqueue_after_transaction_commit`) y la reversión los
  descarta. Requiere scope de escritura porque ejecuta la lógica de escritura.
- **Estado de partida.** Verificar una propuesta abierta guarda en
  `mcp_change_sets.verification` el informe, el resumen de sus operaciones y el
  token de estado de cada cuenta medida. Antes de aplicar la primera operación,
  la aprobación compara esos tokens: si los movimientos de alguna cuenta
  cambiaron (altas, bajas, fechas o importes), la propuesta falla sin aplicar
  nada y pide una nueva verificación. Si se añaden operaciones después, la
  verificación queda marcada como desactualizada. La revisión de Cambios
  pendientes muestra la tabla de saldos, los avisos y si sigue vigente.

## Relay web

- **Conocimiento** (`/knowledge`, en la barra lateral): listado con filtros
  por texto, estado, tema y ámbito; alta, edición, validación y borrado; aviso
  de entradas que comparten conceptos.
- **Cuenta → Consolidación y revisión** (menú de la cuenta, y la marca bajo el
  saldo): consolidación de referencia con su fecha, saldo certificado, saldo de
  Relay, diferencia y cambios relevantes; alta con el saldo verificado y su
  origen; consolidaciones anteriores en un desplegable; y puntos de revisión con las correcciones
  posteriores (pendientes de analizar o ya analizadas).
- **Editor de movimientos**: aviso no bloqueante cuando el movimiento pertenece
  a un período consolidado.
- **Ajustes → Cambios pendientes**: tarjeta «Verificación de saldos».
- **Ajustes → MCP** enlaza a Conocimiento y deja las instrucciones
  personalizadas para la forma de operar.

## Herramientas

| Herramienta | Tipo | Permiso |
| --- | --- | --- |
| `search_knowledge`, `get_knowledge_entry` | Lectura | Lectura |
| `create_knowledge_entry`, `update_knowledge_entry`, `delete_knowledge_entry` | Escritura | Solo el propietario; anotación de la cuenta si es específica |
| `create_review_point` | Escritura | Anotación |
| `list_review_points`, `get_curation_changes` | Lectura | Lectura de la cuenta |
| `list_consolidations` | Lectura | Lectura de la cuenta |
| `create_consolidation`, `delete_consolidation` | Escritura | Escritura (owner/full_control) |
| `verify_proposal` | Lectura (ensayo) | Scope de escritura; cada operación vuelve a comprobar sus permisos |

Por MCP, las escrituras son propuestas que el usuario aprueba en Relay, como
el resto del catálogo. `verify_proposal` se ejecuta al momento (no se difiere
aunque contenga referencias `pending:`).

## Decisiones de arquitectura

- **Fotos en lugar de historial de cambios.** Relay no tenía versionado de
  movimientos (solo `locked_attributes` con fechas, sin valores anteriores). Una
  foto JSON por punto de revisión o consolidación da antes/después, eliminados y
  añadidos sin instrumentar cada escritura ni guardar decisiones individuales.
  Las claves `*_id` se remapean en las copias completas.
- **Ensayo real revertido en lugar de cálculo paralelo.** Reproducir las reglas
  contables (anclas, conciliaciones, historial inverso, comisiones, divisiones,
  intereses de préstamos) fuera del motor sería frágil. Ejecutar las mismas
  operaciones y el mismo recálculo dentro de una transacción revertida garantiza
  que la verificación coincide con lo que ocurrirá al aprobar.
- **Token financiero, no de curación.** La guarda de estado de partida solo
  considera lo que mueve saldos, para no invalidar una propuesta porque el
  usuario renombre un movimiento mientras la revisa. Para decidir en qué
  cuentas crear el punto de revisión automático se usa otro token
  (`Account::CurationState`) que sí incluye nombres, notas, categorías,
  comercios, etiquetas y vínculos.
- **Conceptos y `ILIKE` en lugar de búsqueda vectorial.** El volumen es pequeño
  y los conceptos bancarios son textos literales; un índice GIN sobre el array
  basta. Se puede añadir más adelante si se demuestra la necesidad.
- **Sin vínculos con la evidencia bancaria.** Ni las consolidaciones ni el
  conocimiento referencian registros de evidencia; `bank_evidence` es solo un
  origen declarado del saldo.

## Limitaciones conocidas

- Las fotos guardan los nombres de categoría y comercio del momento; las
  etiquetas se nombran con las actuales (una etiqueta borrada deja de compararse).
- La diferencia de saldo de una consolidación usa saldos materializados: durante
  un recálculo puede no reflejar todavía el último cambio (se indica
  `recalculating`).
- Una referencia bancaria escrita en otro formato cuenta como nota del usuario:
  cambiarla afecta a la consolidación.
- Sustituir un movimiento por otro idéntico (borrar y volver a crear, o fusionar
  un duplicado) afecta a la consolidación: es una baja y un alta.
- La guarda de estado de partida no detecta cambios solo de etiquetas, nombres o
  categorías, por diseño. Una edición posterior del usuario en el mismo campo
  que una operación aprobada sigue siendo sustituida por la operación (contrato
  previo de propuestas).
- En cuentas de inversión el ensayo usa las posiciones materializadas; las
  operaciones de valores se ensayan, pero el valor de mercado depende de los
  precios guardados.
- `verify_proposal` mide un saldo por cuenta y fecha; para varias fechas, varias
  llamadas.

## Mejoras futuras

- Proponer desde Relay web, con un clic, convertir una corrección repetida en
  una hipótesis de conocimiento.
- Métricas de uso del conocimiento (qué entradas se reconocen más) para podar
  las obsoletas.
