# Backend — Trabajadores de la empresa (sc-119)

**Carpeta:** `codigo/backend-inventario/src/trabajadores/`
**Story:** [sc-119](https://app.shortcut.com/doblepera/story/119)
**Flag:** `trabajadores` (sc-118, `docs/05-backend/feature-flags.md`). Parte **apagado** en ambas empresas.

Permite entregar equipos y consumibles de bodega a **trabajadores de la propia empresa** (Finet o
Cable Mágico) que no son técnicos de terreno ni clientes, y dejar constancia de dónde está cada
equipo.

## 1. Decisiones

| Tema | Decisión |
|------|----------|
| Dónde viven los trabajadores | Tabla propia de Inventario `trabajador_empresa`. **No** se escribe en tablas de Terreno/CRM. |
| Datos que se piden | Los mismos del alta de cliente de G3 (CU-65): RUT `XXXXXXXX-X` con dígito verificador y único por empresa, nombre (2–80), dirección principal (5–100), comuna (opcional), teléfono (8–15 dígitos) y correo (opcional). El RUT no se edita (igual que CU-66). |
| Marca de trabajador | Columna `tipo` = `'Trabajador de la empresa'` (en el cliente es Hogar/Empresa) + `id_empresa`. |
| Estado nuevo de la unidad | **`Asignado a trabajador`** (21 caracteres, cabe en VARCHAR(30)). Constante `ESTADO_ASIGNADO_TRABAJADOR` en `trabajadores.constants.ts`; en el frontend `EstadoUnidad`. |
| Transiciones | `En bodega → Asignado a trabajador` (solo por `POST /trabajadores/:id/equipos`, que exige el trabajador; el cambio de estado genérico lo rechaza con un mensaje que indica usar "Asignar a trabajador"). `Asignado a trabajador → En bodega` (por `POST /trabajadores/equipos/:id/devolver` con bodega de destino, o por el cambio genérico) y `→ En revisión` (cambio genérico con diagnóstico, CU-40), por analogía con `Asignado a técnico`. Al salir del estado se limpia `id_trabajador_asignado`. |
| Consumibles | Por cantidad (> 0, hasta 2 decimales). Entregar descuenta `stock_consumible` de la bodega elegida (mismo mensaje de stock insuficiente que CU-62) y suma al saldo `inventario_trabajador`. Devolver resta del saldo (no más de lo que tiene) y repone (o crea) el stock de la bodega elegida. |
| Aislamiento | Todo opera en la empresa del token (`CompanyIsolationGuard`). Unidades, bodegas y trabajadores de otra empresa se rechazan. |
| Flag | `@Feature('trabajadores')` en el controlador + chequeo en el servicio con el flag **de la empresa en que se opera** (así el SUPERUSUARIO no opera en una empresa con el módulo apagado). |
| Desactivar trabajador | `PATCH /trabajadores/:id { activo: false }`. Se rechaza (409) si tiene equipos o consumibles asignados. A un trabajador inactivo no se le entrega nada. |

## 2. Endpoints

Todos con `AuthGuard('jwt')`, `CompanyIsolationGuard`, `RolesGuard` (`ADMIN`, `SUPERUSUARIO`,
`ADMIN_BODEGA`, declarado en cada método) y `FeatureGuard`.

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/trabajadores?buscar=&incluir_inactivos=true` | Listado con `equipos_asignados` y `consumibles_asignados`. |
| GET | `/api/trabajadores/:id` | Ficha + `equipos` (con fecha de asignación) + `consumibles` (saldo > 0). |
| POST | `/api/trabajadores` | Alta. 400 con `errores` por campo; 409 si el RUT ya existe en la empresa. |
| PATCH | `/api/trabajadores/:id` | Edita datos (no el RUT) y `activo`. |
| POST | `/api/trabajadores/:id/equipos` | `{ ids_unidades: number[] (1–50), observacion? }`. Todo o nada: si alguna unidad no está `En bodega` o es de otra empresa, 400 con la lista de errores. |
| POST | `/api/trabajadores/equipos/:idUnidad/devolver` | `{ id_bodega_destino, ubicacion_fisica? (≤60), observacion? (≤300) }` → `En bodega`. |
| POST | `/api/trabajadores/:id/consumibles` | `{ id_bodega, id_tipo_equipo, cantidad, observacion? }`. |
| POST | `/api/trabajadores/:id/consumibles/devolver` | Igual; la bodega es la que recibe. |

## 3. Qué se registra

| Operación | `historial_estado_equipo` | `movimiento_inventario` | `log_auditoria` |
|-----------|---------------------------|-------------------------|-----------------|
| Alta / edición / desactivación | — | — | `CREAR` / `ACTUALIZAR` / `DESACTIVAR` sobre `trabajador_empresa` |
| Asignar equipo | `En bodega → Asignado a trabajador` (motivo con nombre y RUT) | `ASIGNACION_TRABAJADOR`, bodega de origen, `referencia_id` = trabajador | `CAMBIAR_ESTADO` (antes: estado, bodega, ubicación; después: estado y trabajador) |
| Recibir equipo | `Asignado a trabajador → En bodega` | `DEVOLUCION_TRABAJADOR`, bodega de destino | `CAMBIAR_ESTADO` |
| Entregar consumible | — | `ASIGNACION_TRABAJADOR` con cantidad | `ASIGNAR_CONSUMIBLE_TRABAJADOR` (saldo y stock antes/después) |
| Devolver consumible | — | `DEVOLUCION_TRABAJADOR` con cantidad | `DEVOLVER_CONSUMIBLE_TRABAJADOR` |

Cada operación corre en una transacción; las filas de unidad y stock se bloquean
(`pessimistic_write`) y el saldo del trabajador se suma con un `INSERT … ON CONFLICT` atómico.

## 4. Ficha de la unidad (CU-33 / CU-48)

`GET /api/unidades/:id/ficha` devuelve, para una unidad `Asignado a trabajador`,
`ubicacion_externa = { tipo: 'TRABAJADOR', datos: { id_trabajador, nombre_completo, rut, telefono,
email, direccion, comuna, tipo }, campos_faltantes }`. El frontend lo muestra en la misma sección
"Ubicación externa" donde aparecen técnico, cliente o préstamo externo.

## 5. Esquema

Ver `docs/03-base-de-datos.md` § sc-119. Cambios solo aditivos en `scripts/migrar.ts` y
`database/init.sql`: tablas `trabajador_empresa` e `inventario_trabajador` y columna
`unidad_equipo.id_trabajador_asignado`.

## 6. Fuera de alcance

- Reportes de stock (CU-85) y desglose por bodega: una unidad `Asignado a trabajador` no tiene
  bodega actual, así que no suma en ninguna bodega (igual que `Asignado a técnico` en el reporte).
- Registrar el consumo (gasto) de consumibles del trabajador: hoy solo se entregan y devuelven.

## 7. Activación

1. **Avisar a Terreno (G3) y CRM (G8)**: aparece el valor `Asignado a trabajador` en
   `unidad_equipo.estado`, que ellos también leen.
2. Correr la migración (`npm run migrar`; en la VPS corre sola al iniciar el backend).
3. `FEATURE_TRABAJADORES_EMPRESA_<ID>=true` en `codigo/.env` de la VPS y reiniciar el backend.

## 8. Pruebas

`src/trabajadores/trabajadores.spec.ts` (22 pruebas): validación de datos (RUT, teléfono,
errores por campo, cantidad), máquina de estados, bloqueo del cambio genérico, limpieza del
trabajador al pasar a revisión, ubicación externa en la ficha, metadata de flag y roles por
endpoint, flag apagado (también para SUPERUSUARIO), asignación y devolución de equipos y
consumibles, stock insuficiente, tipos serializados y saldo insuficiente.
