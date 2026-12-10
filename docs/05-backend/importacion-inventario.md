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
`@Roles('ADMIN', 'ADMIN_BODEGA')`, los mismos roles del registro manual de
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
| `numero_serie` | Equipos con serie | `^[A-Z0-9-]{4,30}$` (CU-28; opciones de mayúsculas y relleno con ceros en §2.2); no puede repetirse **dentro del archivo** (error). Si ya existe en el sistema la fila se **omite** (ver §2.1). Vacía en consumibles. |
| `cantidad` (encabezado `stock_total`) | Consumibles | **Stock total** en la bodega: entero ≥ 0. Se suma solo la diferencia con el stock actual (§2.1). El mismo consumible + bodega no puede repetirse en el archivo (error). En equipos con serie: vacía o 1. |
| `bodega` | Sí | Nombre o id de una bodega **activa** de la empresa. |
| `empresa` | No | Finet / Cable Mágico / 1 / 2. Vacía = la del usuario. Otra empresa es error (sc-121: no hay SUPERUSUARIO). |
| `mac_address` | No | `XX:XX:XX:XX:XX:XX` (`:` o `-`); única en el sistema (también si allá está con otro separador) y en el archivo. Solo equipos con serie. |
| `modelo`, `proveedor` | No | Máx. 80 caracteres. Solo equipos con serie. |
| `observaciones` | No | Máx. 300 caracteres (error si se pasa; no se recorta). Solo equipos con serie. |
| `fecha_adquisicion` | No | Se reconoce sola (sc-156): `AAAA-MM-DD`, `AAAA/MM/DD`, `DD/MM/AAAA`, `DD-MM-AAAA`, `DD.MM.AAAA`, años de 2 dígitos (hasta el año actual = 20xx), fecha con hora y fecha nativa de Excel. Siempre día antes que mes (`MM/DD` no se acepta). Fecha real (31/02 es error) y no futura. Garantía = fecha + `garantia_dias` del tipo (CU-38). |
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
- Si la unidad existente es de **otra empresa** solo se indica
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

### 2.2 Ajustes que elige el usuario (sc-156)

**Ninguna regla corrige datos por su cuenta.** Las únicas transformaciones son opcionales, el
usuario las marca antes de validar y se aplican igual a todas las filas:

- **Pasar números de serie a mayúsculas** (`serie_mayusculas`): `hwtc-1` → `HWTC-1`.
- **Rellenar series cortas con ceros a la izquierda** (`serie_rellenar_ceros`): las series de
  menos de 4 caracteres se completan hasta 4 (`X1` → `00X1`). La regla del registro manual no
  cambia. Si el relleno genera una serie repetida en el archivo es error; si ya existe en el
  sistema, la fila se omite (igual que cualquier serie).
- **Unificar la MAC** a `XX:XX:XX:XX:XX:XX` (`mac_unificar`).

Cuando una serie cambia, la vista previa muestra `Serie ajustada: "original" → "resultante"`.
Si una serie es inválida y una opción la arreglaría, el error indica qué opción marcar. Las
fechas no requieren opción: se reconocen solas (tabla anterior). Un `formato_fecha` enviado por
un cliente anterior se ignora.

### 2.3 Tipos de equipo y bodegas escritos de otra forma (sc-158)

Los nombres se comparan sin distinguir mayúsculas, tildes, signos ni espacios
(`bodega-finet central` = `Bodega Finet Central`): eso cuenta como exacto. Si no calza así,
se buscan parecidos (`coincidencia.ts`): sin palabras genéricas (`Bodega`, `Bdg`, `de`…),
todas las palabras contenidas en un solo nombre, o error de tipeo menor (distancia de edición
≤ 20 %). Los números deben coincidir exactos (`Bodega 2` nunca es `Bodega 3`). Cada valor
distinto de la planilla se resuelve una sola vez y aplica a todas sus filas; la vista previa
muestra `valor original → valor resuelto`.

`POST …/validar` y `…/confirmar` aceptan el campo `resoluciones` (JSON) con lo que decidió el
usuario, y la respuesta de validar trae `valores_a_resolver` (valor, filas, candidatos con
puntaje 0–100, resolución y origen `automatica`/`usuario`/`pendiente`) y `tipos_nuevos`.

**Tipos de equipo:**
- Parecido a uno del catálogo → se propone ese (el usuario puede cambiarlo).
- No existe → se propone **crearlo en el catálogo** con el nombre de la planilla. El usuario
  puede editar nombre, categoría, marca y modelo, o asignarlo a un tipo existente. Si sus filas
  traen serie se crea "con número de serie"; si traen stock total, como consumible por
  `Unidad`. Mezclar ambos es error. Se crea en la **misma transacción** de la importación, con
  `log_auditoria` `CREAR` sobre `tipo_equipo`. Marca y modelo quedan "Por definir" si no se
  indican.

**Bodegas** (no se crean desde la importación):
- Parecida a una existente → modal "No encontramos la bodega X. ¿Se refiere a Y?": asignar esas
  filas a la sugerida o dejarlas sin importar. Mientras no se decida, las filas quedan con error.
- Sin ninguna parecida → aviso: esas filas **no se importan** (quedan omitidas) y el resto de
  la planilla sí. Hay que crear la bodega en Bodegas o corregir la planilla.
- Solo se puede elegir entre las bodegas sugeridas de la empresa del usuario.

### 2.4 Resultado de la confirmación (sc-156)

`POST …/confirmar` devuelve, además del resumen, `data.importados`: una fila por registro que
entró (`fila`, `clase`, `id_unidad`, `numero_serie`, `tipo_equipo`, `modelo`, `bodega`, `estado`,
`fecha_adquisicion`, `mac_address`, `cantidad`, `unidad_medida`, `stock_anterior`,
`stock_resultante`). La pantalla lo muestra como **Inventario importado**: totales arriba,
búsqueda (serie, modelo, MAC), filtros por tipo y bodega, 25 filas por página dentro de un
contenedor con scroll y encabezado fijo (no rompe la pantalla con 2.000 filas) y enlace a la
ficha de cada unidad.

## 3. Emparejamiento de columnas y modelo de lenguaje

1. **Automático (determinista):** encabezados normalizados (sin tildes, minúsculas) contra una
   lista de alias por campo (`campos.ts`). Con la plantilla todo calza y no se consulta a nadie.
2. **Sugerencia con IA (opcional):** si quedan columnas y campos sin emparejar y existe
   una API key (`LLM_API_KEY` u `OPENROUTER_API_KEY`), se pide al modelo una sugerencia de
   columna → campo. La respuesta se valida: solo columnas que existen, sin repetir y campos
   conocidos; lo demás se descarta.
3. **Manual:** el usuario ve cada campo con su columna (marcada "Automática" o "Sugerida") y
   un ejemplo, y puede cambiar cualquiera antes de validar. Sin key, con error o timeout del
   servicio, la pantalla muestra un aviso y se empareja a mano.

**Qué se envía al proveedor:** la lista de campos del sistema (nombre, descripción, ejemplo
genérico), los **encabezados** de la planilla y como máximo **3 filas de muestra**, con cada
celda recortada a **40 caracteres**. Nada más. El modelo nunca produce ni modifica valores de
filas.

| Variable | Uso |
|----------|-----|
| `LLM_BASE_URL` | URL base de una API compatible con OpenAI `chat/completions` (por defecto `https://openrouter.ai/api/v1`). OpenCode Zen: `https://opencode.ai/inference/openai/v1`. Se le agrega `/chat/completions`. |
| `LLM_API_KEY` | Key del proveedor (`Authorization: Bearer`). Vacía = se usa `OPENROUTER_API_KEY`; ambas vacías = sin sugerencia (manual). Solo en variables de entorno. |
| `LLM_MODEL` | Modelo. Vacío = `OPENROUTER_MODEL` o `nvidia/nemotron-3.5-super-vl:free`. Los gratis de OpenRouter terminan en `:free` y pueden cambiar. |
| `LLM_TIMEOUT_MS` | Espera máxima. Vacío = `OPENROUTER_TIMEOUT_MS` o 30000. |

Errores del proveedor con mensaje propio: 404 (el modelo no existe → revisar `LLM_MODEL`),
429 (saturado o límite de uso), 401/403 (key rechazada). En todos los casos se empareja a mano.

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
reglas por fila (serie/MAC duplicadas, formatos, tipo, bodega, estado, cantidad, fechas en
todos los formatos aceptados (sc-156), relleno con ceros y duplicados generados por el relleno,
proveedor LLM configurable y avisos 404/429,
empresa propia y ajena), reimportación (series existentes omitidas con diferencias) y stock
total de consumibles (suma de diferencia, sin cambios, menor al actual, repetidos).
