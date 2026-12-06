# Casos de uso — Estado de implementación (CU-01 a CU-47, CU-78 a CU-84)

> **Contexto:** el proyecto tiene **96 casos de uso totales**. En el **Incremento 1** se implementaron
> **46** (CU-01 a CU-46), superando el 30% mínimo exigido por la rúbrica. Los restantes (50) se
> implementarán en incrementos siguientes siguiendo el flujo de `01-flujo-de-trabajo.md`.
>
> **La fuente de información de los CUs** es el archivo `docs/casos-de-uso.json` (solo lectura).
> Cada CU se trabaja con sus restricciones/excepciones. El estado de avance de los 96 CUs se
> sigue en `docs/08-roadmap.md`.

## 1. Dónde vive la evidencia de cada CU implementado

| Recurso | Ruta | Contenido |
|---------|------|-----------|
| Especificación de flujos | `diagramas/diagramas-secuencia/CUXX/*.puml` (+ PNG) | Flujo normal + excepciones con endpoints, servicios, SQL y códigos HTTP. **La fuente técnica de verdad.** |
| Evidencia visual | `Casos de uso/CU-XX/Correcto*.png` y `Excepcion*.png` | Capturas de pantalla de cada flujo funcionando. |
| Código | `codigo/` (backend + frontend) | Implementación real (ver mapa por módulo abajo). |

## 2. Mapa CU → Módulos (backend) y Páginas (frontend)

| CU | Nombre (resumen) | Backend (módulo) | Frontend (ruta) |
|----|------------------|------------------|-----------------|
| 01 | Iniciar sesión (con bloqueo por intentos) | `auth` | `/login` |
| 02 | Autenticación JWT | `auth` (JwtStrategy/guards) | `+layout`, `stores/auth` |
| 03 | Autorización por rol | `auth` (RolesGuard) | `Sidebar`, acciones por rol |
| 04 | Crear usuario | `usuarios` | `/usuarios` |
| 05 | Listar/filtrar usuarios | `usuarios` | `/usuarios` |
| 06 | Editar usuario (roles/empresa) | `usuarios`, `companies` | `/usuarios/[id]` |
| 07 | Desactivar usuario | `usuarios` | `/usuarios`, `/usuarios/[id]` |
| 08 | Ver log de auditoría | `auditoria` | `/auditoria` |
| 09 | Filtrar auditoría | `auditoria` | `/auditoria` |
| 10 | Cambio/restablecimiento de contraseña | `auth` | `/login`, `/usuarios/[id]` |
| 11 | Cierre de sesión manual | `auth` | `+layout`, `Sidebar` |
| 12 | Cierre por inactividad | `auth` | `+layout` |
| 13 | Contexto de empresa (multiempresa) | `auth`, guards | `+layout`, `stores/auth` |
| 14 | Empresa sin asignación (restricción) | `auth` (login), `CompanyIsolationGuard` | — |
| 15 | Dashboard consolidado (sc-126: ambas empresas solo para ADMIN listados en `DASHBOARD_CONSOLIDADO_USUARIOS`; el resto, su empresa) | `companies` | `/dashboard` |
| 16 | Mi dashboard por empresa | `companies` | `/dashboard` |
| 17 | Crear registro con aislamiento de empresa | `inventario` (`CompanyIsolationGuard`) | `/catalogo` |
| 18 | Editar registro con aislamiento de empresa | `inventario` (`CompanyIsolationGuard`) | `/catalogo/[id]` |
| 19 | Eliminar/desactivar registro con aislamiento | `inventario` (`CompanyIsolationGuard`) | `/catalogo` |
| 20 | Solicitar transferencia + notificación | `transferencias`, `companies`, `bodegas` | `/transferencias`, `Header` (campana) |
| 21 | Aprobar transferencia + detalle | `transferencias` | `/transferencias` |
| 22 | Rechazar transferencia (motivo obligatorio) | `transferencias` | `/transferencias` |
| 23 | Listar/filtrar transferencias | `transferencias` | `/transferencias` |
| 24 | Crear tipo de equipo en catálogo | `inventario/catalog` | `/catalogo` |
| 25 | Consultar catálogo | `inventario/catalog` | `/catalogo` |
| 26 | Editar tipo de equipo | `inventario/catalog` | `/catalogo/[id]` |
| 27 | Desactivar/eliminar tipo (físico) | `inventario/catalog` | `/catalogo` |
| 28 | Registro de unidades/consumibles | `inventario/catalog` + `units` | `/unidades` |
| 29 | Adjuntar ficha técnica (PDF) | `inventario/catalog` | `/catalogo/[id]` |
| 30 | Descargar ficha técnica | `inventario/catalog` | `/catalogo`, `/catalogo/[id]` |
| 31 | Ingreso de consumibles por cantidad | `inventario/units` | `/unidades` |
| 32 | Registrar unidad individualizada | `inventario/units` | `/unidades` |
| 33 | Ver ficha de unidad | `inventario/units` | `/unidades/[id]` |
| 34 | Editar datos de unidad | `inventario/units` | `/unidades/[id]` |
| 35 | Cambio de estado (máquina de transiciones) | `inventario/units` | `/unidades/[id]` |
| 36 | Historial de estados + observaciones | `inventario/units` | `/unidades/[id]` |
| 37 | Historial con usuario/empresa | `inventario/units` | `/unidades/[id]` |
| 38 | Garantía (fecha de vencimiento) | `inventario/units` | `/unidades/[id]` |
| 39 | Alerta de garantía | `inventario/units` | `/unidades/[id]` |
| 40 | Diagnóstico técnico (En revisión) | `inventario/units` | `/unidades/[id]` |
| 41 | Crear bodega | `bodegas` | `/bodegas` |
| 42 | Editar bodega | `bodegas` | `/bodegas/[id]` |
| 43 | Desactivar bodega (última activa) | `bodegas` | `/bodegas` |
| 44 | Listado de bodegas con stock | `bodegas` | `/bodegas` |
| 45 | Stock por tipo/estado/unidad de medida | `bodegas` | `/bodegas/[id]` |
| 46 | Umbral mínimo de stock + alertas | `bodegas`, `companies` | `/bodegas/[id]`, `/dashboard`, `Header` |
| 47 | Ubicación física al ingresar/reingresar a bodega | `inventario/units` | `/unidades/[id]` |
| 48 | Consultar ubicación externa (técnico/cliente/préstamo) | `inventario/units`, `usuarios`, `prestamos`, `integraciones` (G3) | `/unidades/[id]` |
| 49 | Crear proveedor (CU-49) | `proveedores` | `/proveedores` |
| 50 | Editar proveedor (CU-50) | `proveedores` | `/proveedores` |
| 51 | Consultar listado de proveedores (CU-51) | `proveedores` | `/proveedores` |
| 52 | Registrar orden de ingreso desde proveedor (CU-52) | `ordenes-ingreso` | `/ordenes-ingreso` |
| 53 | Consultar órdenes de ingreso con filtros y detalle (CU-53) | `ordenes-ingreso` | `/ordenes-ingreso`, `/ordenes-ingreso/[id]` |
| 54 | Registrar recepción total o parcial de orden de ingreso (CU-54) | `ordenes-ingreso` | `/ordenes-ingreso/[id]` |
| 55 | Ingresar números de serie en recepción de equipos (CU-55) | `ordenes-ingreso`, `inventario` | `/ordenes-ingreso/[id]` |
| 56 | Registrar fecha de adquisición real en recepción (CU-56) | `ordenes-ingreso`, `inventario` | `/ordenes-ingreso/[id]`, `/unidades/[id]` |
| 57 | Salida de bodega a técnico (mixta, atómica) | `salidas` | `/salidas` |
| 58 | Inventario personal del técnico (consulta) | `salidas` | `/salidas` (sección) |
| 59 | Validación de NS en salida (en vivo + transacción) | `salidas`, `inventario/units` | `/salidas` |
| 60 | Salida de consumibles a técnico | `salidas` | `/salidas` |
| 61 | Vista móvil de trabajos e inventario del técnico | `salidas` (jornada), `integraciones` (G3) | `/jornada` |
| 62 | Validación de stock con bloqueo de fila | `salidas` | `/salidas` (banner) |
| 64 | Acciones atómicas del cierre de instalación (estado + cliente/dirección + materiales + SRV) | `integraciones` (webhook G3), `salidas`, `inventario` | `/unidades/[id]` (ficha) |
| 68 | Verificación de saldo de consumibles en cierre (pre-check + transacción) | `integraciones` (webhook G3), `salidas` (`InventarioPersonalService`) | `/unidades/[id]` (sin UI propia; el cierre llega por webhook) |
| 71 | Registrando devolución de equipo desde cliente (Instalado en cliente → En revisión) | `inventario/units`, `integraciones` (lectura de `integracion_cierre`) | `/unidades/devolucion` |
| 72 | Registrando resultado de revisión (Operativo/Reparación externa/Baja) | `inventario/units` | `/unidades/[id]` |
| 73 | Mostrando información de equipo en devolución (garantía, últimos 5 cambios, cliente, campos no registrados) | `inventario/units`, `integraciones` (lectura de `integracion_cierre`) | `/unidades/devolucion` |
| 74 | Reacondicionando equipo operativo desde revisión a bodega | `inventario/units` | `/unidades/[id]` |
| 75 | Enviando equipo a reparación externa | `inventario/units` | `/unidades/[id]` |
| 76 | Reingresando equipo desde reparación externa | `inventario/units` | `/unidades/[id]` |
| 77 | Consultando listado de equipos en revisión | `inventario/units` | `/unidades/en-revision` |
| 85 | Reporte de stock actual | `reportes`, `bodegas`, `inventario`, `auditoria` | `/reportes/stock` |
| 86 | Reporte de movimientos de inventario | `reportes`, `transferencias` | `/reportes` |
| 87 | Reporte de equipos instalados por cliente | `reportes`, `inventario`, `auditoria` | `/reportes` (pestaña Equipos por cliente) |
| 88 | Reporte de garantías | `reportes`, `inventario`, `auditoria` | `/reportes` (pestaña Garantías) |
| 89 | Reporte de inventario actual de técnicos | `reportes`, `salidas`, `inventario`, `auditoria` | `/reportes` (pestaña Inventario de técnicos) |
| 90 | Reporte de productividad de técnicos | `reportes`, `integraciones`, `auditoria` | `/reportes` (pestaña Productividad) |
| 91 | Reporte de consumo de consumibles | `reportes`, `salidas`, `auditoria` | `/reportes` (pestaña Consumo de consumibles) |
| 92 | Exportando reporte a Excel | `reportes`, `auditoria` | `/reportes/stock`, `/reportes` (botón Exportar → Excel en cada reporte) |
| 94 | Alertas activas en el dashboard (stock bajo umbral, garantía con defecto, préstamo vencido, revisión prolongada) | `alertas` (reutiliza `companies`, `inventario/units`, `prestamos`) | `/dashboard` (sección Alertas activas) |
| 95 | Aviso de garantía vigente al registrar Dado de baja / En revisión (Continuar sin garantía / Cancelar) | `inventario/units` (`aviso-garantia.ts`), `bajas`, `prestamos`, `auditoria` | `/unidades/[id]`, `/unidades/devolucion`, `/prestamos` |
| 96 | Notificaciones visuales en la campana (préstamo vencido + stock bajo umbral, persistidas y marcables como leídas) | `notificaciones` (reutiliza `companies`, `prestamos`, `alertas`) | `Header` (campana, sección "Notificaciones del sistema") |
| 97 | Toma de inventario físico y ajuste de diferencias (RF-71, Incremento 4) | `tomas-inventario` | `/tomas-inventario`, `/tomas-inventario/[id]` |
| 98 | Desactivando proveedor (RF-72, Incremento 4): desactivar/reactivar, sin órdenes de ingreso pendientes | `proveedores`, `ordenes-ingreso`, `auditoria` | `/proveedores` |
| 99 | Generando acta de toma de inventario en PDF (RF-73, Incremento 4) | `tomas-inventario` (reutiliza `reportes/pdf-reporte`), `auditoria` | `/tomas-inventario/[id]` (Descargar acta PDF) |
| 78 | Baja definitiva de equipo (directa o por solicitud del técnico) | `bajas`, `inventario/units`, `companies` | `/unidades/[id]`, `/bajas`, `Header` (campana) |
| 79 | Acciones automáticas posteriores a la baja (exclusión del inventario activo) | `inventario/units`, `bodegas`, `companies` | `/dashboard`, `/bodegas`, `/unidades` (sin UI propia) |
| 80 | Donación de equipos dados de baja + resumen en PDF | `donaciones` | `/bajas` (pestaña Donaciones) |
| 81 | Préstamo externo de equipos y consumibles (PE-XXXXX) | `prestamos`, `inventario/units`, `bodegas` | `/prestamos` |
| 82 | Retorno total o parcial de préstamo externo | `prestamos`, `inventario/units`, `bodegas` | `/prestamos` |
| 83 | Tabla de préstamos externos activos (días restantes, filtros) | `prestamos` | `/prestamos` |
| 84 | Trazabilidad de la devolución (validaciones del retorno) | `prestamos` | `/prestamos` (errores por ítem en el modal) |
| 69 | Cierre de trabajo de reparación desde el cierre de OT de G3 (retiro, reemplazo y consumibles) | `integraciones`, `inventario/units`, `salidas`, `auditoria` | `/unidades/[id]` (sección Cierres de reparación) |
| 70 | Tipo de trabajo codificado (T-01..T-10) que precompleta el cierre | `integraciones` (`cierres-trabajo`), `auditoria` | `/jornada` (panel Preparar cierre) |
| 93 | Exportación a PDF del reporte visible (encabezado corporativo, tabla y auditoría) | `reportes` (`exportacion`), `auditoria` | `/reportes` y `/reportes/stock` (botón Exportar a PDF) |

## 3. Diagramas disponibles (referencia para CUs pendientes)

| Diagrama | Ruta |
|----------|------|
| Árbol de navegación (UI) | `diagramas/arbol-navegacion/arbol-navegacion.png` |
| Clases backend | `diagramas/diagrama-clases/diagrama-clases-backend.svg` (+ README) |
| Componentes | `diagramas/diagrama-componentes/diagrama-componentes-v2.png` |
| Despliegue | `diagramas/diagrama-despliegue/diagrama-despliegue.png` |
| MER (Chen) | `diagramas/diagrama_mere/mere-chen.png` |
| Modelo físico BDD | `diagramas/diagrama_modelo_fisico/modelo_bdd.png` |
| Secuencia por CU | `diagramas/diagramas-secuencia/CU01/ … CU46/` (puml + png) |

## 4. Formato de los diagramas de secuencia (PlantUML)

Convenciones constantes en todos los `.puml`:
- `title`: `CU-XX — Nombre (flujo normal)` o `(excepción: descripcion)`.
- Participantes: actor `Usuario`, `V_*` (vista SvelteKit), `C_*` (controlador/servicio NestJS),
  `C_TypeORM` y la **tabla de BD** como participante.
- Cada mensaje incluye detalle técnico real: endpoint HTTP, método del servicio, SQL aproximado y
  código de estado HTTP.
- Skin estándar: `skinparam style strictuml`, `monochrome true`, `shadowing false`,
  `sequenceMessageAlign center`, `hide footbox`.

Referencias de ejemplo:
- `diagramas/diagramas-secuencia/CU01/CU01-normal.puml`
- `diagramas/diagramas-secuencia/CU24/CU24-exc-nombre-duplicado.puml`
- `diagramas/diagramas-secuencia/CU32/CU32-exc-serie-invalida.puml`

## 5. Cómo actualizar este documento al implementar un CU nuevo

Al terminar un CU nuevo (p. ej. CU-47):
1. Agrega una fila a la tabla del punto 2 (módulo backend + ruta frontend).
2. Agrega los diagramas de secuencia en `diagramas/diagramas-secuencia/CU47/`
   (flujo normal + excepciones) y las capturas en `Casos de uso/CU-47/`.
3. Si el CU toca un módulo existente, actualiza el doc del módulo en `docs/05-backend/`
   o `docs/04-frontend/` (endpoints, entidades, reglas nuevas).
