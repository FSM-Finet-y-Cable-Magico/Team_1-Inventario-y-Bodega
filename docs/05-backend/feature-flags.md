# Backend — Feature flags por empresa (sc-118)

**Carpeta:** `codigo/backend-inventario/src/feature-flags/`
**Story:** [sc-118](https://app.shortcut.com/doblepera/story/118)

Permite activar o desactivar módulos completos **por empresa** (Finet = 1, Cable Mágico = 2,
según la constante `EMPRESAS` de `src/companies/companies.service.ts`). No hay pantalla de
administración: los valores se cambian en el código o por variables de entorno.

## 1. Flags disponibles

| Flag | Módulo | Finet (1) | Cable Mágico (2) |
|------|--------|-----------|------------------|
| `usuarios` | Panel de gestión de usuarios (`/usuarios`, `/usuarios/[id]`) | desactivado | desactivado |
| `jornada` | Vista del técnico de terreno (`/jornada`, módulo Terreno) | desactivado | desactivado |
| `trabajadores` | Trabajadores de la empresa y asignación de equipos/consumibles (`/trabajadores`, sc-119, ver `trabajadores.md`) | desactivado | desactivado |

## 2. Cómo cambiar un flag

**a) En el código** — `src/feature-flags/feature-flags.config.ts`:

```ts
export const FLAGS_POR_EMPRESA: Record<number, FeatureFlags> = {
  1: { usuarios: false, jornada: false, trabajadores: false }, // Finet
  2: { usuarios: false, jornada: false, trabajadores: false }, // Cable Mágico
};
```

`FLAGS_POR_DEFECTO` se usa para una empresa sin entrada (p. ej. una empresa nueva).

**b) Por variable de entorno** (gana sobre el archivo; no requiere tocar código):

```
FEATURE_<FLAG>_EMPRESA_<ID>=true|false
```

| Variable | Efecto |
|----------|--------|
| `FEATURE_USUARIOS_EMPRESA_1` | Panel de usuarios para Finet |
| `FEATURE_USUARIOS_EMPRESA_2` | Panel de usuarios para Cable Mágico |
| `FEATURE_JORNADA_EMPRESA_1` | Mi jornada para Finet |
| `FEATURE_JORNADA_EMPRESA_2` | Mi jornada para Cable Mágico |
| `FEATURE_TRABAJADORES_EMPRESA_1` | Trabajadores de la empresa para Finet |
| `FEATURE_TRABAJADORES_EMPRESA_2` | Trabajadores de la empresa para Cable Mágico |

Valores aceptados: `true`/`1` o `false`/`0`. Vacía o con otro valor → se ignora y rige el archivo.
El backend lee los flags en cada petición, pero las variables de entorno solo cambian al
reiniciar el contenedor. Se definen en `codigo/.env` (ver `.env.example`; en la VPS, `vps.env.example`).

**sc-126:** con el mismo esquema (archivo + variable de entorno) se define quién ve el dashboard
consolidado de ambas empresas: `DASHBOARD_CONSOLIDADO_USUARIOS` (ver `auditoria-companies.md`).
No es un flag por empresa sino una lista de `nombre_usuario`.

**Sumar un flag nuevo:** agregarlo a `FEATURES` y `NOMBRE_FEATURE`, darle valor en
`FLAGS_POR_EMPRESA` y `FLAGS_POR_DEFECTO`, marcar los endpoints con `@Feature('<flag>')`, y en el
frontend agregar el tipo (`FeatureName`) y la ruta en `RUTAS_CON_FEATURE`
(`src/lib/stores/feature-flags.ts`).

## 3. Piezas

| Pieza | Descripción |
|-------|-------------|
| `FeatureFlagsService` | Resuelve los flags: variable de entorno > archivo de configuración. `flagsDeEmpresa(id)`, `flagsParaActor(user)`, `estaActivo(flag, user)`. |
| `@Feature('<flag>')` | Decorador reutilizable (metadata + `FeatureGuard`). Se pone en el método (o en la clase), junto a `AuthGuard('jwt')` de la clase. |
| `FeatureGuard` | Si el flag está apagado responde **403** con `{ success: false, codigo: 'MODULO_DESACTIVADO', feature, message }`. |
| `FeatureFlagsModule` | `@Global`: cualquier módulo puede usar `@Feature` sin importarlo. |
| `GET /api/feature-flags` | JWT, cualquier rol. Responde `{ success: true, data: { id_empresa, flags: { usuarios, jornada, trabajadores } }, message }`. |

## 4. Empresa del actor

Cada usuario usa los flags de la empresa de su token (`id_empresa`). Desde sc-121 ya no existe
el SUPERUSUARIO que operaba sobre ambas empresas, así que no hay caso especial.

## 5. Endpoints bloqueados y no bloqueados

### Flag `usuarios`

| Endpoint | ¿Bloqueado? | Motivo |
|----------|-------------|--------|
| `POST /api/usuario` (CU-04) | **Sí** | Solo lo usa el panel. |
| `GET /api/usuario/:id` (CU-06) | **Sí** | Solo lo usa `/usuarios/[id]`. |
| `PATCH /api/usuario/:id` (CU-06) | **Sí** | Solo lo usa el panel. |
| `DELETE /api/usuario/:id` (CU-07) | **Sí** | Solo lo usa el panel. |
| `POST /api/auth/restablecer-password/:id` (CU-10) | **Sí** | Botón del panel `/usuarios/[id]`. |
| `GET /api/usuario` (CU-05) | No | Lo usan Bodegas (encargado), Salidas (selección de técnico) y Reportes (filtro por usuario). |
| `POST /api/auth/login`, `logout`, `cambiar-password` | No | Inicio/cierre de sesión y cambio de contraseña propia. |
| `GET /api/roles`, `/api/empresas` | No | Catálogos usados por otras pantallas. |

### Flag `jornada`

| Endpoint | ¿Bloqueado? | Motivo |
|----------|-------------|--------|
| `GET /api/tecnicos/me/jornada` (CU-61) | **Sí** | Solo lo usa `/jornada`. |
| `GET/PATCH /api/cierres-trabajo/borradores/:idOt` (CU-70) | **Sí** | Borrador de cierre que solo arma `/jornada`. |
| `GET /api/tecnicos/:id/inventario` (CU-58) | No | Lo usa Salidas. |
| `GET /api/tipos-trabajo` (CU-70) | No | Catálogo que también pueden consultar otros grupos. |
| `/api/integraciones/*` (X-API-KEY) | No | Integración con G3/G8 (cierres de OT, activaciones, stock). No depende de la pantalla. |

### Flag `trabajadores` (sc-119)

| Endpoint | ¿Bloqueado? | Motivo |
|----------|-------------|--------|
| `/api/trabajadores/*` (los 8 endpoints) | **Sí** | `@Feature` en la clase (flag de la empresa del actor). |
| `PATCH /api/unidades/:id/cambiar-estado` desde `Asignado a trabajador` | No | Si se apaga el módulo con equipos asignados, igual pueden salir del estado (a `En bodega` o `En revisión`). |

> **Antes de activarlo:** el estado `Asignado a trabajador` aparece en `unidad_equipo.estado`,
> que también leen Terreno (G3) y CRM (G8). Hay que avisarles primero.

## 6. Frontend

- `getFeatureFlags()` en `src/lib/api/index.ts` → `GET /feature-flags`.
- Store `src/lib/stores/feature-flags.ts`: se carga en `+layout.svelte` al haber sesión y se
  limpia al cerrarla. Si el backend no responde se asume todo apagado (igual que el backend).
- `Sidebar.svelte` oculta los ítems cuyo módulo está apagado.
- `+layout.svelte` no renderiza la página de una ruta con flag apagado y muestra
  "Este módulo no está disponible para su empresa." (`EmptyState`), con acceso a `/dashboard`.

## 7. Pruebas

`src/feature-flags/feature-flags.service.spec.ts`: valores por defecto, sobrescritura por
entorno, valores inválidos, empresa sin configuración, flags por empresa del actor y el guard
(403 `MODULO_DESACTIVADO`).
