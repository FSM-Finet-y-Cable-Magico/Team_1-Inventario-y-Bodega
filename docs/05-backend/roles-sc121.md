# Backend — Inventario sin rol SUPERUSUARIO (sc-121)

**Story:** [sc-121](https://app.shortcut.com/doblepera/story/121)

Inventario deja de tener un rol que opere sobre las dos empresas. Quedan tres roles, siempre
acotados a la empresa del token: `ADMIN`, `ADMIN_BODEGA` y `TECNICO_TERRENO`.

## 1. Usuarios que hoy tienen el rol

La tabla `rol` y `usuario_rol` son de la **BDD global compartida** (acuerdo con G8). No se borra
la fila del rol ni se reescribe `usuario_rol`: solo cambia la traducción de Inventario.

| Pieza | Cambio |
|-------|--------|
| `src/common/roles-equivalencia.ts` | `superusuario → ADMIN`. Quien tenga ese rol entra como **ADMIN de su propia empresa** (`usuario.id_empresa`). |
| `src/auth/jwt.strategy.ts` | Traduce también los roles del token: un JWT emitido antes del cambio con `SUPERUSUARIO` se lee como `ADMIN`. |
| `src/auth/auth.service.ts` | El login deduplica roles (un usuario con `superusuario` y `administrador` recibe un solo `ADMIN`). |
| `esRolRetirado()` | `GET /roles` ya no lista `superusuario`, y crear/editar un usuario con ese rol responde 400 *"El rol Superusuario ya no existe en Inventario."* |
| `scripts/migrar.ts` | **Sin cambios**: no hace falta migrar datos y así no se toca la base compartida. Volver atrás es revertir el código. |
| `scripts/seed-qa.ts` | El usuario QA `superusuario` se crea con rol `ADMIN` de Finet (se conserva el nombre porque `database/poblar-equipos-vps.sql` lo referencia). En una base donde ya existe, sigue con su rol global y entra como ADMIN por la traducción. |

## 2. Acciones que eran exclusivas del SUPERUSUARIO

| Acción | Antes | Ahora |
|--------|-------|-------|
| Aprobar / rechazar transferencia inter-empresa (CU-21/22) | Solo `SUPERUSUARIO` | `ADMIN` **de la empresa de destino**, y nunca quien registró la solicitud (`transferencias.md`). |
| Aprobar / rechazar baja definitiva (CU-78) | `ADMIN` o `SUPERUSUARIO` | `ADMIN` de la empresa de la unidad (ya lo era). |
| Dashboard consolidado (CU-15, `GET /empresas/dashboard`) | Ambas empresas | Mismo formato, solo la empresa del actor. **sc-126:** el ADMIN listado en `DASHBOARD_CONSOLIDADO_USUARIOS` vuelve a ver ambas empresas (solo lectura, ver `auditoria-companies.md`). |
| Crear bodega u orden de ingreso en otra empresa (CU-41/52) | Elegía empresa | Siempre la del actor (`id_empresa` / `id_empresa_destino` del body se ignoran). |
| Crear usuario en otra empresa, cambiar la empresa de un usuario (CU-04/06) | Permitido | 403. Editar o desactivar un usuario de otra empresa responde 404. |
| Ver usuarios, transferencias, bajas, donaciones, préstamos, alertas, notificaciones, salidas, equipos en revisión, cierres de reparación, reportes y órdenes de ingreso de ambas empresas | Permitido | Solo la empresa del actor. Los filtros `id_empresa` de reportes, préstamos y órdenes ya no amplían nada. |
| Inventario personal de un técnico de otra empresa (`GET /tecnicos/:id/inventario?empresa=`) | Permitido | El parámetro `empresa` se quitó. |
| Flags por empresa (sc-118) | Activo si lo estaba en alguna empresa | Flags de la empresa del token, como el resto. El chequeo extra de `trabajadores` (sc-119) se quitó. |

Procesos internos que usaban un actor SUPERUSUARIO (generación de notificaciones de préstamos
vencidos) ahora recorren las empresas una por una con un actor interno por empresa.

## 3. Integraciones G3 / G8

Las rutas `/api/integraciones/*` usan `X-API-KEY` (`ApiKeyGuard`) y no leen roles: no dependían
del SUPERUSUARIO y no cambian. La única referencia estaba en `listarCierresReparacion`
(`GET /api/cierres-reparacion`, ruta con JWT para la UI), que ahora filtra siempre por la empresa
del actor.

## 4. Por confirmar

- Que apruebe el ADMIN de la empresa de **destino** (la story lo marca "por confirmar").
- ~~Que el dashboard consolidado quede solo con la empresa propia.~~ Resuelto en **sc-126**: lo ve
  completo el ADMIN listado en `DASHBOARD_CONSOLIDADO_USUARIOS`.

## 5. Pruebas

`transferencias.service.spec.ts` (ADMIN de origen y solicitante rechazados, ADMIN de destino
resuelve), `roles-equivalencia.spec.ts` (traducción y rol retirado), `feature-flags.service.spec.ts`
y `trabajadores.spec.ts` (flags por empresa del actor).
