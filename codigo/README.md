# Inventario y Bodega · Setup con Docker

Este proyecto está contenerizado para poder ejecutarse en cualquier computadora con
**Docker Desktop**, sin necesidad de instalar Node.js, PostgreSQL ni nada más.

- **Frontend:** SvelteKit (servidor de producción `adapter-node`)
- **Backend:** NestJS (API REST en `/api`)
- **Base de datos:** PostgreSQL
- **Proxy:** Nginx (punto de entrada único)

## Requisitos

La única instalación que necesita cada computadora es **Docker Desktop**
(es el "motor" que ejecuta todo; es inevitable instalarlo una vez por máquina).
El script **`Iniciar` lo instala automáticamente si falta**.

## Instalación y arranque (lo más simple posible)

Hay **un solo archivo** que hace todo: `Iniciar`.

| Sistema | Archivo | Qué hace |
| ------- | ------- | -------- |
| macOS | Doble clic en **`Iniciar.command`** | Instala Docker Desktop si falta → lo arranca → levanta la app → abre el navegador |
| Windows | Doble clic en **`Iniciar.bat`** | Igual (puede pedir reiniciar una vez) |

La primera vez tarda varios minutos (descarga Docker e imágenes, compila).
Después queda en **http://localhost**.

### Paso a paso (para no equivocarse)

1. Abrir Docker Desktop y esperar a que diga "Engine running".
2. Hacer doble clic en `Iniciar.command` (macOS) o `Iniciar.bat` (Windows).
3. La primera vez tarda varios minutos (compila backend y frontend).
4. Se abre el navegador en **http://localhost** automáticamente.

### Otros scripts

| Archivo | Qué hace |
| ------- | -------- |
| `Iniciar.command` / `Iniciar.bat` | TODO en uno: instala Docker si falta, levanta todo y abre el navegador |
| `stop.sh` / `Detener.bat` | Apaga todo (los datos se conservan) |
| `reset.sh` / `Restablecer.bat` | Borra los datos y deja todo como el primer día |

### Comandos manuales (alternativa avanzada)

```bash
docker compose up -d --build   # levantar
docker compose ps              # ver el estado de los 4 servicios
docker compose logs -f         # ver los logs
docker compose down            # detener (conserva datos)
docker compose down -v         # detener y borrar datos
```

## Datos de acceso (usuarios de demostración)

El sistema arranca con datos de ejemplo (seed automático). Los usuarios de demostración
y sus contraseñas están definidos en `backend-inventario/scripts/seed-qa.ts` y no se
publican en este repositorio; solicítalos por el canal interno del equipo.

## Detener y reiniciar

```bash
# Detener (los datos se conservan)
docker compose down

# Detener y borrar también los datos de la base de datos
docker compose down -v
```

## Solución de problemas

### macOS: "Apple no puede comprobar que no contenga software malicioso"

Es el aviso normal de **Gatekeeper** para archivos descargados (ZIP, Drive, WhatsApp,
etc.). El script no es malicioso; macOS solo no puede verificarlo porque no está firmado.
Se soluciona de cualquiera de estas formas:

1. **Clic derecho** en `Iniciar.command` → **Abrir** → **Abrir de todos modos** (solo la primera vez).
2. En **Ajustes del Sistema → Privacidad y seguridad**, bajar hasta el aviso del archivo y
   pulsar **Abrir de todos modos**.
3. O desde Terminal, dentro de esta carpeta (la Terminal no pasa por Gatekeeper):

   ```bash
   xattr -dr com.apple.quarantine .
   ./Iniciar.command
   ```

> Recomendación: si pueden, bajen el proyecto con `git clone` en vez de ZIP; así los
> archivos no quedan en cuarentena.

### Windows: "Windows protegió tu PC" al abrir `Iniciar.bat`

Es el aviso de SmartScreen por el mismo motivo. Pulsar **Más información → Ejecutar de
todas formas** (solo la primera vez).

## Configuración opcional

Todas las opciones tienen valores por defecto; no hace falta configurar nada.

### Cambiar credenciales de la base / secreto JWT

Copiar `.env.example` como `.env` en esta carpeta y editar los valores:

```bash
cp .env.example .env
```

### Activar o desactivar módulos por empresa (feature flags)

Los valores por empresa están en `backend-inventario/src/feature-flags/feature-flags.config.ts`
(hoy `usuarios` y `jornada` desactivados en Finet y Cable Mágico). Para cambiar uno sin tocar el
código, agregar al `.env` (ver `.env.example`) y reiniciar con `docker compose up -d`:

```bash
FEATURE_USUARIOS_EMPRESA_1=true    # panel de usuarios para Finet
FEATURE_JORNADA_EMPRESA_2=true     # Mi jornada para Cable Mágico
FEATURE_TRABAJADORES_EMPRESA_1=true  # trabajadores de la empresa para Finet (sc-119)
```

Detalle en `docs/05-backend/feature-flags.md`.

### Cambiar el puerto de acceso

Si el puerto 80 está ocupado, editar `docker-compose.yml` y cambiar:

```yaml
ports:
  - "8080:80"   # acceso por http://localhost:8080
```

### Recargar desde cero (recrear la base)

```bash
docker compose down -v
docker compose up -d --build
```

## Arquitectura

```
                ┌─────────────────────────────────────────────┐
                │  http://localhost                            │
                │        (Nginx, puerto 80)                    │
                └───────────────┬─────────────────────────────┘
                                │
                ┌───────────────┴───────────────┐
                │                               │
        /api/*  │                               │  /*
                ▼                               ▼
        ┌───────────────┐              ┌──────────────────┐
        │  backend      │              │  frontend        │
        │  NestJS :3003 │              │  SvelteKit :3000 │
        └───────┬───────┘              └──────────────────┘
                │
                ▼
        ┌───────────────┐
        │  PostgreSQL   │
        │  db :5432     │
        └───────────────┘
```

- La base de datos persiste en un volumen (`pgdata`); los archivos PDF de fichas
  técnicas en otro (`uploads_data`).
- El esquema se crea automáticamente en el primer arranque (archivo
  `database/init.sql`).
- Migraciones y seed de datos se ejecutan automáticamente al arrancar el backend
  (ambos son idempotentes).

## Desarrollo (opcional, sin Docker)

```bash
# Backend
cd backend-inventario
cp .env.template .env   # completar DATABASE_URL y JWT_SECRET
npm install
npm run start:dev

# Frontend
cd ../frontend
npm install
npm run dev             # http://localhost:5173 (proxy /api -> localhost:3003)
```
