# Backend — Importación masiva de inventario (sc-120)

**Carpeta:** `codigo/backend-inventario/src/importacion-inventario/`
**Story:** [sc-120](https://app.shortcut.com/doblepera/story/120)
**Pantalla:** `/unidades/importar` (botón "Importar planilla" en Unidades)

Permite cargar inventario desde una planilla **Excel (.xlsx)** o **CSV** (`,` o `;`, UTF-8 o
Latin-1). Cada fila es un ítem:

- tipo con `requiereSerialNumber = true` → una **unidad** nueva en `unidad_equipo`, estado `En bodega`;
- tipo con `requiereSerialNumber = false` → la columna `stock_total` es el **stock total** que debe
  haber en la bodega; se suma a `stock_consumible` **solo la diferencia** con el stock actual (nunca se resta).

Límites: 5 MB y 2.000 filas por archivo. Formato `.xls` (Excel 97) no se soporta: guardar como `.xlsx`.

## 1. Flujo y endpoints

Todos bajo `@UseGuards(AuthGuard('jwt'), CompanyIsolationGuard, RolesGuard)` con
`@Roles('ADMIN', 'SUPERUSUARIO', 'ADMIN_BODEGA')`, los mismos roles del registro manual de
unidades y consumibles (CU-31/CU-32). El archivo va en el campo multipart `archivo` (en memoria,
no se guarda en disco).

| Endpoint | Qué hace |
|----------|----------|
| `GET /api/inventario/importacion/plantilla?formato=xlsx\|csv` | Descarga la plantilla (solo encabezados). |
| `POST /api/inventario/importacion/analizar` | Lee la planilla y devuelve columnas, 5 filas de muestra, mapeo sugerido (`origen_mapeo`: `automatico` o `sugerido`), opciones y si la sugerencia por IA está configurada. |
| `POST /api/inventario/importacion/validar` | Con `mapeo` y `opciones` (JSON). Vista previa: cada fila con `errores`, `advertencias` y `datos`; `resumen`; `puede_confirmar`. |
| `POST /api/inventario/importacion/confirmar` | Repite la validación; si hay **una** fila con error responde 400 `IMPORTACION_CON_ERRORES` y no guarda nada (400 `NADA_QUE_IMPORTAR` si todas se omiten). Si todo es válido guarda las filas nuevas en **una sola transacción**. |

Validar y confirmar **vuelven a leer el archivo**: lo que se guarda sale de la planilla y del
mapeo que eligió el usuario, nunca de la IA ni del navegador.

Respuestas con el formato común `{ success, data, message }`.

## 2. Campos (plantilla)

| Campo | Obligatorio | Regla |
|-------|-------------|-------|
| `tipo_equipo` | Sí | Nombre (sin distinguir mayúsculas/tildes) o id de un tipo **activo** del catálogo de la empresa, con `requiereSerialNumber` definido. |
| `numero_serie` | Equipos con serie | `^[A-Z0-9-]{4,30}$` (CU-28); no puede repetirse **dentro del archivo** (error). Si ya existe en el sistema la fila se **omite** (ver §2.1). Vacía en consumibles. |
| `cantidad` (encabezado `stock_total`) | Consumibles | **Stock total** en la bodega: entero ≥ 0. Se suma solo la diferencia con el stock actual (§2.1). El mismo consumible + bodega no puede repetirse en el archivo (error). En equipos con serie: vacía o 1. |
| `bodega` | Sí | Nombre o id de una bodega **activa** de la empresa. |
| `empresa` | No | Finet / Cable Mágico / 1 / 2. Vacía = la del usuario. Solo `SUPERUSUARIO` puede importar en otra. |
| `mac_address` | No | `XX:XX:XX:XX:XX:XX` (`:` o `-`); única en el sistema (también si allá está con otro separador) y en el archivo. Solo equipos con serie. |
| `modelo`, `proveedor` | No | Máx. 80 caracteres. Solo equipos con serie. |
| `observaciones` | No | Máx. 300 caracteres (error si se pasa; no se recorta). Solo equipos con serie. |
| `fecha_adquisicion` | No | `AAAA-MM-DD` o `DD/MM/AAAA` (o el formato elegido); fecha real y no futura. Garantía = fecha + `garantia_dias` del tipo (CU-38). |
| `estado` | No | Solo `En bodega`: todo ingreso parte en ese estado. |

En consumibles, `modelo`/`proveedor`/`observaciones`/`fecha_adquisicion` no tienen dónde
guardarse: la fila queda válida con una **advertencia** visible en la vista previa.

### 2.1 Reimportar un archivo actualizado

Para que al volver a subir una planilla actualizada **solo se agreguen los equipos nuevos**:

- Si la serie de una fila **ya existe** en el sistema, la fila no es error: aparece en la vista
  previa como **"Ya existe, se omite"** (con su estado actual) y **no se guarda ni modifica nada**
  de esa unidad.
- Si los datos de la planilla no calzan con lo registrado (tipo, bodega, empresa, MAC, fecha,
  modelo, proveedor, observaciones, estado) se muestra cada **diferencia** como aviso. Los
  problemas de formato de una fila omitida también se muestran como aviso (no bloquean).
- Si la unidad existente es de **otra empresa** (y el usuario no es Superusuario) solo se indica
  "Ya existe en el sistema; se omite", sin mostrar sus datos.
- Una serie repetida **dentro del mismo archivo** sigue siendo error.
- **Consumibles:** la planilla indica el **stock total**. Se suma solo `stock_total − stock actual`:
  - diferencia > 0 → se suma (la vista previa muestra `actual → total` y lo que se suma);
  - diferencia = 0 → la fila se omite ("Sin cambios");
  - planilla con **menos** que el stock actual → **no se resta nada**; la fila se omite con aviso
    (el stock puede haberse consumido).
  Al confirmar se vuelve a leer el stock con bloqueo: si cambió desde la vista previa se aborta
  todo (409) y hay que volver a validar.
- Si no queda nada que guardar (todo omitido) no hay nada que confirmar (`NADA_QUE_IMPORTAR`).

**Ninguna regla corrige datos.** Las únicas transformaciones son opcionales, las elige el
usuario y se aplican igual a todas las filas: pasar series a mayúsculas, unificar la MAC a
`XX:XX:XX:XX:XX:XX`, y el formato de fecha con que se leen las fechas.

## 3. Emparejamiento de columnas y OpenRouter

1. **Automático (determinista):** encabezados normalizados (sin tildes, minúsculas) contra una
   lista de alias por campo (`campos.ts`). Con la plantilla todo calza y no se consulta a nadie.
2. **Sugerencia con IA (opcional):** si quedan columnas y campos sin emparejar y existe
   `OPENROUTER_API_KEY`, se pide a un modelo de OpenRouter una sugerencia de columna → campo (y
   formato de fecha). La respuesta se valida: solo columnas que existen, sin repetir y campos
   conocidos; lo demás se descarta.
3. **Manual:** el usuario ve cada campo con su columna (marcada "Automática" o "Sugerida") y
   un ejemplo, y puede cambiar cualquiera antes de validar. Sin key, con error o timeout del
   servicio, la pantalla muestra un aviso y se empareja a mano.

**Qué se envía a OpenRouter:** la lista de campos del sistema (nombre, descripción, ejemplo
genérico), los **encabezados** de la planilla y como máximo **3 filas de muestra**, con cada
celda recortada a **40 caracteres**. Nada más. El modelo nunca produce ni modifica valores de
filas.

| Variable | Uso |
|----------|-----|
| `OPENROUTER_API_KEY` | Key de OpenRouter. Vacía = sin sugerencia (manual). Solo en variables de entorno. |
| `OPENROUTER_MODEL` | Modelo (por defecto `meta-llama/llama-3.3-70b-instruct:free`). Los modelos gratis de OpenRouter terminan en `:free` y pueden cambiar. |
| `OPENROUTER_TIMEOUT_MS` | Espera máxima (por defecto 20000). |

## 4. Qué se guarda al confirmar (transacción única)

Por cada unidad: `unidad_equipo` (`En bodega`, garantía calculada), `historial_estado_equipo`
(→ `En bodega`, motivo "Importación masiva desde planilla … (fila N)"), `movimiento_inventario`
(`IMPORTACION_MASIVA`, cantidad 1) y `log_auditoria` `CREAR` sobre `unidad_equipo`.

Por cada fila de consumible con diferencia > 0: `stock_consumible` (bloqueo `FOR UPDATE`, se crea
si no existe y se suma la diferencia), `movimiento_inventario` (`IMPORTACION_MASIVA`, la diferencia)
y `log_auditoria` `ACTUALIZAR` sobre `stock_consumible` con la cantidad anterior, la nueva y el
stock total de la planilla.

Además, un `log_auditoria` `IMPORTAR_INVENTARIO` con el archivo, totales, mapeo y opciones.
Si cualquier inserción falla (p. ej. otro usuario registró la misma serie entre la vista previa
y la confirmación → 409), se hace rollback y no queda nada guardado.

## 5. Pruebas

`importacion-inventario.spec.ts` (datos ficticios): lectura de CSV (comillas, `;`, BOM,
Latin-1) y XLSX (fechas, números), mapeo automático, validación del mapeo, respuesta del modelo
(columnas inexistentes/repetidas), qué se envía al modelo, fallos del servicio, y todas las
reglas por fila (serie/MAC duplicadas, formatos, tipo, bodega, estado, cantidad, fechas,
empresa y superusuario), reimportación (series existentes omitidas con diferencias) y stock
total de consumibles (suma de diferencia, sin cambios, menor al actual, repetidos).
