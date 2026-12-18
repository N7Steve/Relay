# Evidencia bancaria

Capa independiente que conserva los movimientos originales tal como los
comunicó el banco, para que el usuario o un agente de IA puedan consultarlos al
conciliar. **Relay conserva la autoridad contable**: la evidencia es un hecho
observado, no un registro contable.

## Principios

- **Independencia.** Los registros bancarios no crean, modifican, eliminan ni
  condicionan movimientos, saldos, valoraciones, informes ni previsiones de
  Relay. No hay claves foráneas hacia `entries` ni correspondencias persistentes
  entre un registro bancario y un movimiento. La conciliación es una actividad
  externa: comparar `search_bank_evidence` con `search_transactions` y proponer
  los cambios contables con las herramientas habituales.
- **Sin cuentas nuevas.** Una fuente no es una cuenta financiera ni convierte
  una cuenta en sincronizada. Puede vincularse a **una** cuenta de Relay (como
  máximo una fuente por cuenta); el vínculo solo decide quién puede consultarla
  y alimentarla.
- **Acumulativa e inmutable.** Los registros y lotes no se editan nunca. Solo
  se borran eliminando la fuente completa (acción explícita, con confirmación).
  Excepción: los movimientos en espera de Enable Banking (`pending: true`) son
  provisionales; cada sincronización completa borra los que el banco ya no
  lista como pendientes (contabilizados, que llegan como registro nuevo, o
  cancelados).
  Borrar o desvincular la cuenta conserva la evidencia (`account_id` pasa a
  `NULL`).
- **Enable Banking como proveedor de evidencia.** Enable Banking actúa
  exclusivamente como conector de esta capa de evidencia bancaria: nunca crea
  cuentas financieras nuevas ni modifica movimientos, saldos, valoraciones o
  cálculos de Relay. Las transacciones contabilizadas (`BOOK`) y en espera
  (`PDNG`, en la misma petición sin filtro de estado) se traducen con
  `BankEvidence::EnableBankingFormat` y se ingieren mediante el mismo contrato
  canónico (`channel: "system"`), preservando procedencia, inmutabilidad y
  deduplicación determinista. Desconectar o desvincular el banco conserva todo
  el histórico adquirido (`enable_banking_account_id` pasa a `NULL`). La
  ingestión manual por CSV/JSON, API y MCP (con aprobación web) sigue plenamente
  disponible, y Relay funciona por completo sin conexión bancaria.

## Modelo

| Tabla | Contenido |
| --- | --- |
| `bank_evidence_sources` | Una cuenta tal como la ve el banco: nombre, entidad, identificador, moneda, `account_id` opcional (único, `on_delete: nullify`), `enable_banking_account_id` opcional (único, `on_delete: nullify`), propietario, archivada, última ingestión. |
| `bank_evidence_batches` | Procedencia de cada ingestión: canal (`web`, `api`, `mcp`, `system`), credencial, usuario, origen (archivo/exportación), periodo declarado, saldo informado por el banco y fecha, recibidos, nuevos, duplicados, duplicados con datos distintos y SHA-256 del lote canónico. |
| `bank_evidence_records` | Cada movimiento: fecha contable y valor, importe **absoluto**, `direction` (`credit` = entrada, `debit` = salida), moneda, concepto, contraparte y su cuenta, remesa, referencia y código bancario, MCC, saldo tras el movimiento, importe/moneda original y tipo de cambio, `raw_payload` (JSON canónico tal como se recibió), `identity_key` y `content_digest`. |

Todas llevan `family_id` y entran en el backup familiar completo con sus
vínculos; `raw_payload` se conserva sin reasignar IDs. Los índices cubren el
orden cronológico por fuente y por familia, el importe por fuente, la búsqueda
de texto con `pg_trgm`, la huella de contenido y la identidad única por fuente.

## Deduplicación determinista e integridad

`BankEvidence::Item` normaliza cada línea (fechas ISO, decimales exactos sin
flotantes, espacios colapsados, moneda ISO conocida) y calcula:

- **Identidad**: SHA-256 de fecha contable, dirección, importe, moneda,
  referencia bancaria, contraparte, concepto y remesa (texto sin distinguir
  mayúsculas), más el **número de ocurrencia** entre líneas idénticas del mismo
  envío. Dos cafés iguales el mismo día son dos movimientos; reenviar un
  extracto solapado encuentra las mismas claves y los cuenta como duplicados.
  Fecha valor, saldo, códigos, FX y payload original no forman parte de la
  identidad: la misma línea enviada después con más detalle se reconoce.
- **Huella de contenido**: SHA-256 de todos los campos y del payload original.
  `get_bank_evidence_record` la recalcula (`integrity.content_digest_verified`).
  Entre repeticiones de la misma identidad, se reconocen primero las que
  conservan la huella exacta, incluso si el extracto cambia el orden o solo
  incluye algunas. Las coincidencias restantes con contenido distinto se
  cuentan en `differing_count` y se conserva el original.

Las líneas idénticas de un mismo día deben enviarse en el mismo lote, porque
las repeticiones se cuentan por envío. Relay web divide los archivos grandes
por día contable (lotes de hasta 500 líneas). La referencia bancaria forma
parte de la identidad. Si el banco cambia esa referencia u otro campo de
identidad, se conserva la línea como evidencia adicional. La referencia por sí
sola no permite deducir si es una rectificación o un movimiento distinto.

## Ingestión

`ingest_bank_evidence` recibe `source_id`, `items` (1–500), y opcionalmente
`origin`, `period_start`/`period_end` (cada línea debe caer dentro) y
`balance_amount` + `balance_date` (saldo informado por el banco). Es **todo o
nada**: una línea inválida rechaza el envío con errores indexados
(`items[3].booked_on …`) y no escribe nada. Las fuentes archivadas no admiten
ingestión.

```json
{
  "source_id": "…",
  "origin": "extracto-noviembre.csv",
  "period_start": "2026-11-01",
  "period_end": "2026-11-30",
  "balance_amount": "1152.50",
  "balance_date": "2026-11-30",
  "items": [
    { "booked_on": "2026-11-02", "amount": "2.40", "direction": "debit", "description": "CAFE CENTRAL", "bank_reference": "R-1" },
    { "booked_on": "2026-11-03", "value_date": "2026-11-03", "amount": "1200.00", "direction": "credit",
      "counterparty_name": "ACME SL", "remittance_information": "NOMINA NOVIEMBRE", "balance_after": "1197.60",
      "raw": { "concepto": "NOMINA NOVIEMBRE", "importe": "1.200,00" } }
  ],
  "idempotency_key": "…"
}
```

Campos de cada línea: `booked_on` y `amount` (decimal positivo, hasta 4
decimales) y `direction` obligatorios; `currency` (por defecto la de la
fuente), `value_date`, `description`, `counterparty_name`,
`counterparty_account`, `remittance_information`, `bank_reference`,
`bank_transaction_code`, `merchant_category_code`, `balance_after` (con signo),
`original_amount`, `original_currency`, `exchange_rate` y `raw` (objeto, hasta
32 KiB). La ingestión manual solo admite movimientos contabilizados; `pending`
lo marca únicamente la sincronización bancaria.

Relay web acepta CSV con cabecera canónica (coma, punto y coma o tabulador;
fechas `YYYY-MM-DD` o `DD/MM/AAAA`; importes `1.234,56` o `1234.56`) o JSON.
Sin columna `direction`, el signo del importe la decide (negativo = salida).
Cada fila conserva sus celdas originales como `raw`.

## Consulta

| Herramienta | Uso |
| --- | --- |
| `list_bank_evidence_sources` | Fuentes legibles con cuenta vinculada, número de movimientos y rango de fechas (`account_id`, `include_archived`). |
| `get_bank_evidence_source` | Una fuente, sus estadísticas y si el actor puede gestionarla. |
| `search_bank_evidence` | Movimientos por `source_id`/`account_id`/`batch_id`, `start_date`/`end_date`, `min_amount`/`max_amount` (absolutos), `direction`, `currency`, `search` (concepto, contraparte, remesa, referencia, cuenta), `order` y paginación (`page`, `per_page` ≤ 100). |
| `get_bank_evidence_record` | Un movimiento con su payload original, la procedencia del lote y la verificación de integridad. |
| `list_bank_evidence_batches` | Ingestiones de una fuente, de la más reciente a la más antigua. |
| `create_/update_/delete_bank_evidence_source` | Alta, renombrado, vínculo/desvinculación (`account_id: null`), archivo y eliminación. |
| `ingest_bank_evidence` | Ingestión descrita arriba. |
| `sync_bank_evidence_source` | Solicita una sincronización incremental o histórica desde Enable Banking para una fuente conectada (exige `bank_sync`, administración familiar, escritura en la fuente y consentimiento vigente). |

Cada registro devuelve `amount` (absoluto), `direction` y `ledger_amount` con
el signo contable de Relay (positivo = salida, negativo = entrada) para
compararlo directamente con `search_transactions`. Las rutas REST son
`POST /api/v1/actions/<herramienta>`, documentadas en OpenAPI.

## Permisos y privacidad

- Fuente vinculada: lectura con permiso de lectura de la cuenta; gestión e
  ingestión con escritura (owner/full_control). Vincular exige escritura en la
  cuenta de destino.
- Fuente sin vincular: solo su propietario; si el propietario ya no existe,
  los administradores de la familia.
- Los scopes de la credencial limitan (lectura no escribe). Por MCP, toda
  escritura (incluida la ingestión) es una propuesta que se aplica solo tras
  aprobarla en **Ajustes → Cambios pendientes**; el lote registra canal `mcp` y
  la conexión que la propuso.
- La evidencia contiene conceptos y cuentas de contrapartes: tiene la misma
  sensibilidad que los movimientos y viaja en el backup familiar, que no va
  cifrado con contraseña.

## Interfaz

Relay web: **Ajustes → Evidencia bancaria** gestiona las conexiones de Enable
Banking (credenciales, selección de banco, autorización SCA, asociación de una
cuenta bancaria a una cuenta existente de Relay, fecha inicial de descarga,
reautorización y desconexión) y las fuentes manuales CSV/JSON. Cada fuente abre
`/bank-evidence/:id` con el estado de conexión, última sincronización,
cobertura temporal, próxima caducidad del consentimiento, acciones de
sincronización/reautorización/desvinculación, filtros, paginación, detalle
(payload original, huella e integridad), procedencia de los lotes, importación
de archivos y gestión. El menú de una cuenta ofrece «Evidencia bancaria», que
abre su fuente o prepara la conexión para ella. Relay clásico no tiene interfaz
para esta capa.

Si una cuenta aparece en dos consentimientos, Relay reconoce coincidencias por
IBAN y moneda dentro de la familia. En la otra conexión muestra «Compartida»
y permite abrir la fuente que ya recibe las descargas, según los permisos del
usuario. En Ajustes se puede cambiar el nombre visible de la evidencia. Las
cuentas que se asocian por primera vez toman el nombre de la cuenta de Relay.

## Código y pruebas

Modelos en `app/models/bank_evidence/` (`Source`, `Batch`, `Record`, `Item`,
`Ingestion`, `EnableBankingFormat`); contrato compartido en
`Api::BankEvidenceOperations` y `Mcp::BankEvidenceCatalog`. Pruebas:
`test/models/bank_evidence/`, `test/controllers/api/v1/bank_evidence_operations_test.rb`,
el round-trip de `test/models/family/backup_test.rb` y
`web/src/app/{core,pages}/bank-evidence.spec.ts`.
