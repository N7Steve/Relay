# Relay para Android

Cliente nativo en Kotlin, Jetpack Compose y Material 3 para Android 8.0 (API 26)
o posterior, con los mismos temas que Relay web. No usa WebView. Sustituye
progresivamente al cliente Flutter de [`mobile/`](../mobile/README.md), que se
conserva durante la transición; ambas apps pueden convivir (`app.relay.android`
y `am.sure.mobile`).

## Funciones

- **Acceso** con email y contraseña, código de verificación si la cuenta tiene
  MFA y Service Token opcional de Cloudflare Access.
- **Resumen:** patrimonio neto y su evolución en 30 días, ingresos, gastos y
  saldo del mes en curso, gastos netos por categoría, cuentas (Activos y Deudas)
  y actividad reciente. Como en Relay web, la actividad reciente solo muestra
  ingresos y gastos reales (sin transferencias, valoraciones ni intereses del
  préstamo); una cuenta de hogar muestra «tu parte» (tu peso entre los miembros,
  lo que cuenta en tu patrimonio) y una hipoteca indica que no resta del
  patrimonio neto. Los totales de cada grupo suman tu parte de cada cuenta. Las
  cuentas archivadas no aparecen ni se ofrecen al registrar, como en la web. Se
  puede actualizar deslizando hacia abajo.
- **Movimientos:** selector de cuentas, búsqueda, paginación y logos de
  comercios. Cada tipo tiene su detalle: los gastos e ingresos muestran siempre
  cuenta, categoría, comercio y etiquetas, con notas y demás atributos en «Más
  información»; las valoraciones indican subida o bajada y solo admiten notas;
  aportaciones, retiradas y transferencias muestran origen y destino, sin
  comercio. Los gastos compartidos llevan el mismo icono que en la web y se
  marcan al editar. El botón «+» registra un gasto o ingreso en una cuenta
  corriente o tarjeta; un identificador de borrador evita duplicarlo al reintentar.
- **Informe:** ahorro, ingresos y gastos del mes con la rentabilidad de
  inversiones aparte, tendencia de seis meses, gasto acumulado frente al mes
  anterior y gasto o ingreso por categoría con subcategorías desplegables. Las
  cuentas de hogar nunca entran en tus ingresos, gastos ni ahorro personales;
  tu parte de sus gastos aparece aparte, en «Gastos del hogar», por categoría
  (`get_transactions_breakdown`).
- **Hogar:** pestaña que aparece solo si participas en una cuenta de hogar.
  Patrimonio conjunto de los miembros (sin hipotecas) con su evolución del
  último año, el fondo común acumulado de cada miembro (pendiente, al día o
  adelantado) con el gráfico mensual de aportaciones, y el mes de la cuenta
  elegida: gastos (con la hipoteca), aportaciones, compensaciones, miembros,
  gastos por categoría con la parte de cada uno, entradas pendientes de revisar
  (registrables, también las sugeridas), detalle de aportaciones (se pueden
  quitar) y la tarjeta de la hipoteca que paga la cuenta. Mismas operaciones que
  la web (`get_household_overview`, `get_household_report`, …).
- **Editar movimiento:** solo los campos que el servidor permite para ese
  movimiento (`editable_fields`, `locked_by` y `deletable` de
  `Transaction::EditPolicy`), con el mismo criterio que el panel de la web: una
  transferencia no se categoriza desde aquí, la cuota y los intereses de la
  hipoteca solo admiten notas y etiquetas, un movimiento confirmado desde la
  Agenda conserva nombre y fecha (solo admite corregir el importe), y una aportación al hogar conserva el
  nombre que le pone Relay. El detalle explica el motivo del bloqueo. Las
  opciones del hogar se guardan al momento: «Aportación al hogar» (y quién
  aporta; desmarcarla la descarta para siempre), «Ajuste del hogar» y «Reparto
  del hogar»; nunca en la cuota de la hipoteca.
- **Intereses del préstamo:** tipo propio, con el icono de porcentaje en color
  de aviso, como en la web; no cuentan como gasto (la cuota ya lo hace).
- **Préstamo:** no tiene pestaña; se abre con «Ver hipoteca» / «Ver préstamo»
  en la cuenta del préstamo o desde la tarjeta de la hipoteca en Hogar, y atrás
  vuelve allí. Mismas pestañas que la web (Resumen, Cuadro de amortización,
  Tipos de interés, Amortizaciones, Simulador y Contrato) y, con permiso de
  edición, la gestión del contrato. Las cifras las calcula el servidor
  (`/api/v1/loans/<id>`).
- **Cuenta:** logo bancario o personalizado, saldo y movimientos de una cuenta.
- **Ajustes:** tema, servidor, versión, búsqueda de actualizaciones, cierre de
  sesión (revoca los tokens en el servidor) y olvido local. Siempre es la última
  pestaña de la barra (Resumen, Movimientos, Informe, Hogar si participas en una
  cuenta de hogar, y Ajustes).
- **Temas:** Claro, Oscuro, Relay (predeterminado), Ilos, Grafito, Aurora, Ocaso
  y Malva, con los colores de `web/src/styles/themes.css`. La elección es de
  este móvil (preferencias no cifradas `relay-ui`) y se conserva al cerrar
  sesión; los nombres antiguos de la web (Laguna, Duna, Papel, Niebla) se leen
  como su sucesor.

## Conexión y seguridad

Introduce el **origen HTTPS** del servidor, por ejemplo `https://relay.ejemplo.com`,
sin `/api` ni rutas. HTTP se rechaza: no hay excepciones TLS.

La app usa la API móvil de Relay: `POST /api/v1/auth/login` (registra el
dispositivo, con `otp_code` si hay MFA), `/auth/refresh` y `/auth/logout`.
Los tokens OAuth duran 30 días y se renuevan solos; si el servidor rechaza la
renovación, la sesión caduca y se vuelve al acceso.

Con Cloudflare Access, crea un Service Token y una política **Service Auth** para
la aplicación de Relay. La app envía `CF-Access-Client-Id` y
`CF-Access-Client-Secret` en todas las peticiones, incluida la descarga de
actualizaciones, y solo al servidor configurado. Nunca sigue redirecciones: si
Access pide iniciar sesión, la app muestra el error en lugar de mandar
credenciales a otra página.

Los tokens, el Service Token y el último resumen se guardan juntos, cifrados con
AES-GCM y una clave no exportable de Android Keystore, fuera de las copias de
seguridad. Cerrar sesión los borra. Si la sesión caduca, se conservan el servidor
y el Service Token para volver a entrar. La contraseña nunca se guarda.

## Actualizaciones

La [publicación local](../docs/hosting/local-releases.md) incluye la APK firmada
dentro de la imagen del servidor. Cuando TrueNAS actualiza Relay, la app la
detecta al abrirse y cada 15 minutos en primer plano
(`GET /api/v1/android/updates/latest`). Tras confirmar, descarga
`/api/v1/android/updates/<versionCode>/apk` con la sesión. Comprueba el tamaño,
el SHA-256, el paquete, que la versión sea mayor y que la firma coincida con la
instalada. Después abre el instalador de Android, que pide confirmación. La
primera vez Android también pide permiso para instalar apps desde Relay.

Para la primera instalación, inicia sesión en Relay web desde el navegador del
móvil y abre `https://<tu-servidor>/android/relay.apk`. Solo la descargan
usuarios con sesión. También se puede instalar con `adb install` desde la
carpeta de publicación (`tmp/releases/<commit>/image-context/relay-android/relay.apk`).

## Compilar

Requisitos: JDK 17 y Android SDK (platform 36, build-tools 35). Desde `android/`:

```powershell
./gradlew.bat assembleDebug testDebugUnitTest lintDebug
```

`local.properties` (no versionado) indica `sdk.dir`. La versión de desarrollo es
`0.1.0-dev` (1); el script de publicación asigna `RELAY_ANDROID_VERSION_CODE` y
`RELAY_ANDROID_VERSION_NAME`. Sin las variables `RELAY_ANDROID_KEYSTORE`,
`RELAY_ANDROID_STORE_PASSWORD`, `RELAY_ANDROID_KEY_ALIAS` y
`RELAY_ANDROID_KEY_PASSWORD`, `assembleRelease` produce una APK sin firmar. Nunca
se firma con la clave debug.

## Estructura

```text
auth/     Almacenamiento cifrado con Android Keystore
data/     Modelos de la API, transporte HTTPS y repositorio de sesión
ui/       Tema, componentes y pantallas Compose
updates/  Consulta, descarga verificada e instalación asistida
```

Las pruebas JVM (`RelayRepositoryTest`, `AndroidReleaseTest`) usan un servidor
HTTPS de prueba. Cubren login, MFA, Service Token, renovación, caducidad,
redirecciones, paginación, cierre de sesión y validación del manifiesto.
