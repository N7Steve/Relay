# Inventario de personalizaciones del fork N7Steve/sure

Este documento identifica la funcionalidad propia de este fork frente al repositorio principal de Sure. Su objetivo es servir como mapa de propiedad durante futuras actualizaciones de `upstream`, especialmente al resolver conflictos: qué comportamiento debemos preservar, dónde vive y qué pruebas o migraciones lo respaldan.

> Este inventario describe diferencias funcionales, no implica que debamos conservar ciegamente cada línea. Si `upstream` incorpora una solución equivalente, se debe comparar el comportamiento y retirar la duplicación de forma consciente.

## Curación supervisada — 19 de diciembre de 2026

Conocimiento semántico, puntos de revisión, consolidaciones y verificación de
propuestas ([contrato](docs/api/curation.md)). Preservar: las instrucciones MCP
son genéricas y agnósticas respecto al usuario; el conocimiento es personal de
cada usuario (las globales lo son para ese usuario), se puebla por la API/MCP y
nunca desde migraciones, y distingue validadas de hipótesis; las consolidaciones solo se aceptan si el saldo nativo
coincide al céntimo, conservan historial y avisan sin bloquear; cada una certifica el histórico completo y la última
declarada es la única referencia, sin heredar el estado de las anteriores ni afectarse por referencias bancarias (23 de diciembre de 2026); los puntos de
revisión son fotos, no un registro de decisiones; Relay los crea al aplicar
una propuesta en cada cuenta cuya curación cambió y el punto sustituido conserva
las correcciones aún no analizadas tal como estaban antes de la propuesta;
`verify_proposal` ensaya con
el adaptador compartido dentro de una transacción siempre revertida y la
aprobación rechaza aplicar sobre un libro que cambió tras verificar. Durante una
sincronización el agente confirma ocurrencias de la agenda con coincidencia
inequívoca (también retenciones pendientes), nunca crea movimientos sueltos para
ellas y nunca activa gastos compartidos por inferencia. Relay web avisa sin
bloquear al editar un movimiento consolidado. Nada depende de la evidencia
bancaria ni de conexiones. Migraciones
`20261219100000_create_curation_knowledge_and_consolidations.rb` y
`20261219150000_add_pending_corrections_to_review_points.rb`.

## Evidencia bancaria — 11 de diciembre de 2026

Capa independiente de movimientos bancarios originales ([contrato](docs/api/bank-evidence.md)):
fuentes opcionalmente vinculadas a una cuenta, lotes con procedencia y registros
inmutables con identidad y huella deterministas. Preservar: no crea, modifica ni
condiciona movimientos, saldos ni informes, ni guarda correspondencias con
ellos; borrar o desvincular la cuenta conserva la evidencia; la ingestión es
todo o nada y nunca sobrescribe; por MCP pasa por aprobación web. Sin conector
bancario activo; `BankEvidence::EnableBankingFormat` es solo traducción de
formato. Migración `20261211100000_create_bank_evidence.rb`.

## Relay web, hogar y etiquetas — 1 de diciembre de 2026

Steve aprueba completar en Relay web los flujos que enlazaban a la app clásica
y consolidar la cuenta común de la hipoteca. Preservar:

- **Hogar** ([guía](docs/llm-guides/households.md)): cada miembro suma a su
  patrimonio solo su parte ponderada de una cuenta del hogar; el patrimonio del
  hogar la suma entera. Los informes personales excluyen las cuentas del hogar
  de las que el usuario es miembro: sus gastos y su ahorro no cambian por el
  hogar, y su parte de los gastos comunes se muestra aparte («Gastos del hogar»
  en el desglose). Lo pendiente de aportar se calcula sobre el acumulado del
  fondo común frente a quien más ha aportado (no hay importe mensual pactado;
  la columna `household_members.monthly_contribution` se ignora). Las
  transferencias de un miembro a la cuenta común son aportaciones por defecto;
  desmarcarlas las declina para siempre. Las salidas marcadas «Ajuste del
  hogar» son compensaciones.
- **Etiquetas personales**: en cualquier movimiento, también compartido, cada
  usuario solo ve y edita sus etiquetas; guardar conserva las de los demás
  (`PersonallyTaggable`).
- **Emparejador automático de transferencias**: ajuste de instancia
  `auto_transfer_match_enabled`, desactivado por defecto; la variable de
  entorno solo lo sobrescribe.
- **Relay web**: registro, recuperación de contraseña, invitaciones, cambio de
  email, gestión de miembros, acciones masivas, adjuntos, división,
  vinculación, programación desde un movimiento y conversión en operación,
  filtros combinables con exportación CSV, CSV de informes y descarga de la
  APK. Google Drive no se ofrece en Relay web (sigue en el backend y en la app
  clásica). Temas oscuros con degradado: Ilos, Grafito, Aurora, Ocaso y Malva
  (Laguna y Duna se retiraron y se leen como Aurora y Ocaso).

## Relay web (Angular) — 30 de noviembre de 2026

Steve aprueba migrar el frontend a Angular en paralelo, manteniendo el backend
Rails. Fase 0: [`web/`](web/), servido por `app/middleware/web_frontend.rb` en el
puerto 3003 del mismo contenedor ([guía](docs/hosting/relay-web.md)). La API v1
acepta la cookie de sesión clásica con CSRF (`Api::V1::BaseController`,
`Api::V1::WebSessionsController`, `Api::Access::WEB_SESSION_SCOPES`). Preservar:
sesión compartida entre ambos puertos, prioridad de credenciales explícitas,
CSRF en escrituras y el actualizador que publica `3003:3000`.

**1 de diciembre de 2026:** Relay web pasa a ser la aplicación oficial y ocupa el
puerto principal 3002 (`WebFrontend::DEFAULT_PORT`); Relay clásico queda obsoleto
en el 3003, con un aviso en cada página que enlaza a Relay web. Solo se mantiene
para lo que Relay web todavía no cubre (SSO, passkeys y algunos ajustes). Preservar
el paso directo a Rails de la API, `/auth`, el APK, el feed CSV de Google Sheets,
la confirmación de correo y los retornos de Enable Banking y Google Drive en el
puerto de Relay web.

## Nuevo proyecto API/MCP — 21 de octubre de 2026

Steve autoriza una API completa y un MCP propio, empezando por las fases 0–1 del
[roadmap](docs/research/relay-api-mcp-roadmap.md). La
[matriz de capacidades](docs/research/relay-api-capability-matrix.md) y el
inventario regenerable describen el alcance vigente. Preservar contexto por
credencial, scopes existentes, permisos diferenciados de lectura/anotación y
escritura financiera, referencias familiares y ocultación de contrapartidas.
Las operaciones familiares de importación/sync/conexiones requieren admin;
el rol admin no concede acceso financiero directo a cuentas privadas. La API
añade contexto/capacidades sin cambiar campos heredados. El transporte MCP sigue
pendiente de fase 2. Esta decisión no restaura chat/LLM, Bills ni otros módulos;
los apartados de poda siguientes son registros históricos.

## Inventario de uso para la poda — 4 de octubre de 2026

Steve confirma uso de Google Drive y Brandfetch. Preservar exportaciones Drive
propias, OAuth por usuario, programaciones/destinos y resolución Brandfetch durante
la poda; no confundir falta de uso de bancos/IA con falta de uso de estas conexiones.
Actualmente usa web; solo contempla quizá la APK experimental entre clientes
nativos. No declara uso del resto de integraciones/funciones opcionales consultadas
(bancos/brokers, cotizaciones/divisas externas, IA/MCP, Bills, presupuestos/Goals,
login externo). Esto es inventario de uso, no aprobación de eliminar cada módulo,
ni prueba de ausencia de registros históricos en la base.

La decisión histórica de conservar clientes no se revoca automáticamente. Las
funciones propias financieras, Agenda, inversiones y permisos siguen protegidas.
Ver [fase 0](docs/migration/pruning-phase-0.md) y
[plan de poda](docs/migration/pruning-plan.md).

## Retirada aprobada de MCP y asistente externo — fase 5

La fase 5 sustituye las disposiciones históricas de conservación de esos dos
transportes. Se retiran endpoint, metadata/registro dinámico, UI, cliente remoto,
catálogo y proxy MCP. IA integrada y sus herramientas compartidas, OAuth/API keys,
clientes y acceso documental se conservan. No se revocan tokens, no se purgan
colas compartidas ni se borran historiales o originales. Los trabajos anteriores sin marca de transporte
se detienen, sin redirigirse a otro proveedor; pueden reintentarse explícitamente. Valores de familia y
configuración cifrada permanecen inertes para recuperación y reversión.
Ver [registro de fase 5](docs/migration/pruning-phase-5.md).

## Contratos de recuperación durante la poda

La fase 1 de poda prepara lectores de persistencia independientes para el
historial Chat/Message/ToolCall y mantiene sus nombres en backups. No elimina IA,
MCP ni datos; conserva funcionamiento actual, STI histórico, relaciones y rechazos
de entradas inválidas. Disposiciones y límites en
[contratos de backup](docs/migration/pruning-backup-contracts.md) y
[registro de fase 1](docs/migration/pruning-phase-1.md).

## Recálculo local y acceso externo durante la poda

La fase 2 separa el recálculo transaccional de cuentas de la importación de
mercado. Suspender bancos conserva las cuentas enlazadas, su estrategia reverse
y los payloads históricos. Precios/FX ausentes dejan el estado anterior intacto
y producen un error explícito; nunca activar acceso por tener credenciales.

Los controles independientes de bancos, mercado, AVM, logos y Drive quedan
apagados por defecto. IA conserva su interruptor previo. **Antes de actualizar
la instalación de Steve, activar explícitamente logos y Google Drive**, que están
en uso. Conservar sus credenciales y programaciones. No se ha cambiado TrueNAS.
Los cron locales, Agenda y la limpieza de trabajos permanecen; no purgar la cola
compartida. Ver [registro y transición de fase 2](docs/migration/pruning-phase-2.md).

## Producto exclusivamente self-hosted — poda fase 4

La fase 4 retira modo managed, Stripe, suscripciones/trials comerciales, upgrade
y el borrado por caducidad. Preservar familias, roles, invitaciones, permisos,
recuperación de acceso, contabilidad, Agenda, inversiones, Drive y Brandfetch.
Los datos históricos de facturación siguen en la instancia, excluidos del backup
familiar como antes; no hay migraciones. Jobs comerciales anteriores son inertes
y solo se retira su cron propio, sin purgar la cola compartida.

IA y clientes siguen conservados: proveedor IA explícitamente configurado y sus
controles de consentimiento; API/OAuth intactos y APNs sin activación en Relay.
Ver alcance, pruebas y transición en [fase 4](docs/migration/pruning-phase-4.md).

## Restricción operativa del entorno local

En Windows **no se deben intentar ejecutar Rails ni herramientas que dependan del bundle Ruby nativo**. Esto incluye `bin/rails`, pruebas Minitest o RSpec, tareas Rake, RuboCop, Brakeman, migraciones, consola, servidor y comandos equivalentes. El bundle nativo no es ejecutable de forma fiable y esos intentos sólo producen fallos de dependencias conocidos.

- Ejecutar las pruebas y comprobaciones dependientes del bundle dentro del [entorno Docker de pruebas](docs/llm-guides/docker-tests.md), disponible desde el 2 de octubre de 2026. Esta restricción no se aplica al bundle Linux del contenedor.
- Fuera de Docker, limitar la validación local a revisiones estáticas que no carguen Rails ni Bundler, como inspección del diff, `git diff --check` y comprobaciones de sintaxis aisladas cuando sean compatibles.
- Indicar expresamente al entregar cada cambio qué validaciones pasaron, fallaron o quedaron pendientes. Si Docker no está disponible, usar CI u otro entorno compatible.

## Foto de referencia

Inventario generado el **23 de agosto de 2026** y actualizado el **14 de septiembre de 2026** tras la integración de `upstream`, la consolidación de Agenda como producto principal, la estabilización de la navegación Turbo, la incorporación de logos personalizados para cuentas y comercios, la separación de períodos por widget en Inicio y la incorporación de una puerta global para IA:

| Concepto | Valor |
| --- | --- |
| Fork | `origin` → `https://github.com/N7Steve/sure.git` |
| Repositorio principal | `upstream` → `https://github.com/we-promise/sure.git` |
| Rama inventariada | `main` |
| Referencia de `upstream/main` documentada tras la integración | `9ec28abacc52056b3c5544b7bc5549c6d175d701` |
| HEAD del fork con la integración y la corrección de `IncomeStatement` | `06f247d6b08a1a690fe3085c3a41ebcb4332e9b2` |
| Merge-base | `79c826c0e3391063834887936bbe44dc1d90d0cf` |
| Forma de integración | Contenido de `upstream` integrado mediante commits squash; el SHA de `upstream/main` no es ancestro de `HEAD` |
| Cambios actuales sin commit | Consultar `git status --short`; el árbol incluye la frontera Agenda/Bills, los logos personalizados de cuentas/comercios y otros ajustes del fork todavía no consolidados |

El alcance histórico inicial de este documento era `upstream/main...a01ed5290`. Después de la integración squash, el triple-dot contra `upstream/main` ya no representa únicamente las personalizaciones del fork: al no compartir el nuevo commit upstream como ancestro, Git muestra también gran parte del código oficial como diferencia. Para futuras auditorías se debe conservar explícitamente el SHA upstream integrado y comparar contra él por contenido o usar una rama temporal con historia real antes de resolver el siguiente merge.

## Resumen de propiedad

### Resolución de conflictos de upstream del 2 de octubre de 2026

La actualización queda preparada en el índice, pendiente de commit y de validación
Rails en un entorno compatible. Referencias de esta resolución:

| Referencia | SHA |
| --- | --- |
| HEAD previo del fork | `d4f5065530b4259b57585a7287effab028e6aed3` |
| Upstream entrante | `ec4282e0eba808e443b6c15a11d567c1c4c4f3fb` |
| Ancestro Git, anterior a los squash | `79c826c0e3391063834887936bbe44dc1d90d0cf` |
| Upstream previamente integrado, usado para comparar contenido | `9ec28abacc52056b3c5544b7bc5549c6d175d701` |

Se han conservado Agenda y sus enlaces/protecciones en movimientos, los tres
tratamientos financieros y el archivo independiente de cuentas, informes y
roboadvisor, logos por familia, preferencias de vista compacta y exportaciones
personales a Google Drive. Bills, Plan, presupuestos y objetivos mantienen la
frontera de navegación del fork. Los campos de transferencias de `TotalsRow`
permanecen intactos y la caché de totales conserva su versión `v6`.

La evolución upstream se integra con estas adaptaciones:

- El dashboard incorpora ocultación de widgets y consultas bajo demanda,
  conservando los selectores y preferencias independientes y los meses familiares.
  Spending Trend mantiene la curva anterior completa, plegando los días sobrantes
  al último punto cuando el período seleccionado es más corto. El encabezado
  compara días transcurridos equivalentes durante el período activo; con inicio
  distinto del día 1 muestra las fechas reales del intervalo comparado.
- El selector de períodos admite las opciones de préstamos junto con `param`,
  `aria_label` y el estado de los demás widgets. Los diálogos conservan las
  animaciones y añaden la restauración de foco de upstream.
- La actualización atómica de cuentas mantiene la subida/borrado de `custom_logo`;
  una validación fallida revierte también el cambio de saldo.
- Fase 6 retira IA integrada, Jev, embeddings y diagnósticos IA. Los históricos
  permanecen recuperables, con reglas explícitas y narración determinista.
  Brandfetch se controla desde Configuración de instancia, incluso con variables
  heredadas de logos configuradas. Ver `docs/migration/pruning-phase-6.md`.
- Bills se retira en fase 8. Agenda queda como único motor de pagos previstos;
  se conservan sólo persistencia histórica, recuperación y consumidores de jobs antiguos.
- Se conserva la migración ya existente
  `20260910130001_nullify_sessions_active_impersonator_session_on_delete.rb`.
  La copia upstream `20260910130000_nullify_sessions_active_impersonator_session_on_delete.rb`
  se descarta: tiene el mismo contenido y colisiona con la migración histórica
  `20260910130000_remove_excluded_from_accounts.rb`. No se han ejecutado migraciones.
- Se eliminan métodos, constantes, pruebas y una columna de etiquetas duplicados
  que surgían al combinar código incorporado previamente mediante squash.

Se amplía la cobertura de la puerta IA, períodos y filtros del dashboard, opciones
del selector de períodos y reversión de saldo/logo. Estas regresiones y la suite
Rails quedan pendientes de ejecución, al igual que las comprobaciones dependientes
del bundle y la regeneración local de OpenAPI. La documentación API entrante se
conserva alineada con los specs de upstream.

La comprobación local pasa para la sintaxis de 569 archivos Ruby y 27 archivos
JavaScript, las plantillas ERB y los YAML modificados, la consistencia estática
de endpoints API, el lint JavaScript y el formato de los JavaScript modificados
incluidos en Biome. No quedan marcadores de conflicto, claves YAML repetidas ni
métodos, constantes o versiones de migración duplicados. Las dieciséis migraciones
propias y los campos del esquema que respaldan el fork siguen presentes.
`git diff --cached --check` pasa y el índice no contiene conflictos. El formato
global de Biome sigue señalando 88 archivos JavaScript que coinciden con el HEAD
previo; el formato de los archivos JavaScript modificados sí pasa.

| Área | Propiedad | Debe preservarse al actualizar upstream |
| --- | --- | --- |
| Pagos recurrentes / programados | Propia | Modelos, generación, confirmación/rechazo, transferencias recurrentes e integración en transacciones |
| Bills / recurrencias detectadas | Retirado en fase 8 | Agenda es el único motor; fase 10 elimina persistencia Bills y reporta descartes en backups, sin conversión automática |
| Cotizaciones/divisas externas, FinanceKit y almacenamiento remoto | Retirados en fase 9 | Sólo precios/tipos guardados y Active Storage local; fase 10 elimina persistencia FinanceKit; no reintroducir proveedores, API de publicador ni drivers S3/GCS |
| Informes personalizados | Propia | Resumen, desglose, gastos compartidos, exportación y secciones reordenables |
| Tratamiento financiero y archivo de cuentas | Propia | Preservar “incluida”, “solo seguimiento” y “fuera de mis finanzas”; el archivo sólo afecta a la presentación |
| Roboadvisor e inversiones | Propia | Rendimiento, flujos, liquidez neta estimada y tratamiento fiscal |
| Categorías y transacciones | Propia | Creación/edición de categorías, selectores, búsqueda, formulario y detalle enriquecidos |
| Identidad visual de cuentas y comercios | Propia, todavía sin commit | Subida, previsualización, borrado, precedencia frente a Brandfetch/proveedor y aislamiento por familia |
| Transferencias y divisiones | Propia o muy modificada | Clasificación al cruzar la frontera financiera, conversión y splitting |
| Hipotecas y préstamos estructurados | Propia (noviembre de 2026) | Tramos, bonificaciones y revisiones congeladas; devengo diario; intereses `loan_interest` registrados en la cuenta; amortizaciones anticipadas; escenarios; Euríbor del BCE (`reference_rates`); cuenta cerrada al contrato (`Entry::LoanContractGuard`, `Loan::ContractWrites`), también en la cuenta que paga la cuota; qué puede cambiar cada movimiento lo decide `Transaction::EditPolicy` (`editable_fields`, `deletable`, `locked_by`), igual para web, Android y API; y serie de Agenda propiedad del préstamo (`scheduled_payments.loan_id`). Ver [préstamos](docs/llm-guides/loans.md) |
| Exportaciones de familia | Propia | Copia completa y CSV personalizado de transacciones |
| UI/UX | Propia o adaptada | Vistas compactas, cuentas agrupadas, componentes interactivos y mejoras responsive |
| Períodos mensuales del dashboard | Propia | Money In / Out y gasto acumulado deben respetar conjuntamente `family.month_start_day` |
| Períodos independientes del dashboard | Propia | Cada widget que consume un período general conserva su propio selector y preferencia; no reintroducir un selector global |
| Plan, presupuestos y objetivos | Upstream, ocultos | Conservar rutas y subsistemas, pero no reintroducirlos en la navegación principal del fork |
| Sincronización y proveedores | Soporte del fork | Cambios que mantienen la coherencia de cuentas y sincronizaciones con las funciones anteriores |
| Integraciones de IA | Upstream, desactivadas por defecto | Conservar los subsistemas, pero mantener todas sus superficies y ejecuciones tras `Setting.ai_features_enabled?` |
| Gestión familiar y usuarios | Propia, todavía sin commit | Claridad de roles/alcance y borrado seguro de la última persona de una familia |
| Workflows, scripts y documentos auxiliares | Revisar caso a caso | Están en el diff del fork, pero no todos son funcionalidad de producto |

## Identidad y configuración Relay: cierre preparatorio

Actualizado el 3 de octubre de 2026. Se conservan todas las funciones financieras
inventariadas; se actualizan destinos de soporte/releases, etiquetas del asistente,
proveedores y altas MFA. MFA conserva secretos y valida códigos ya enrolados.
Por decisión de Steve, telemetría, encuestas y monitorización externa están
desactivadas, incluso si hay variables heredadas configuradas. No inicializar
PostHog, Sentry, Skylight ni Logtail al integrar upstream; conservar logs locales
y diagnósticos de proveedores. Las dependencias inertes se limpiarán después de
estabilizar la instalación, sin reactivar sus SDK por variables de entorno.

Relay empieza en 0.1.0. Las plantillas Docker exigen imagen, contraseña y clave
explícitas, usan `relay_production`/`relay_user` y permiten build desde Git con
`compose.source.yml`. La instalación Sure de TrueNAS 25.10.4 no se modifica.
Los clientes web/PWA y Flutter Android reciben marca Relay y mantienen paquetes,
callbacks e identificadores externos actuales; Tauri, SwiftUI y los destinos
iOS/web de Flutter se retiraron en la fase 12.
El chart Helm y su CI se retiraron en la fase 11 (recuperables en Git); no
reactivar checks que acoplen versiones Relay a Kubernetes en el alcance Docker.
`compose.truenas.folder.yml` instala desde un solo YAML con carpetas en
`AppsPool/relay`, credenciales/cifrado persistentes generados en init y
actualizador `update-relay.sh`. Conservar el orden init → base/Redis → web con
`db:prepare` → worker saludable. Las actualizaciones no regeneran claves ni
cambian nombres de base/carpetas; la pérdida de configuración con una base
existente detiene la inicialización. La variante histórica con volúmenes
nombrados `compose.truenas.yml` se retiró en fase 11.
Ver [instalación y actualización TrueNAS](docs/hosting/truenas.md).
Desde noviembre de 2026 Relay se compila y verifica en local
(`script/release_local.py`) y se publica en `ghcr.io/n7steve/relay`. El cron de
TrueNAS (`update-relay.sh --cron`) sigue `stable`, fija el digest y conserva
backup previo y comprobaciones. La imagen incluye la APK nativa firmada
(`android/`, `app.relay.android`), servida por `/api/v1/android/updates` y
`/android/relay.apk`. Conservar la identidad de firma de
`android/release-signing.sha256` y el `versionCode` monotónico.
Ver [publicaciones locales](docs/hosting/local-releases.md) y
[Relay para Android](android/README.md).
Lectores históricos STI/GlobalID, identificadores Sophtron/asistente externos y
contratos nativos se distinguen de aliases de tareas/variables ya retirados.
Los identificadores externos pendientes requieren inventariar primero las
integraciones/clientes en uso. Ver [procedimiento](docs/migration/final-runbook.md),
[decisiones](docs/migration/final-decisions.md) y novena entrega de
[RELAY_MIGRATION.md](RELAY_MIGRATION.md).

## Puerta global de integraciones de IA

El fork conserva el código upstream de IA para facilitar futuras integraciones, pero no lo ofrece como funcionalidad de producto por defecto. La única autoridad es `Setting.ai_features_enabled?`, un ajuste de instancia que se administra en **Configuración de instancia → Configuración general**. No crear puertas paralelas por controlador, proveedor o variable de entorno.

- Con la puerta apagada se ocultan chat y barra lateral, configuración de proveedores/modelos, prompts, consumo LLM, MCP, importaciones documentales/PDF, acciones de reglas asistidas, enriquecimiento de comercios y diagnóstico de IA.
- Los endpoints HTML, API y MCP responden como funcionalidad desactivada aunque se invoquen directamente. Los registros de proveedores LLM y vector store no entregan adaptadores, y los jobs que pudieran quedar en cola terminan sin llamar a servicios externos.
- Los insights deterministas permanecen activos; `Insight::BodyWriter` usa su plantilla local y nunca solicita una narración LLM mientras la puerta esté apagada.
- Las credenciales y los subsistemas no se borran. Activar el interruptor restaura el comportamiento upstream existente y vuelve a aplicar el consentimiento individual `User#ai_enabled?` donde corresponda.
- En producción y desarrollo el valor predeterminado es `false`. En test es `true` para mantener ejecutable la cobertura upstream; las regresiones específicas deben forzar `false` y comprobar la frontera real del fork.
- Durante merges de upstream, toda nueva superficie que pueda enviar datos a un modelo, generar consumo, usar embeddings/vector stores o exponer herramientas MCP debe depender de esta misma puerta tanto en presentación como en servidor. Ocultar sólo el enlace no satisface el contrato.

Puntos principales: `app/models/setting.rb`, `app/models/provider/registry.rb`, `app/models/vector_store/registry.rb`, `app/controllers/application_controller.rb`, controladores de chat/MCP/API/importaciones, jobs de IA, `app/views/layouts/application.html.erb`, `app/views/settings/hostings/` y las pruebas de la frontera.

## 1. Gestión familiar y de usuarios

Este bloque se incorporó después del HEAD usado para el inventario original y ya forma parte de la línea actual del fork.

### Comportamiento propio

- La administración global de usuarios explica que muestra usuarios de toda la instancia, no sólo de la familia activa.
- Cada familia muestra número de miembros, cuentas y transacciones, familia actual y el rol del usuario actual.
- Se añade acceso directo a la gestión de la familia actual y contexto sobre qué acciones pertenecen a administración de instancia o de familia.
- El formulario de invitación explica los roles, selecciona `member` por defecto y aclara que `super_admin` no se concede desde una invitación familiar.
- El perfil explica la política de compartir y enlaza a la administración adecuada.
- Al eliminar al último usuario se advierte que también desaparecerá la familia y se muestran las cuentas/transacciones afectadas.
- El borrado del último usuario exige escribir el nombre exacto de la familia.
- Los fallos de borrado se registran como diagnóstico de soporte mediante `DebugLogEntry`.

### Archivos

- `app/controllers/admin/users_controller.rb`
- `app/models/user.rb`
- `app/views/admin/users/deletion.html.erb`
- `app/views/admin/users/index.html.erb`
- `app/views/invitations/new.html.erb`
- `app/views/settings/profiles/show.html.erb`
- `config/locales/views/admin/users/{en,es}.yml`
- `config/locales/views/invitations/{en,es}.yml`
- `config/locales/views/settings/{en,es}.yml`
- `test/controllers/admin/users_controller_test.rb`
- `test/controllers/invitations_controller_test.rb`
- `test/controllers/settings/profiles_controller_test.rb`

### Sección Familia para superadministradores (23 de noviembre de 2026)

- Un `super_admin` activo alcanza las cuentas de otros miembros de su familia que no posee ni tiene compartidas (`Account.family_managed_by`). Las ve y edita con control total; la interfaz no ofrece borrarlas, compartirlas ni importar en ellas.
- Esas cuentas quedan fuera de todos los scopes personales (`accessible_by`, `writable_by`, `included_in_finances_for`): no suman patrimonio ni aparecen en informes, presupuestos, Agenda, objetivos o el listado general de movimientos. La API REST (y la APK) conserva el alcance personal.
- `Account.reachable_by`/`Current.reachable_entries` solo autorizan búsquedas de un registro (página de cuenta, edición de movimientos, valoraciones, operaciones, posiciones). No usarlos para listados ni totales.
- La página `/family_accounts` agrupa las cuentas por miembro y guarda la preferencia `show_family_accounts`, que muestra u oculta el grupo Familia de la barra lateral.
- `Api::Access` incluye esas cuentas, así que el MCP opera sobre ellas con la misma aprobación web; `list_accounts` las marca con `family_managed` y `owner_id`. Los informes siguen filtrando por finanzas propias.
- Un miembro o administrador normal no obtiene acceso inverso.

### Archivos de la sección Familia

- `app/models/account.rb`, `app/models/user.rb`, `app/models/current.rb`, `app/models/api/access.rb`
- `app/controllers/family_accounts_controller.rb`, `app/views/family_accounts/`
- `app/views/accounts/_family_sidebar_section.html.erb`, `app/views/accounts/_sidebar_account_link.html.erb`
- `config/locales/views/family_accounts/{en,es}.yml`, `config/mcp/instructions.md`
- `test/models/account/family_managed_test.rb`, `test/controllers/family_accounts_controller_test.rb`, `test/controllers/api/v1/family_managed_accounts_test.rb`

## 2. Pagos recurrentes / programados

Es el bloque funcional propio más grande. No debe reducirse a una simple etiqueta de “transacciones recurrentes” durante un merge.

### Comportamiento propio

- Definición de pagos programados por familia, cuenta, categoría, comercio, importe, moneda, frecuencia, día, fechas de inicio/fin y tipo de pago.
- Tipos de pago de gasto, ingreso y transferencia; las transferencias pueden tener cuenta de destino.
- Estado activo/inactivo, próxima ejecución, recuento de ocurrencias y opción de confirmación automática.
- Generación en segundo plano de ocurrencias pendientes y ejecución manual (`run_now`).
- Confirmar, rechazar, restaurar, omitir, retraer o cambiar la fecha de una ocurrencia.
- Creación de entradas reales al confirmar y enlace entre pago programado, ocurrencia, entrada y entrada de transferencia.
- Agenda independiente para pendientes y próximas ocurrencias, con redirección desde la antigua pestaña de transacciones.
- Bloqueo contextual y enlace al pago de origen desde el detalle de una transacción generada.
- Tarea Rake, programación Sidekiq y documentación operativa.
- Reparación de importes de salida corruptos de transferencias recurrentes mediante migración irreversible.

### Núcleo y puntos de integración

- Modelos: `app/models/scheduled_payment.rb`, `scheduled_payment_entry.rb`, `scheduled_payment_occurrence.rb`.
- Controlador y job: `app/controllers/scheduled_payments_controller.rb`, `app/jobs/generate_scheduled_payments_job.rb`.
- UI: `app/views/scheduled_payments/`, `app/helpers/scheduled_payments_helper.rb` y `scheduled_payment_form_controller.js`. La consulta de resumen/calendario vive en `app/models/scheduled_payment/agenda.rb`.
- Integración: `app/models/account.rb`, `app/models/entry.rb`, `app/models/family.rb`, `app/models/transaction.rb`, `app/controllers/transactions_controller.rb`, `config/routes.rb`, `config/schedule.yml`, `config/initializers/sidekiq.rb`.
- Operación: `lib/tasks/scheduled_payments.rake`, `docs/archive/sure/informe_scheduled_payments.md`.
- Cobertura: pruebas de modelo, controlador y job, más fixtures `scheduled_payment*`.

### Refuerzo de robustez de septiembre de 2026

- La generación y las acciones sobre ocurrencias se serializan por pago programado. La creación de movimientos y el avance de fecha deben ser atómicos; los reintentos no pueden duplicar movimientos ni dejar el job en un bucle.
- Una ocurrencia ya confirmada no puede pasar a omitida/rechazada mediante una solicitud obsoleta. La retracción conserva su comportamiento propio: elimina el movimiento y deja la ocurrencia omitida; restaurar una fecha pasada confirma inmediatamente, y restaurar una futura recupera su próxima ejecución.
- El enlace de históricos proyecta la cadencia hacia atrás aunque la fecha de inicio sea futura y siempre enlaza explícitamente el movimiento desde el que se creó la programación, sin someter esa elección manual a los filtros heurísticos. Para el resto exige la misma cuenta, moneda, nombre normalizado, categoría, comercio y conjunto de etiquetas, además del signo y tipo correctos; admite ±5 días y una variación de importe de ±5 % para importes fijos o ±40 % para importes variables estimados. También comprueba los dos extremos de transferencias y respeta omisiones/rechazos y huecos pendientes.
- El matcher bloquea cada `Entry` con `lock!` dentro de la transacción abierta por `ScheduledPayment#with_lock`. No usar `Entry#with_lock`: el lector `transaction` generado por `delegated_type` oculta el método transaccional de Rails e impide ejecutar el bloque. En `2432a3212` esto deja `source=not_provided` incluso con origen recibido y `candidate_results={}` aunque se recorran siete candidatos; no demuestra pérdida de parámetros, fallo de UUID ni un despliegue obsoleto. La regresión del controlador reproduce Suno en EUR, sin etiquetas, con el origen y siete candidatos adicionales e inicio futuro, y verifica enlaces, insignias e idempotencia. Validación de esta corrección limitada a análisis estático por petición del usuario; regresión pendiente de ejecución.
- Lectura y escritura se distinguen según los permisos de las cuentas. Las transferencias requieren acceso a ambos extremos; editar/retraer también comprueba las cuentas de los movimientos históricos. La ejecución manual desde la UI se limita a la familia y a los pagos que el usuario puede gestionar; el job periódico sigue siendo global.
- Confirmar/retraer solicita la actualización de las cuentas después del commit. Las transferencias entre monedas usan el tipo de cambio de la fecha efectiva y revierten íntegramente si falta; sus etiquetas se conservan en ambos extremos.
- Las ocurrencias persistidas de programaciones completadas siguen apareciendo en Agenda, incluidas las pendientes. Las proyecciones de pagos antiguos saltan al período solicitado sin agotar el límite al recorrer su antigüedad.
- Borrar una cuenta libera antes las programaciones de origen y destino; borrar categoría/comercio opcionales conserva la programación, y reemplazar categoría actualiza su referencia.
- Las tareas Rake de generación y reversión de futuros usan las mismas protecciones del modelo.

Cobertura añadida en `test/models/scheduled_payment_robustness_test.rb` y ampliada en las pruebas de modelo, controlador y job existentes. Esta revisión se valida **sólo estáticamente por petición del usuario**: las pruebas quedan escritas, pendientes de ejecución en un entorno Rails compatible. No se han añadido migraciones ni modificado datos de la instalación.

### Agenda: sección propia de pagos programados

- **Agenda** es el nombre corto de producto. Se accede desde la navegación principal de escritorio y móvil, en `/scheduled_payments`, con el layout de aplicación. El encabezado y el breadcrumb muestran únicamente `Agenda`; `scheduled_payments` se conserva como nombre técnico de rutas y subsistema para reducir conflictos con upstream. Sustituye la pestaña de Transacciones y la entrada de Ajustes.
- **Resumen** reúne en una tarjeta compacta las programaciones activas (y total), los gastos pendientes de pagar en el mes seleccionado y el número de movimientos pendientes. Las tablas mensuales separan, en este orden, gastos, ingresos y transferencias, y conservan fechas, estados y acciones de confirmar, omitir, restaurar, deshacer y editar.
- **Por pagar este mes** sólo suma gastos abiertos, tanto proyectados como pendientes persistidos. Excluye confirmados, omitidos, ingresos y transferencias. Cada moneda se muestra por separado; la consulta no obtiene tipos de cambio. Los importes confirmados muestran el movimiento real, incluyendo ajustes al confirmar.
- **Una sola vez** permite preparar un movimiento futuro puntual. Proyecta una única fecha y la programación queda completada después de generarla, confirmarla u omitirla; restaurar una ocurrencia futura vuelve a activarla.
- Un importe puede marcarse como **estimado**. Agenda lo identifica con `≈` en resumen, calendario y programaciones; el diálogo de confirmación conserva la edición del importe para sustituirlo por el valor real, que deja de mostrarse como estimación una vez confirmado.
- **Planificación** normaliza todos los gastos recurrentes activos a coste mensual y anual, sin incluir movimientos puntuales, ingresos ni transferencias. Los totales mantienen cada moneda separada y ofrecen un desglose por la categoría financiera existente; no se crea una taxonomía paralela para Agenda.
- **Previsiones** proyecta por separado el saldo de cada cuenta de efectivo a 1, 3, 6, 12 o 36 meses. Los movimientos futuros de Agenda son la fuente de verdad; el flujo variable restante se obtiene de hasta 12 meses completos, con ponderación por recencia y reducción robusta de valores atípicos. El mismo selector ofrece **Patrimonio V2**, que separa flujo residual (18 meses, decay 0,92), reserva irregular (12 meses) y rentabilidad porcentual de inversiones (36 meses, decay 0,97). La rentabilidad usa el índice temporal nativo ajustado por aportaciones cuando el proveedor lo ofrece (actualmente `return.index` de Indexa Capital); para el resto usa `balances.net_market_flows` y capital expuesto ponderado por fecha, y en inversiones sin posiciones históricas usa como fallback los ajustes de valoración netos de flujos. El flujo residual central se acumula linealmente, pero su dispersión usa `z * sigma * sqrt(t)`; la inversión se capitaliza y también amplía su incertidumbre con `sqrt(t)`. Aportaciones y retiradas no son rendimiento. Las transferencias entre activos incluidos son neutras y las que cruzan la frontera financiera conservan su signo económico. Agenda se aplica en su fecha, ajusta desde esa fecha el capital invertido y aprende la dispersión de importes estimados tras cuatro confirmaciones (fallback 15 %). `ScheduledPayment::ForecastBacktest` y `forecast:backtest` comparan V2 con la tendencia agregada anterior sin reconstruir Agenda histórica, que no está versionada; `CASHFLOW_Z` permite calibrar la cobertura y `forecast:diagnose_cashflow` expone el cálculo mensual del residual.
- La **provisión mensual recomendada** divide entre tres los gastos trimestrales y entre doce los anuales. Se muestra de forma secundaria en cada programación aplicable, no como métrica del Resumen; es una referencia informativa y no crea saldos virtuales, presupuestos, transferencias ni movimientos contables.
- **Calendario** adapta la cuadrícula mensual de Bills al dominio `ScheduledPayment*`, con semanas de lunes a domingo y listado por días en móvil. Cada movimiento se reduce a icono de comercio e importe, con el nombre completo al pasar el puntero. Permite abrir la confirmación de movimientos abiertos; los demás enlazan a su fila en el resumen. Los días de meses adyacentes no inflan el resumen mensual.
- Las tablas de resumen y programaciones reutilizan la identidad visual del comercio, con inicial como alternativa cuando no hay logotipo. Programaciones mantiene columnas estables y centra el estado independientemente de la longitud del importe.
- **Nuevo pago** y **Editar programación** se abren en una modal sobre Agenda (también desde el detalle de movimientos y transferencias) y conservan la vista y el mes de Agenda al guardar. Las respuestas de Turbo Frame se renderizan sin el layout completo para evitar duplicar el frame `modal` vacío.
- **Programaciones** conserva la gestión de definiciones, pausa/reanudación, eliminación y ejecución manual. No se incorpora Income Plan, detección automática ni modelos de Bills.
- Consultar Agenda no genera ocurrencias ni movimientos. Se mantienen las reglas originales de recurrencia y confirmación, el aislamiento por familia y los permisos de origen, destino e históricos. Los controles de escritura sólo aparecen cuando el usuario puede gestionar la programación.
- Las acciones y formularios conservan mes/vista mediante parámetros permitidos. Los marcadores antiguos `transactions?tab=scheduled&scheduled_month=...` redirigen al mes correspondiente de Agenda.
- Cobertura específica en `test/models/scheduled_payment/agenda_test.rb`, `test/models/scheduled_payment/wealth_forecast_test.rb`, en las pruebas del controlador y en `test/controllers/agenda_primary_frontend_test.rb`. El diff, la sintaxis Ruby aislada y los locales se han validado localmente; la ejecución de Rails queda pendiente porque el bundle no es ejecutable de forma fiable en este entorno.

### Retirada de Bills en fase 8

La integración de septiembre de 2026 incorporó Bills; su motor se retira el
5 de octubre de 2026. Agenda conserva generación, confirmación, rechazo, enlaces
y previsiones de `ScheduledPayment*`, sin detección automática de series Bills.

- No reintroducir rutas, cron, feeds, API, detectores, asignaciones, callbacks,
  proyecciones ni la puerta `bills_frontend_enabled` al integrar upstream.
- Conservar las seis clases históricas y sus relaciones para backups, legacy
  imports y GlobalID. No borrar datos/esquema ni convertirlos automáticamente.
- Los jobs Bills serializados terminan sin efectos; conservarlos hasta comprobar
  su ausencia en queued/retry/scheduled jobs. No purgar la cola compartida.
- Los generadores `cash_flow_warning` y `subscription_audit` desaparecen; sus
  históricos siguen fuera del frontend. Presupuestos, Goals y señales locales
  mantenidas conservan sus cálculos.
- Funciones futuras tomadas de Bills deben adaptarse a Agenda con pruebas propias;
  el código retirado sigue disponible en Git.

Ver [registro de fase 8](docs/migration/pruning-phase-8.md).

## 3. Tratamiento financiero, navegación y archivo de cuentas

El formulario expone una única decisión de tratamiento financiero, respaldada por dos propiedades ortogonales:

- **Incluida en mis finanzas**: forma parte del patrimonio, los informes y la actividad habitual.
- **Solo seguimiento (`exclude_from_reports`)**: permite consultar y sincronizar la cuenta, pero la excluye del patrimonio, los informes y las métricas. Las transferencias conservan su naturaleza de transferencia.
- **Fuera de mis finanzas (`cashflow_boundary`)**: implica `exclude_from_reports`; además, las transferencias que cruzan esta frontera se contabilizan como gasto al salir de mis finanzas y como ingreso al entrar. Es el tratamiento destinado a cuentas operativas compartidas como la cuenta de la hipoteca.
- **Hipotecas (préstamos de subtipo `mortgage`)**: siempre en mis finanzas, pero fuera del patrimonio neto (`Account.included_in_net_worth`); no admiten «Fuera de mis finanzas» y muestran el indicador «Fuera del patrimonio».
- **Archivada (`archived`)**: es únicamente una preferencia de presentación. Se oculta de la barra lateral, selectores operativos y listado predeterminado de transacciones, pero sigue sincronizándose y permanece en el patrimonio, informes y gráficos históricos.
- **Desactivada (`status = disabled`)**: conserva la semántica de ciclo de vida upstream y no se modifica en esta fase.

La fase 2 elimina la columna histórica `accounts.excluded`, sus scopes, setters, acciones y rutas. La importación de copias de seguridad mantiene una compatibilidad de lectura: si un backup antiguo contiene `excluded: true` y todavía no contiene `cashflow_boundary`, se restaura como **Fuera de mis finanzas**. `Entry#excluded` es un concepto upstream diferente y permanece intacto.

Los valores persistidos `transfer_to_excluded` y `transfer_from_excluded` se conservan como identificadores internos compatibles para no migrar innecesariamente el histórico de transacciones. No deben utilizarse como terminología visible; la interfaz los presenta como dinero que sale o entra de mis finanzas.

Los subtipos no son meras etiquetas en todo el dominio: algunos subtipos de inversión controlan fiscalidad y flujos especializados, y `Depository#hsa` también es fiscalmente privilegiado. Los subtipos propios de efectivo `payroll`, `mortgage`, `investment` y `asset`, en cambio, son deliberadamente descriptivos y no cambian cálculos ni tratamiento financiero.

### Comportamiento propio

- Selector único de tratamiento financiero y acciones para activar/desactivar y archivar/restaurar cuentas.
- El selector de tratamiento financiero se muestra en la parte principal del formulario, después de los campos propios de la cuenta, y no dentro de «Detalles adicionales».
- Las cuentas fuera de mis finanzas usan un indicador informativo con tooltip en Ajustes, barra lateral e informes; no se presentan con iconografía de bloqueo o prohibición.
- Los grupos desplegables de la barra lateral no incluyen accesos para crear cuentas; el alta se concentra en Ajustes.
- Scopes por intención (`visible`, `navigation_visible`, `default_transaction_visible`, `included_in_reports` y `sync_enabled`); los aliases históricos se conservan temporalmente donde reducen el riesgo de integración.
- Invalidación de cachés familiares cuando cambia la visibilidad.
- Filtro de transacciones capaz de incluir explícitamente cuentas archivadas y fuera de mis finanzas.
- Históricos, balance, net worth, sparklines y páginas de cuenta adaptados a estas reglas.
- Transferencias que cruzan la frontera de mis finanzas reclasificadas como salida/entrada; cambiar el tratamiento también reclasifica transferencias existentes.
- Las cuentas fuera de mis finanzas y archivadas pueden seguir sincronizándose; presentación, tratamiento financiero y ciclo de vida son conceptos separados.

### Archivos clave

- `app/models/account.rb`
- `app/controllers/accounts_controller.rb`
- `app/controllers/concerns/accountable_resource.rb`
- `app/models/balance_sheet/{account_group,account_totals,classification_group,historical_account_scope,net_worth_series_builder,sync_status_monitor}.rb`
- `app/controllers/accountable_sparklines_controller.rb`
- `app/views/accounts/` y `app/views/pages/dashboard/_balance_sheet.html.erb`
- `app/views/transactions/_include_hidden_accounts_toggle.html.erb`
- `app/views/transactions/searches/filters/_account_filter.html.erb`
- Pruebas de cuenta, búsquedas, balance y transferencias afectadas.

## 4. Informes, gastos compartidos e indicadores personalizados

### Comportamiento propio

- Dashboard de informes con secciones configurables, colapsables y reordenables.
- Resumen financiero y desglose de transacciones/categorías con enlaces a las transacciones subyacentes.
- En los bloques de gasto e ingreso, cada subcategoría es un desplegable que muestra dentro sus 10 movimientos de mayor importe, ordenados de mayor a menor. Si existen más de 10, los restantes se omiten de la vista, pero siguen formando parte del recuento, el total y el porcentaje de la subcategoría.
- Cada movimiento del desplegable muestra nombre, merchant, cuenta e importe, utiliza el logo del merchant cuando está disponible y permite abrir su detalle en el drawer. La fecha se omite por no ser relevante para este análisis. La selección de los 10 primeros se realiza después de convertir los importes a la moneda de la familia, por lo que el orden es coherente entre cuentas con distintas monedas.
- Exportación CSV del desglose y ayuda para llevarlo a Google Sheets.
- `IncomeStatement` y totales adaptados a las reglas del fork, incluidas cuentas de solo seguimiento/fuera de mis finanzas, movimientos internos e inversiones.
- `IncomeStatement::Totals::TotalsRow` conserva obligatoriamente los campos `is_transfer_to_excluded` e `is_transfer_from_excluded`. Deben estar presentes de extremo a extremo en el constructor, `Data.define`, todos los `SELECT`/`UNION` y los `GROUP BY`. La refactorización upstream mediante `IncomeStatement::ScopedTransactionsQuery` se conserva, pero no puede eliminar estas extensiones del fork.
- Los resultados de `IncomeStatement::Totals` se serializan en la caché compartida. Si cambia el número o significado de los miembros de `TotalsRow`, se debe incrementar la versión de la clave `income_statement/totals_query` (actualmente `v6`). De lo contrario, un despliegue puede fallar en producción con `TypeError: struct IncomeStatement::Totals::TotalsRow not compatible (struct size differs)`. No usar `Rails.cache.clear` ni `FLUSHDB` como solución, porque Redis también sirve a Sidekiq.
- `SharedExpensesCalculator` para distribuir gastos compartidos y calcular métricas personalizadas de gasto e ingreso.
- Búsqueda de transacciones y series de patrimonio usadas como soporte de los informes.
- Caché/invalidez ajustadas para que los cambios de cuenta se reflejen inmediatamente.

### Archivos clave

- `app/controllers/reports_controller.rb`
- `app/services/shared_expenses_calculator.rb`
- `app/models/income_statement.rb`
- `app/models/income_statement/totals.rb`
- `app/models/transaction/search.rb`
- `app/models/balance_sheet/net_worth_series_builder.rb`
- `app/views/reports/index.html.erb`
- `app/views/reports/_summary_dashboard.html.erb`
- `app/views/reports/_breakdown_table.html.erb`
- `app/views/reports/_category_row.html.erb`
- `app/views/reports/_subcategory_row.html.erb`
- `app/views/reports/_transactions_breakdown.html.erb`
- Locales de informes en inglés y español y pruebas de controladores/modelos relacionadas, incluida la regresión que verifica el orden descendente y el límite de 10 movimientos por subcategoría en `test/controllers/reports_controller_test.rb`.

## 5. Roboadvisor e inversiones en informes

### Comportamiento propio

- `InvestmentStatement` extendido para rendimiento de cartera, posiciones, flujos y métricas de roboadvisor. Las aportaciones netas descuentan retiradas y la rentabilidad del periodo procede de P&L de valoración, no de la mera presencia de transacciones.
- `Investment::RoboadvisorPerformance` centraliza el índice temporal ajustado por aportaciones de proveedores como Indexa, el P&L monetario y el fallback de valoraciones para carteras manuales.
- Las carteras gestionadas se detectan por subtipo (`roboadvisor`/`managed_fund`) o por proveedor Indexa, de modo que un plan Indexa conserva el subtipo fiscal `pension` sin desaparecer de las métricas de roboadvisor.
- Sección de rendimiento roboadvisor dentro del dashboard de informes.
- La rentabilidad del periodo de las carteras gestionadas no es ingreso ni gasto: `Reports::Activity` la devuelve aparte (`investment_return`), la tarjeta «Rendimiento de inversiones» sustituye a «Ingresos de renta» en la segunda fila (que pasa a ser la primera tarjeta) y la tabla «Valoraciones» lista la subida o bajada de cada cartera. La tasa de ahorro solo usa movimientos de efectivo.
- Cálculo de liquidez neta estimada con tramos fiscales progresivos mediante `PortfoliosHelper`.
- Tratamiento regional/fiscal de inversiones y etiquetas de actividad de inversión.
- Flujos de inversión y aportaciones diferenciados de ingresos/gastos ordinarios.
- Formulario de inversiones con subtipo y pestaña de visión general de la cuenta.
- Soporte para convertir transacciones en operaciones de inversión y conservar su etiqueta de actividad.

### Archivos clave

- `app/models/investment_statement.rb`
- `app/models/investment_flow_statement.rb`
- `app/models/investment.rb`
- `app/helpers/portfolios_helper.rb`
- `app/views/reports/_roboadvisor_performance.html.erb`
- `app/views/reports/_investment_flows.html.erb`
- `app/views/investments/_form.html.erb`
- `app/views/investments/tabs/_overview.html.erb`
- Cambios asociados en `reports_controller`, `transactions_controller`, `income_statement` y locales.

## 6. Categorías y transacciones

### Categorías

- Posibilidad de crear y editar categorías desde la aplicación.
- Categorías jerárquicas padre/hija, nombres de presentación, iconos y colores.
- Selector visual con búsqueda de iconos/color y herencia/control para subcategorías.
- Selectores de categoría mejorados en formulario, detalle, actualización rápida, división y operaciones masivas.
- Registro de uso de categoría y soporte para sugerir/crear reglas al categorizar.

Archivos principales: `categories_controller.rb`, `category/dropdowns_controller.rb`, `category.rb`, vistas `categories/` y `category/`, `color_icon_picker_controller.js`, `DS/category_select/` y pruebas relacionadas.

### Transacciones

- Índice y controlador ampliados para CRUD, filtros, preferencias de vista y conversión a operaciones de inversión.
- Vista compacta persistente y alternador compacta/detallada. El estado pertenece al usuario y se guarda como el booleano `preferences["transactions_compact_view"]`; `User#transactions_compact_view?` lo lee y `User#update_transactions_preferences` debe conservar las demás claves del JSON al actualizarlo. El alternador usa `PATCH /transactions/toggle_compact_view`. Estos puntos forman parte de la feature y no deben eliminarse como preferencias de secciones obsoletas durante una integración con upstream.
- Creación manual y formulario reorganizado con descripción, cuenta, categoría, comercio, etiquetas, notas, naturaleza y datos de inversión. En la modal de nueva transacción, comercio y etiquetas permanecen siempre visibles inmediatamente debajo de categoría y aparecen una sola vez. El disclosure **Detalles** contiene únicamente el campo de notas; no se deben duplicar allí comercio ni etiquetas.
- En creación y edición, **importe y fecha comparten una única fila de dos columnas** para reducir la altura del formulario. En el detalle editable, naturaleza permanece en su propia fila. El formulario de nueva transferencia aplica la misma composición y muestra debajo un nombre opcional; si se deja vacío, conserva el nombre automático basado en las cuentas.
- Autocompletado de descripciones por cuenta mediante `Transactions::DescriptionsController` y Stimulus.
- Búsqueda por comercio y filtros por cuentas, categorías, comercios, tipos, etiquetas, estado, fechas e importe.
- Los filtros se conservan exclusivamente en la URL: el historial del navegador puede restaurarlos, pero una nueva entrada a Transacciones comienza sin filtros. Los chips incluyen una acción «Borrar todo» y el tamaño inicial de página es de 20 movimientos.
- Detalle enriquecido con edición automática, indicadores, posibles duplicados, protección, contexto de transferencias/pagos programados y permisos de anotación.
- Actualización rápida de categoría, etiquetas y actividad de inversión.
- Las etiquetas del listado usan el resumen adaptable compartido y conservan la edición rápida. El menú de escritorio permite filtrar por una etiqueta manteniendo los demás filtros activos; no duplicar las columnas ni perder este acceso al filtro.
- Borrado masivo y vistas Turbo actualizadas.

Archivos principales: `transactions_controller.rb`, `transactions/bulk_deletions_controller.rb`, `transactions/categorizes_controller.rb`, `transactions/descriptions_controller.rb`, `user.rb`, `transaction.rb`, `transaction/search.rb`, `entry_search.rb`, `config/routes.rb`, vistas `transactions/` —en especial `_compact_view_toggle.html.erb` y `_list.html.erb`—, helpers, controladores Stimulus relacionados y `test/controllers/transactions_controller_test.rb`.

## 7. Transferencias, matching y división de transacciones

- Gestión y presentación de transferencias desde formularios y detalle.
- El formulario de transferencias oculta por completo la sección de comisiones bancarias; el soporte de comisiones existente en el modelo, la API y los datos históricos se conserva.
- Creación, validación y reclasificación de ambos lados de una transferencia.
- Matching corregido para cuentas fuera de mis finanzas.
- Clases especiales para transferencias que cruzan la frontera financiera y aportaciones a inversiones.
- Conversión de transacciones a trades y restauración/retracción donde aplica.
- División (`splitting`) de transacciones con selector de categoría, bloqueo de hijos/padres y vistas coherentes.
- Las transferencias pueden seleccionarse individualmente desde el listado, duplicarse y eliminarse mediante el menú contextual. El duplicado abre el formulario de transferencia con ambas cuentas, importe, nombre, categoría y etiquetas precompletados, la fecha actual como en el duplicado de una transacción normal y siempre que el usuario tenga acceso a las dos cuentas. El borrado seleccionado resuelve la transferencia desde cualquiera de sus patas y elimina el par completo con las mismas protecciones de permisos y Agenda que el resto del flujo. La edición masiva permanece oculta si la selección contiene una transferencia, porque modificar una sola pata rompería su coherencia.
- Desvincular o rechazar una transferencia conserva sus movimientos y los devuelve a tipo ordinario. Borrar una cuenta conserva el movimiento de la cuenta superviviente. La eliminación explícita del par y la retracción desde Agenda eliminan ambos movimientos de forma transaccional; no mezclar esas operaciones con la mera desvinculación.
- Migración correctiva bidireccional para transferencias ya existentes.

Puntos principales: `transfer.rb`, `transfer/creator.rb`, `transaction/transferable.rb`, `transfers_controller.rb`, `transfer_matches_controller.rb`, `splits_controller.rb`, vistas `transfers/` y `splits/`, y pruebas de transferencia/división.

## 8. Exportaciones y copias de la familia

Funcionalidad propia incorporada en agosto de 2026:

- Dos tipos de exportación: copia completa y CSV personalizado de transacciones.
- Las importaciones de backups NDJSON admiten 500 MB por defecto, tanto por web como por API. `RELAY_IMPORT_MAX_NDJSON_SIZE_MB` permite ajustar el límite; los nombres `SURE_IMPORT_MAX_*` ya no se leen (3 de octubre de 2026, instancia única). `RELAY_IMPORT_MAX_ROWS` conserva el default de 100.000 registros. Conservar la cobertura de subidas mayores de 10 MB y de precedencia web/API; no recuperar el límite upstream de 10 MB.
- Desde el 3 de octubre de 2026, los nuevos backups usan `relay_export_*`; los adjuntos existentes conservan su nombre real, incluido `sure_export_*`. La mejora de backups completos eleva el ZIP a v3, conservando los CSV y archivos remotos de Drive. El listado precarga los adjuntos para evitar consultas por fila.
- Web/API/preflight y sesiones admiten los dos nombres de backup, pero todas las creaciones nuevas usan `RelayImport`, también al omitir el tipo de sesión. La API devuelve el tipo real, sin negociación para clientes/versiones antiguos: Relay se prepara para una instancia única por decisión del usuario del 3 de octubre de 2026. `RelayImport < SureImport` y `backup_import_sti.rb` conservan la lectura de registros y GlobalID existentes; el filtro API por cualquiera de los nombres incluye ambos dentro de la familia. Las migraciones nuevas `20261003120000_allow_relay_import_sessions.rb` y `20261003130000_use_relay_import_session_default.rb` amplían el constraint y cambian el default a Relay, sin convertir datos. La primera se niega a revertir si hay sesiones Relay. Los reintentos conservan el tipo original bajo bloqueo de fila y los chunks nuevos usan el tipo de su sesión. Conservar adjuntos de tipo `Import`, mappings, claves de origen de sesiones e idempotencia; no retirar el lector legacy mientras existan sus datos/jobs. Ver [compatibilidad Relay](docs/llm-guides/relay-compatibility.md).
- Backups completos (3 de octubre de 2026): adaptación autorizada de `N7Steve/sure@8e768c39661c1999fd0bf6ffe3b26c851c8f72c6`. El snapshot relacional incluye Agenda, cuentas y permisos, históricos, reglas, preferencias, conexiones y originales Active Storage. Web/API/preflight/sesiones aceptan ZIP directo o NDJSON con límites sobre bytes descomprimidos. La restauración exige administrador y familia sin datos financieros, remapea UUID, verifica atributos y archivos y conserva el acceso del administrador destino. No sincroniza automáticamente ni permite revertir como importación de movimientos. Los lectores históricos y nombres STI se conservan. Ver [backups completos](docs/llm-guides/backups.md).
- Rango de fechas, filtros JSON, usuario solicitante, tipo y número de registros.
- Generación asíncrona y descarga desde la UI.
- Endpoint API adaptado a las nuevas opciones.
- `Family::TransactionCsvExporter` dedicado y probado.
- Exportaciones automáticas de transacciones a Google Drive por usuario, con OAuth
  independiente del inicio de sesión, filtros persistentes y frecuencia diaria,
  semanal o mensual en la zona horaria de la familia.
- Cada usuario puede guardar desde la UI su propio ID y secreto de cliente OAuth;
  tienen prioridad sobre la configuración global del servidor, no se vuelve a
  mostrar el secreto guardado y cualquier cambio exige reconectar Drive.
- Cada programación permite elegir entre un CSV analítico limpio y el formato
  detallado anterior. El formato limpio usa una fila por movimiento lógico, un ID
  estable, importes absolutos, tipo explícito (`expense`, `income` o `transfer`),
  categoría y subcategoría separadas, fechas ISO y CSV UTF-8 con coma y punto
  decimal. Las columnas de categoría/subcategoría y etiquetas se pueden incluir o
  excluir de forma independiente.
- El formato snapshot reemplaza ese mismo archivo con una fotografía CSV de las
  cuentas seleccionadas. Incluye fecha, ID estable de posición, institución,
  nombre, tipo y subtipo normalizados, ámbito financiero (`included`, `tracking`
  u `outside_finances`), valor absoluto, moneda y notas. Al elegirlo, el formulario
  oculta rangos de fechas y filtros exclusivos de transacciones.
- El primer envío crea un CSV y guarda su `fileId`; los siguientes reemplazan el
  contenido del mismo archivo. Renombrarlo o moverlo conserva el enlace. Si se
  elimina, se envía a la papelera o pierde permisos, la programación requiere
  atención y no crea silenciosamente otro archivo con una referencia distinta.
- Las plantillas Docker propagan las credenciales OAuth de Drive tanto a `web`
  como a `worker`, y el cliente ignora de forma segura Rails Credentials escalares
  o mal estructuradas en vez de fallar al invocar `dig` durante una renovación.
- Los tokens de Drive y la identidad conectada usan Active Record Encryption cuando
  está configurado. Cada ejecución revalida la pertenencia familiar y el acceso del
  usuario a todas las cuentas seleccionadas.

Archivos principales: `family_exports_controller.rb`, `api/v1/family_exports_controller.rb`,
`google_drive_connections_controller.rb`, `google_drive_export_schedules_controller.rb`,
`family_export.rb`, `google_drive_{connection,export_schedule,export_target,export_run}.rb`,
`google_drive/client.rb`, `family/transaction_csv_exporter.rb`,
`{family_data_export,google_drive_export,dispatch_google_drive_exports}_job.rb`,
vistas/locales de exportaciones y sus pruebas. La configuración operativa está en
`docs/hosting/google-drive-exports.md`.

## 9. UI y experiencia de uso

Estos cambios son propios aunque muchos estén entrelazados con las funciones anteriores:

- Sidebar de cuentas con pestañas, grupos de activos/pasivos y disclosures expandibles.
- `UI::AccountPage` y feed de actividad modular para las páginas de cuenta.
- Tabla compacta reutilizable de entradas y modo compacto de transacciones.
- Selectores buscables, multiselect con chips, selector de tags, tooltips, menús, diálogos y popovers posicionados con Floating UI.
- Controlador de select accesible con teclado.
- Mejoras responsive de sidebar, navegación, menú de usuario y formularios.
- Las navegaciones y refreshes Turbo no aplican fundido global al contenido principal: los morphs y las recargas de frames actualizan datos sin el parpadeo de opacidad anterior. Las páginas de cuenta recargan únicamente su frame tras sincronizar y Transacciones usa un frame familiar para altas y sincronizaciones, conservando el refresh completo como fallback en pantallas sin una región específica. Las barras laterales limitan su transición a anchura, opacidad y borde para evitar el antiguo efecto de rebote. Los grupos de cuentas (efectivo, inversiones, etc.) conservan por usuario y dispositivo su estado abierto/cerrado entre páginas y también durante refreshes por morph en la misma URL —incluido el toggle de vista compacta—, mientras siguen actualizando saldos y contenido; además animan suavemente altura, contenido y chevrón al desplegarse.
- Las modales `DS::Dialog` funden coordinadamente panel y overlay al abrir y cerrar, incluido el cierre con Escape. Los desplegables de subcategorías del desglose de Informes y las cards plegables de Inicio e Informes animan altura, contenido y chevrón con la misma duración breve; todos estos movimientos respetan la preferencia de movimiento reducido.
- Toast para deshacer el descarte de insights.
- Ajustes visuales en presupuestos, operaciones, cuentas, informes y dashboard.
- Inicio no tiene un selector de período global. **Flujo de caja**, **Salidas**, **Inversiones** y **Patrimonio neto** muestran un `UI::PeriodPicker` propio en la esquina superior derecha de su card, calculan sus consultas con períodos independientes y guardan la elección por usuario en `preferences.dashboard_widget_periods`. Cambiar cualquiera de esos períodos conserva en la URL los períodos de las demás cards y los filtros propios de Money In / Out y Gasto. Money In / Out y Gasto mantienen sus selectores mensuales especializados; Balance de situación e Insights no reciben un selector porque no consumen el período general.
- El widget **Money In / Out** respeta el `month_start_day` configurado por la familia: cada barra y el resumen usan periodos mensuales personalizados (por ejemplo, del día 25 al 24 del mes siguiente), el periodo activo se limita a la fecha actual y los enlaces de desglose conservan exactamente ese rango. Los periodos que empiezan entre los días 1 y 15 conservan el nombre de ese mes; los que empiezan después del 15 se muestran como el mes siguiente (25 de agosto–24 de septiembre se presenta como “septiembre”). El selector mensual utiliza la misma regla para mantener coherentes la etiqueta, la barra resaltada y los totales.
- El widget upstream de **gasto acumulado / Spending Trend** sigue exactamente la misma semántica de mes configurado que Money In / Out. Su curva actual, curva comparativa, selector, etiquetas del eje y totales se construyen con períodos personalizados; por ejemplo, septiembre comienza el 25 de agosto cuando `month_start_day = 25`. El período activo se limita a hoy, mientras que la comparación usa el período personalizado anterior completo.
- Traducciones propias, principalmente en `en` y `es`; el diff contiene además arreglos puntuales en otros idiomas.

### Logos personalizados de cuentas y comercios

Esta funcionalidad permite que cada familia sustituya las imágenes automáticas procedentes de Brandfetch o de un proveedor sin perderlas. Es una ampliación aditiva: al borrar el logo personalizado se recupera inmediatamente la resolución automática anterior.

- Las cuentas tienen un adjunto Active Storage independiente, `Account#custom_logo`. La resolución visual sigue esta precedencia: **logo personalizado → Brandfetch → logo del proveedor → adjunto heredado `logo` → inicial generada por la vista**.
- Los comercios usan `MerchantCustomization`, con una fila única por `(family_id, merchant_id)` y un adjunto `custom_logo`. El comercio puede ser global (`ProviderMerchant`), por lo que el archivo **no debe adjuntarse al propio comercio**: mantenerlo en la personalización evita compartir la imagen con otras familias. La precedencia es **logo personalizado de la familia → logo externo/Brandfetch del comercio → inicial generada**.
- `Merchant#display_logo_url(family:)` centraliza esa resolución y debe usarse en todas las superficies que muestran comercios: transacciones, selectores y filtros, informes y Agenda. Se pasa la familia explícitamente para conservar el aislamiento multi-tenant.
- `Merchant::Customizer` coordina de forma transaccional la edición del comercio y su personalización. Renombrar un `ProviderMerchant` conserva el comportamiento anterior y lo convierte en `FamilyMerchant`; cambiar únicamente su imagen no provoca esa conversión.
- El concern `CustomLogoAttachable` comparte las restricciones: JPEG, PNG o WebP, máximo 5 MB, con variante cuadrada de 128×128 en WebP. El formulario permite previsualizar el archivo local, cambiarlo y marcar la restauración del logo automático.
- La autorización de Active Storage cubre ambos tipos de adjunto: una cuenta debe ser accesible por `Current.user` y una personalización de comercio debe pertenecer a `Current.family`. No se deben exponer URLs de blobs de otras familias.
- `Family::FinancialDataReset` elimina también las personalizaciones de comercio y sus adjuntos. Los backups v3 incluyen los originales binarios de estos logos y los restauran sobre su propietario, conservando el aislamiento por familia.
- Para evitar consultas repetidas al representar listas, `Family` mantiene cachés en memoria durante la petición para personalizaciones de comercios y cuentas con logo propio. Cualquier alta, cambio o borrado debe invalidar el caché correspondiente.

Archivos principales: `app/models/concerns/custom_logo_attachable.rb`, `app/models/merchant_customization.rb`, `app/models/merchant/customizer.rb`, `app/models/{account,merchant,family}.rb`, `app/controllers/concerns/accountable_resource.rb`, `app/controllers/family_merchants_controller.rb`, `app/views/shared/_custom_logo_field.html.erb`, `app/javascript/controllers/custom_logo_preview_controller.js`, `config/initializers/active_storage_authorization.rb` y las vistas que llaman a `display_logo_url`.

La regresión está cubierta en `test/models/{account,merchant_customization}_test.rb`, `test/controllers/{depositories,family_merchants}_controller_test.rb` y `test/integration/active_storage_authorization_test.rb`. En este entorno no se han ejecutado Rails ni las migraciones por petición expresa; antes de publicar se deben ejecutar la migración y la suite Minitest en el entorno de despliegue. Las comprobaciones estáticas de sintaxis Ruby, Biome, YAML y whitespace sí se completaron correctamente. RuboCop no pudo iniciarse localmente porque faltan las gems `vernier` y `stackprof` del bundle instalado.

El cambio no rompe contratos existentes ni reescribe datos: las cuentas sólo reciben un adjunto adicional y los comercios una tabla auxiliar. El único requisito operativo es aplicar `20260910140000_create_merchant_customizations.rb` antes de servir la nueva versión; desplegar el código sin esa migración puede fallar al consultar personalizaciones de comercios.

Componentes/controladores especialmente sensibles a conflictos: `app/components/DS/`, `app/components/UI/`, `app/javascript/controllers/{select,multi_select,tag_select,tooltip,auto_submit_form,autocomplete,color_icon_picker,persisted_disclosure,dashboard_section,reports_section,account_data_refresh,frame_refresh,sync_toast}.js`, `app/javascript/utils/{collapsible_animation,dialog,reload_frame}.js`, `app/views/accounts/_accountable_group.html.erb`, `app/views/layouts/shared/_head.html.erb`, `app/views/layouts/application.html.erb`, `app/assets/tailwind/application.css`, layout principal y vistas de cuentas/transacciones.

Los períodos independientes de las cards se coordinan en `app/controllers/pages_controller.rb`, usan el parámetro propio `<widget>_period` y amplían `UI::PeriodPicker` para admitir nombres de parámetro configurables. Los ajustes de **Money In / Out** y **Spending Trend** comparten `dashboard_display_month` y `dashboard_period_start_for` en el mismo controlador. Sus vistas son `app/views/pages/dashboard/_money_flow.html.erb` y `_spending_trend.html.erb`; la regresión está cubierta en `test/controllers/pages_controller_test.rb`, incluido el caso 25 de agosto–24 de septiembre y la independencia/persistencia de los períodos por widget. `test/components/UI/period_picker_test.rb` cubre el parámetro configurable del selector.

## 10. Funcionalidad upstream incorporada en septiembre de 2026

Estas áreas proceden principalmente del repositorio oficial y se aceptaron en el fork. No son personalizaciones que deban divergir sin motivo, pero deben revisarse en futuros merges por sus puntos de contacto con las funciones propias:

- Bills, recurrencias detectadas y planificación por nóminas retirados en fase 8; sólo persistencia histórica recuperable.
- Integraciones de Trade Republic y Wise con SCA, además de mejoras de refresco de Plaid.
- Ciclo de vida ampliado de Goals y cambios de presupuestos como rollover y movimientos entre categorías.
- Idempotencia al crear transacciones, divisiones durante importación QIF y mejoras de jerarquía de categorías.
- Diagnósticos de salud de IA/worker, administración de usuarios y familias, localización `pt-PT` y ajustes de hosting.

En conflictos futuros, conservar preferentemente la evolución upstream dentro de estas áreas, salvo donde choque con una regla explícita de este inventario: Pagos programados como sistema primario, tratamiento financiero/archivo de cuentas, períodos mensuales personalizados, formularios compactos y permisos/tenancy del fork.

## 11. Sincronización, proveedores y soporte técnico

Este bloque aparece en el diff del fork y soporta las personalizaciones, aunque parte llegó en commits squash y debe revisarse con más cuidado al compararlo con nuevas versiones de upstream.

- Concern `Syncable` y pruebas de interfaz para normalizar el ciclo de sincronización.
- Ajustes en importadores/syncers de Coinbase, CoinStats, Enable Banking, Lunchflow y Mercury.
- Ajustes del proveedor Indexa Capital ligados a inversiones/roboadvisor.
- Cambios en `Family`, transfer matching y cuentas para mantener caché y sincronización coherentes.
- Configuración Sidekiq/schedule para pagos programados.
- Locales de proveedores y pequeños ajustes de presentación/configuración.

Rutas afectadas: `app/models/concerns/syncable.rb`, modelos/importers/syncers de los proveedores anteriores, `app/models/indexa_capital_item.rb`, `app/models/family.rb`, `config/initializers/sidekiq.rb` y `config/schedule.yml`.

## 12. Otros cambios propios o auxiliares

- Eliminación de presupuestos desde la UI/controlador.
- Ajustes menores en insights, usuario, sesiones, assistant functions, tags y budgets.
- Cambios en `Gemfile` para soporte de UI y documentación añadida al `README.md`.
- Workflows: se conserva `.github/workflows/pipelock.yml` como escaneo de secretos de PR (sin validación Helm/proxy desde fase 11). Gittensor y los workflows heredados de distribución/publicación están archivados en `docs/archive/sure/workflows/`; ya no se ejecutan en Relay (3 de octubre de 2026).
- Documentación/operación: `docs/archive/sure/rollback-instructions.md` e `docs/archive/sure/informe_scheduled_payments.md`.
- Scripts de diagnóstico: `script/debug_subtypes.rb` y `script/debug_currency_methods.rb`.
- Las 12 tareas antes llamadas `sure:*` usan solo `relay:*`; se retiran aliases legacy y fallbacks `SURE_*` el 3 de octubre de 2026 según la decisión de instancia única. La tarea de cifrado acepta `RELAY_BATCH_SIZE`, `RELAY_LIMIT` y `RELAY_DRY_RUN`, manteniendo argumentos y overrides sin prefijo; el dry-run predeterminado sigue activo. Ver [compatibilidad Relay](docs/llm-guides/relay-compatibility.md).
- `conflicts.txt` se retiró el 3 de octubre de 2026: era una lista UTF-16 de diez rutas de conflictos antiguos, sin consumidores ni comportamiento. Se conserva en Git; no restaurarla en futuras integraciones.

## Migraciones propias

El orden y el efecto sobre datos deben preservarse:

| Migración | Propósito |
| --- | --- |
| `20260225112333_add_excluded_to_accounts.rb` | Añade `accounts.excluded` |
| `20260417132700_remove_loaned_from_entries.rb` | Retira la columna obsoleta `entries.loaned` |
| `20260430114500_migrate_transfers_to_excluded_accounts.rb` | Reclasifica transferencias hacia cuentas excluidas |
| `20260430122000_migrate_bidirectional_excluded_transfers.rb` | Recalcula ambos lados de transferencias con cuentas excluidas |
| `20260503152000_add_archived_to_accounts.rb` | Añade `accounts.archived` |
| `20260503160000_create_scheduled_payments.rb` | Crea definiciones de pagos programados |
| `20260503160100_create_scheduled_payment_entries.rb` | Crea ocurrencias/enlaces con entradas generadas |
| `20260508160000_fix_corrupted_transfer_outflow_amounts.rb` | Corrige importes de salida de transferencias programadas; irreversible |
| `20260817000000_add_custom_options_to_family_exports.rb` | Añade tipo, solicitante, rango, filtros y conteo a exportaciones |
| `20260908120000_add_amount_estimated_to_scheduled_payments.rb` | Identifica importes variables usados como estimación en Agenda |
| `20260910120000_add_cashflow_boundary_to_accounts.rb` | Introduce “fuera de mis finanzas”, migra el antiguo `accounts.excluded` y exige exclusión de informes |
| `20260910130000_remove_excluded_from_accounts.rb` | Retira la columna de compatibilidad `accounts.excluded` tras completar la migración |
| `20260910140000_create_merchant_customizations.rb` | Crea personalizaciones de comercio aisladas por familia, con unicidad por `(family_id, merchant_id)`; los adjuntos usan las tablas existentes de Active Storage |
| `20260920120000_create_google_drive_exports.rb` | Añade conexiones OAuth personales, programaciones, destinos remotos estables e historial de ejecuciones para Google Drive |
| `20260921120000_add_forecast_behavior_to_transactions.rb` | Separa movimientos normales, excepcionales e irregulares recurrentes para previsiones; migra `one_time` a `exceptional_once` |
| `20261001190000_create_google_drive_oauth_configurations.rb` | Guarda credenciales OAuth de Google Drive independientes por usuario |

`db/schema.rb` debe reflejar el resultado acumulado; no resolver sus conflictos de forma aislada sin comprobar estas migraciones.

## Manifiesto de rutas afectadas

Las 230 rutas del inventario original se agrupaban así. Tras la integración squash de septiembre el recuento bruto dejó de ser representativo, pero esta lista de áreas sigue siendo más estable y útil que copiar un `--name-status` que quedaría obsoleto en el siguiente commit:

- `.github/workflows/`: automatización propia del fork.
- `app/components/DS/`, `app/components/UI/`: componentes e interacciones personalizadas.
- `app/controllers/`: cuentas, comercios familiares, informes, categorías, transacciones, transferencias, divisiones, pagos programados, presupuestos y exportaciones.
- `app/helpers/`: carteras, ajustes y transacciones.
- `app/javascript/controllers/`: selectores, multiselect, autocompletado, formularios, previsualización de logos, tags, tooltips y pagos programados.
- `app/jobs/`: generación de pagos y exportaciones.
- `app/models/`: cuentas, comercios y sus personalizaciones por familia, balances, informes, inversiones, transacciones, transferencias, sincronización, proveedores, exportaciones y pagos programados.
- `app/services/shared_expenses_calculator.rb`: cálculo propio de gastos compartidos.
- `app/views/`: cuentas, comercios, informes, inversiones, transacciones, transferencias, pagos programados, exportaciones y ajustes generales de UI.
- `config/locales/`: traducciones de todas las áreas anteriores.
- `config/routes.rb`, `config/schedule.yml`, `config/initializers/{sidekiq,active_storage_authorization}.rb`: rutas, ejecución periódica y autorización de adjuntos.
- `db/migrate/` y `db/schema.rb`: las dieciséis migraciones enumeradas y su esquema resultante.
- `test/`: cobertura de pagos programados, cuentas, comercios personalizados, autorización de Active Storage, transferencias, transacciones, exportaciones, Syncable y componentes DS.
- Raíz/scripts/docs: `Gemfile`, `README.md`, `docs/archive/sure/informe_scheduled_payments.md`, `docs/archive/sure/rollback-instructions.md`, `script/debug_currency_methods.rb` y `script/debug_subtypes.rb`.

Para obtener el manifiesto exacto y actualizado de archivos en cualquier momento:

```powershell
git fetch upstream
$forkBase = git merge-base upstream/main HEAD
git diff --name-status "$forkBase...HEAD"
git diff --stat "$forkBase...HEAD"
```

Para ver sólo lo todavía no comprometido (incluido un bloque nuevo que aún no figure en este documento):

```powershell
git status --short
git diff --stat
git diff
```

## Protocolo para futuros merges desde upstream

1. Antes de actualizar, guardar los SHA de `upstream/main`, `HEAD` y el merge-base en la sección “Foto de referencia”.
2. Revisar este inventario por área funcional, no sólo por archivo: upstream puede mover o renombrar el código.
3. En conflictos de cuentas, preservar la separación entre tratamiento financiero (`exclude_from_reports`/`cashflow_boundary`), presentación (`archived`) y ciclo de vida (`status`). No reintroducir `accounts.excluded`; no confundirlo con `entries.excluded`.
4. En conflictos de transacciones/transferencias, comprobar también pagos programados, informes y exportaciones; comparten modelos y controladores.
5. No aceptar automáticamente el `db/schema.rb`: validar primero las dieciséis migraciones propias.
6. Si upstream incorpora una función equivalente, decidir expresamente si migrar a ella y añadir pruebas de regresión antes de retirar la implementación del fork.
7. Mantener Bills retirado tras fase 8. No reintroducir motores, rutas, cron, API, feed, callbacks ni guards de frontend desde upstream. La fase 10 retira persistencia histórica y reporta omisiones en recuperación; portar funciones útiles a Agenda sólo con alcance seleccionado y pruebas propias, sin conectar ambos dominios.
8. En cambios de `IncomeStatement::Totals`, verificar los dos indicadores internos de transferencias que cruzan la frontera (`transfer_to_excluded`/`transfer_from_excluded`) y versionar la clave de caché si cambia cualquier `Data.define` cacheado.
9. Probar Money In / Out y Spending Trend con `month_start_day = 25`, incluyendo selector, etiquetas, fechas inicial/final y corte del período activo en hoy.
10. En Inicio, mantener independientes los períodos de Flujo de caja, Salidas, Inversiones y Patrimonio neto. Verificar que cada selector persiste por usuario, actualiza sólo el cálculo de su card y conserva el estado de los demás widgets; no reintroducir el selector global.
11. En conflictos de identidad visual, conservar `custom_logo` separado de las fuentes automáticas y la personalización de comercios en el ámbito de la familia. Verificar tanto la precedencia y restauración del fallback como la autorización de Active Storage y todas las llamadas a `Merchant#display_logo_url(family:)`.
12. En este entorno local, no intentar ejecutar Rails, pruebas ni ninguna comprobación dependiente del bundle, conforme a la restricción operativa de este documento. Dejar esas validaciones pendientes para CI o un entorno compatible; allí se deben ejecutar, como mínimo, las pruebas enfocadas de cada bloque afectado y después `bin/rails test`, `bin/rubocop`, `npm run lint` y `npm run format` según corresponda.
13. Actualizar este archivo en el mismo commit que añada, retire o sustituya una personalización del fork.

## Comandos de auditoría

```powershell
# Commits exclusivos del fork desde el ancestro común actual
git log --no-merges --oneline upstream/main..HEAD

# Diferencia comprometida completa
git diff --name-status upstream/main...HEAD
git diff --shortstat upstream/main...HEAD

# Migraciones propias
git diff --name-status upstream/main...HEAD -- db/migrate db/schema.rb

# Detectar si upstream ya tocó las mismas rutas después de una actualización
$oldBase = "79c826c0e3391063834887936bbe44dc1d90d0cf"
git diff --name-only "$oldBase..upstream/main"
git diff --name-only "$oldBase..HEAD"
```

## Criterio de mantenimiento

Una modificación se considera “nuestra” si añade comportamiento requerido por N7Home/N7Steve, adapta datos existentes a dicho comportamiento o es necesaria para operarlo/probarlo. Correcciones que ya estén resueltas de forma equivalente en upstream pueden eliminarse, pero la decisión debe quedar registrada actualizando este inventario.

### Poda fase 3 — diagnóstico local

Retirados los SDK PostHog, Sentry, Skylight, Logtail y Langfuse, sus trazas y
las evaluaciones IA. No reintroducirlos desde upstream. Preservar el diagnóstico
local, los filtros de datos sensibles, LlmUsage y los proveedores IA retenidos.
Flutter usa DiagnosticsService sin identidad remota ni SDK de telemetría.


## Poda fase 7 — conectores de cuentas

Enable Banking conserva su recorrido completo. FinanceKit y clientes Apple/nativos
continúan retenidos. Los otros 24 conectores de cuentas y Plaid EU carecen de
transportes, adapters, altas, rutas, webhooks y configuración activable. No
reintroducirlos al integrar upstream. Ver [registro de fase 7](docs/migration/pruning-phase-7.md).

Item/Account históricos conservan cifrado, relaciones, nombres GlobalID y adjuntos
para recuperación, sin sincronización ni callbacks remotos. Los jobs serializados
antiguos cancelan sin purgar colas. Mantener lectores financieros locales de
IBKR/Indexa, metadata pending/FX, nombres de movimientos y etiquetas necesarias
para migraciones históricas. Las cuentas históricas siguen visibles sin convertir
su estrategia reverse/forward. No borrar esquema/filas ni interpretar reversión
de código como reconexión automática. Cotizaciones/divisas, Brandfetch, Drive,
Agenda y Bills permanecen fuera del alcance de esta fase.

## Poda fase 8 — Agenda como único motor

Retirados Bills, recurrencias detectadas y sus consumidores completos. Preservar
Agenda, forecast local, transferencias, splits, presupuestos/Goals e insights
retenidos. Las seis tablas Bills y su persistencia histórica permanecen, con
relaciones y originales recuperables sin generación ni conversión automática.
Ver [fase 8](docs/migration/pruning-phase-8.md).

## Poda fase 9 — extensiones curadas

Retirados los proveedores de cotizaciones y divisas con su capacidad
`market_data`, cron, ajustes, búsqueda y sincronización manual; los servicios
remotos de Active Storage y sus gems; y FinanceKit con su API, panel, inbox,
purga y demostración. Preservar multimoneda, tipos manuales por movimiento,
precios/tipos guardados, Brandfetch, Google Drive, valoraciones RentCast/Realie,
Goals, insights, presupuestos, todos los mecanismos de acceso y los demás
clientes. Al integrar upstream no reintroducir esos proveedores, drivers ni la
API de publicador. Ver [fase 9](docs/migration/pruning-phase-9.md).

## Poda fase 10 — disposición definitiva de persistencia

Esta fase sustituye las políticas de lectores históricos de las fases 1–9 para
módulos retirados. Elimina tablas/modelos de los 25 conectores retirados,
FinanceKit, Bills, conversaciones y uso IA, suscripciones comerciales y evaluación;
también columnas, settings y vínculos exclusivos. Enable Banking, Brandfetch,
Drive, valoraciones inmobiliarias, acceso, API, Agenda, presupuestos, Goals,
insights vigentes y finanzas locales se preservan.

Las cuentas desconectadas mantienen estrategia reverse, posiciones importadas
autoritativas y observaciones de balance; Indexa conserva únicamente el rendimiento
financiero local y la semántica de cartera gestionada. No conservar sus lectores
de conexión ni reintroducirlos al integrar upstream. Backups antiguos validan su
integridad y recuperan sólo el producto soportado, con omisiones explícitas;
modelos/campos desconocidos y referencias financieras siguen siendo errores.
Los sinks de jobs antiguos se retiraron en fase 11 tras auditar las colas.
La eliminación es irreversible sin restauración del backup de servidor y sus
originales con código compatible. Ver [fase 10](docs/migration/pruning-phase-10.md).

## Poda fase 11 — cierre de soporte

El alcance vigente está en [alcance del producto](docs/product-scope.md). Se
retiran el chart Helm, el proxy Pipelock de ejemplo, la plantilla TrueNAS de
volúmenes nombrados, las guías de funciones retiradas y las 31 clases que solo
consumían jobs serializados antes de la poda, tras comprobar en TrueNAS que no
quedaban jobs ni cron de esas clases. `ExternalSchedule` ya no conserva la lista
de cron retirados. Al integrar upstream no reintroducir Helm, esos jobs ni las
guías de módulos retirados; los contratos externos `sure://`, `sureapp://`,
`SureImport` e identificadores de paquetes siguen preservados.
Ver [fase 11](docs/migration/pruning-phase-11.md).

## Poda fase 12 — refinado final

Retirados la familia demo (generador, refresco diario, mailer, ajustes, reset con
datos de ejemplo, banner y clave API de monitorización), las valoraciones
RentCast/Realie (proveedores, alta AVM de inmuebles, cron, contadores, columnas y
capacidad `property_valuations`), el escritorio macOS con su SSO `sure://`, la app
SwiftUI, los destinos iOS/web de Flutter, las notificaciones push APNs con su API,
las gems de profiling y restos sin uso: controladores Stimulus, imágenes, helper,
caché IA muerta, interfaces de test y 7.150 traducciones de módulos retirados.
Se conservan Flutter Android (`sureapp://`), la API v1 para clientes propios
futuros, Lookbook, idiomas y el filtro de categorización automática (Bayes).
Al integrar upstream no reintroducir esos módulos. Ver
[fase 12](docs/migration/pruning-phase-12.md).
