-- Producción 2026-12: reportes de gestión, valor heredado en unidades y solicitudes de desarrollo.
-- En la BD global las migraciones del backend están omitidas (OMITIR_MIGRACIONES=true):
-- el administrador de la base (finet_db_admin) debe ejecutar esto ANTES de actualizar el backend de G1,
-- junto con valor-orden-ingreso.sql. Es idempotente: se puede repetir.

-- Valor unitario (pesos) que cada unidad hereda de su orden de ingreso al recibirse
ALTER TABLE unidad_equipo ADD COLUMN IF NOT EXISTS valor_unitario integer;
ALTER TABLE unidad_equipo ADD COLUMN IF NOT EXISTS id_orden_ingreso integer;

-- Cada recepción de una orden (alimenta el reporte de compras y gasto)
CREATE TABLE IF NOT EXISTS orden_ingreso_recepcion (
  id_recepcion     SERIAL PRIMARY KEY,
  id_orden         INTEGER NOT NULL,
  id_detalle       INTEGER NOT NULL,
  id_empresa       INTEGER NOT NULL,
  id_tipo_equipo   INTEGER NOT NULL,
  cantidad         NUMERIC(10,2) NOT NULL,
  valor_unitario   INTEGER,
  fecha_recepcion  DATE NOT NULL,
  id_usuario       INTEGER,
  fecha_registro   TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_oi_recepcion_empresa_fecha ON orden_ingreso_recepcion (id_empresa, fecha_recepcion);

-- Solicitudes de desarrollo sincronizadas con Shortcut
CREATE TABLE IF NOT EXISTS solicitud_desarrollo (
  id_solicitud          SERIAL PRIMARY KEY,
  id_empresa            INTEGER NOT NULL,
  id_usuario            INTEGER NOT NULL,
  autor_nombre          VARCHAR(150) NOT NULL,
  autor_usuario         VARCHAR(80),
  tipo                  VARCHAR(30) NOT NULL,
  titulo                VARCHAR(120) NOT NULL,
  seccion               VARCHAR(60),
  urgencia              VARCHAR(20) NOT NULL,
  detalle               JSONB NOT NULL,
  contexto              JSONB,
  estado                VARCHAR(30) NOT NULL DEFAULT 'Pendiente de envío',
  shortcut_id           INTEGER,
  shortcut_url          VARCHAR(300),
  shortcut_estado       VARCHAR(60),
  error_envio           VARCHAR(300),
  ultima_sincronizacion TIMESTAMPTZ,
  fecha_creacion        TIMESTAMPTZ DEFAULT now(),
  fecha_actualizacion   TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_solicitud_desarrollo_empresa ON solicitud_desarrollo (id_empresa, fecha_creacion DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_solicitud_desarrollo_shortcut ON solicitud_desarrollo (shortcut_id) WHERE shortcut_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS solicitud_desarrollo_comentario (
  id_comentario        SERIAL PRIMARY KEY,
  id_solicitud         INTEGER NOT NULL REFERENCES solicitud_desarrollo (id_solicitud) ON DELETE CASCADE,
  autor                VARCHAR(150) NOT NULL,
  id_usuario           INTEGER,
  origen               VARCHAR(20) NOT NULL,
  texto                TEXT NOT NULL,
  shortcut_comment_id  INTEGER,
  fecha                TIMESTAMPTZ DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_solicitud_comentario_shortcut ON solicitud_desarrollo_comentario (shortcut_comment_id) WHERE shortcut_comment_id IS NOT NULL;

-- Permisos de la app de Inventario sobre las tablas nuevas
GRANT SELECT, INSERT, UPDATE, DELETE ON orden_ingreso_recepcion, solicitud_desarrollo, solicitud_desarrollo_comentario TO g1_app;
GRANT USAGE, SELECT, UPDATE ON SEQUENCE orden_ingreso_recepcion_id_recepcion_seq,
  solicitud_desarrollo_id_solicitud_seq, solicitud_desarrollo_comentario_id_comentario_seq TO g1_app;
