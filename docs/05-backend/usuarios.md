# Backend — Módulos `usuarios` y `roles`

## Módulo Usuarios

**Carpeta:** `codigo/backend-inventario/src/usuarios/`

### 1. Endpoints

Controller-level: `@UseGuards(AuthGuard('jwt'), RolesGuard)`.

| Método | Ruta | Roles | Descripción |
|--------|------|-------|-------------|
| POST | `/api/usuario` | `ADMIN` | CU-04: crear usuario. |
| GET | `/api/usuario` | `ADMIN`, `ADMIN_BODEGA` (sc-205: selector de técnicos de salidas) | CU-05: listar con filtros `activo`, `buscar`, `rol`. |
| GET | `/api/usuario/:id` | `ADMIN` | Detalle. (No aplica aislamiento de empresa.) |
| PATCH | `/api/usuario/:id` | `ADMIN` | CU-06: editar usuario. |
| DELETE | `/api/usuario/:id` | `ADMIN` | CU-07: desactivar (baja lógica). |

### 2. Lógica del service

- **`findAll(filtros, idEmpresaActor)`**
  - Solo usuarios de la empresa del actor (sc-121).
  - Búsqueda `ILIKE` sobre `nombre_completo` o `nombre_usuario`; filtro por rol post-query.
  - **CU-05 Excepción 1:** sin coincidencias → `[]` (el front muestra el mensaje).
  - Añade `empresa_nombre` desde el mapa `EMPRESAS`.
  - **sc-205:** las cuentas gestionadas por el CRM muestran su perfil de Inventario (`id_rol: null`) o
    `roles: []` si no tienen concesión. El `rut` sale como `XXXXXXXX-X`; en la base no se modifica.
- **`create(dto, actor)`** (CU-04)
  - El nuevo usuario **hereda la empresa del actor**; pedir otra →
    `ForbiddenException('No puede crear usuarios en otra empresa.')`.
  - Valida roles existentes → `BadRequestException('Uno o más roles seleccionados no existen.')`.
  - **CU-04 Excepción 2 (sc-121):** el rol `superusuario` de la BDD global ya no se asigna →
    `BadRequestException('El rol Superusuario ya no existe en Inventario.')`. `GET /roles` no lo lista.
  - **CU-04 Excepción 3:** `nombre_usuario` duplicado → `ConflictException`.
  - Hash bcrypt salt 12. Estado inicial `activo ?? true` (CU-04). Audita `CREAR`.
- **`remove(id, actorId, idEmpresaActor)`** (CU-07)
  - **Excepción 1:** no puede desactivar **su propia cuenta** → `BadRequestException`.
  - Un usuario de otra empresa responde `404` (sc-121).
  - Baja **lógica** (`activo: false`). Incrementa `version_sesion` (sc-205). Audita `DESACTIVAR`.
- **`update(id, dto, actorId, idEmpresaActor)`** (CU-06/07)
  - Un usuario de otra empresa responde `404`; no se puede auto-desactivar.
  - `password` no se actualiza por esta vía; `id_empresa` no se cambia (sc-121).
  - **CU-06:** roles editables, validados y reemplazados (Excepción 2: no se asigna `superusuario`).
  - Incrementa `version_sesion` si cambian roles, estado o empresa (sc-205).
  - Snapshot `anterior` para auditoría `ACTUALIZAR`.

### 3. Entidades

- **`usuario`** → `usuario.entity.ts`: `id_usuario`, `id_empresa` (nullable), `nombre_completo`,
  `nombre_usuario` (unique), `email` (unique), `password_hash`, `activo`, `intentos_fallidos`,
  `bloqueado_hasta`, `debe_cambiar_password`, `fecha_creacion`. `OneToMany usuarioRoles`.
- **`usuario_rol`** → `usuario-rol.entity.ts`: `id_usuario_rol`, `id_usuario`, `id_rol`,
  `fecha_asignacion`. `ManyToOne` → Usuario y Rol.

### 4. DTOs y validaciones

- `create-usuario.dto.ts`:
  - `nombre_usuario`: regex `/^[a-z0-9_]{4,20}$/`.
  - `nombre_completo`: letras/espacios/tildes, 2–80.
  - `email`: opcional, validado solo si viene (CU-04).
  - `password`: `^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)[A-Za-z\d\W_]{8,64}$`.
  - `id_empresa`: opcional int. `roles`: array ints. `activo`: opcional bool (CU-04).
- `update-usuario.dto.ts`: `PartialType(CreateUsuarioDto)` + `activo` re-declarado (CU-06).

---

## Módulo Roles

**Carpeta:** `codigo/backend-inventario/src/roles/`

### 1. Endpoints

| Método | Ruta | Guards/Roles |
|--------|------|--------------|
| POST | `/api/roles` | `AuthGuard('jwt')` + `RolesGuard` + `@Roles('ADMIN')` |
| GET | `/api/roles` | **público** (sin guards) |
| GET | `/api/roles/:id` | **público** (sin guards) |
| PATCH | `/api/roles/:id` | `@Roles('ADMIN')` |
| DELETE | `/api/roles/:id` | `@Roles('ADMIN')` |

### 2. Lógica
- CRUD simple. `nombre_rol` es UNIQUE en BD.
- **Deudas técnicas:** `create` no valida duplicados (error 500 si se duplica); `update`/`remove`
  lanzan `new Error(...)` genérico (HTTP 500) en vez de `NotFoundException`; `auditoriaService`
  inyectado sin usar.

### 3. Entidad
- `rol`: `id_rol`, `nombre_rol` (unique), `descripcion`. `OneToMany usuarioRol`.
- Roles en uso: `ADMIN`, `ADMIN_BODEGA`, `TECNICO_TERRENO`.

---

## CU cubiertos
CU-04 (crear usuario), CU-05 (listar/filtrar), CU-06 (editar/roles/empresa), CU-07 (desactivar).
