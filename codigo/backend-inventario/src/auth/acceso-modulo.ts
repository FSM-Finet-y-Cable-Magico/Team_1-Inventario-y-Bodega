import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { codigoRol } from '../common/roles-equivalencia';

// sc-205 · Usuarios centralizados en CRM (contrato SC-168).
// g8_usuario_gestion_accesos marca las cuentas gestionadas por el CRM y
// g8_usuario_acceso_modulo guarda su concesión por módulo y empresa. Inventario
// solo LEE esas tablas. Una cuenta gestionada sin concesión válida no tiene
// acceso: nunca se vuelve a sus roles globales (usuario_rol).

const PERFILES = ['ADMIN', 'ADMIN_BODEGA', 'TECNICO_TERRENO'];
const TABLA_NO_EXISTE = '42P01';
const MSG_SIN_VERIFICAR =
  'No se pudo verificar el acceso. Intente nuevamente en unos minutos.';

export const MSG_SIN_ACCESO =
  'Su cuenta no tiene acceso a Inventario. Contacte al administrador.';

const logger = new Logger('AccesoModulo');

// Sirve un DataSource o un EntityManager
export interface Consultable {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

export interface Concesion {
  id_usuario: number;
  perfil: string | null;
  id_empresa: number | null;
}

export type Acceso =
  | {
      permitido: true;
      gestionada: boolean;
      roles: string[];
      id_empresa: number | null;
      version_sesion: number;
    }
  | {
      permitido: false;
      motivo: 'CUENTA_INVALIDA' | 'SIN_ACCESO';
      version_sesion: number;
    };

export interface TecnicoEfectivo {
  id_usuario: number;
  nombre_completo: string;
  id_empresa: number;
}

function codigoError(error: unknown): string | undefined {
  const e = error as { code?: string; driverError?: { code?: string } };
  return e?.code ?? e?.driverError?.code;
}

// Ante un error de lectura se responde 503; no se autoriza con datos parciales.
function sinVerificar(error: unknown): ServiceUnavailableException {
  logger.error(
    `Error ${codigoError(error) ?? 'desconocido'} al leer accesos: ${(error as Error)?.message}`,
  );
  return new ServiceUnavailableException(MSG_SIN_VERIFICAR);
}

async function leer<T>(
  db: Consultable,
  sql: string,
  params: unknown[],
): Promise<T[]> {
  try {
    return (await db.query(sql, params)) as T[];
  } catch (error) {
    throw sinVerificar(error);
  }
}

// Como leer(), pero null si las tablas g8_* no existen (base local o antes de
// la migración del CRM): en ese caso todas las cuentas son heredadas.
async function leerG8<T>(
  db: Consultable,
  sql: string,
  params: unknown[],
): Promise<T[] | null> {
  try {
    return (await db.query(sql, params)) as T[];
  } catch (error) {
    if (codigoError(error) === TABLA_NO_EXISTE) return null;
    throw sinVerificar(error);
  }
}

// Una fila por cada cuenta gestionada de la lista (perfil null = sin concesión
// en INVENTARIO). Las que no aparecen son heredadas; null = todas heredadas.
export async function leerConcesiones(
  db: Consultable,
  ids: number[],
): Promise<Concesion[] | null> {
  if (ids.length === 0) return [];
  return leerG8<Concesion>(
    db,
    `SELECT g.id_usuario, a.perfil, a.id_empresa
     FROM g8_usuario_gestion_accesos g
     LEFT JOIN g8_usuario_acceso_modulo a
       ON a.id_usuario = g.id_usuario AND a.modulo = 'INVENTARIO'
     WHERE g.id_usuario = ANY($1::int[])`,
    [ids],
  );
}

// Perfil de Inventario que otorga la concesión, o null si no es válida.
export function perfilGestionado(
  concesion: Concesion,
  idEmpresaCuenta: number | null | undefined,
): string | null {
  const { perfil, id_empresa } = concesion;
  if (!perfil || !PERFILES.includes(perfil)) return null;
  if (id_empresa === null || id_empresa === undefined) return null;
  if (
    idEmpresaCuenta !== null &&
    idEmpresaCuenta !== undefined &&
    idEmpresaCuenta !== id_empresa
  ) {
    return null;
  }
  return perfil;
}

// Estado, empresa y roles vigentes de la cuenta, siempre desde la base.
export async function resolverAcceso(
  db: Consultable,
  idUsuario: number,
): Promise<Acceso> {
  const [cuenta] = await leer<{
    id_empresa: number | null;
    activo: boolean | null;
    fecha_eliminacion: Date | null;
    acceso_pendiente: boolean | null;
    version_sesion: number;
  }>(
    db,
    `SELECT id_empresa, activo, fecha_eliminacion, acceso_pendiente,
            COALESCE(version_sesion, 0) AS version_sesion
     FROM usuario
     WHERE id_usuario = $1`,
    [idUsuario],
  );
  const version_sesion = Number(cuenta?.version_sesion ?? 0);

  if (
    !cuenta ||
    !cuenta.activo ||
    cuenta.fecha_eliminacion ||
    cuenta.acceso_pendiente
  ) {
    return { permitido: false, motivo: 'CUENTA_INVALIDA', version_sesion };
  }

  const concesion = (await leerConcesiones(db, [idUsuario]))?.[0];
  if (concesion) {
    const perfil = perfilGestionado(concesion, cuenta.id_empresa);
    if (!perfil) {
      return { permitido: false, motivo: 'SIN_ACCESO', version_sesion };
    }
    return {
      permitido: true,
      gestionada: true,
      roles: [perfil],
      id_empresa: concesion.id_empresa,
      version_sesion,
    };
  }

  const filas = await leer<{ nombre_rol: string }>(
    db,
    `SELECT r.nombre_rol
     FROM usuario_rol ur
     INNER JOIN rol r ON r.id_rol = ur.id_rol
     WHERE ur.id_usuario = $1`,
    [idUsuario],
  );
  return {
    permitido: true,
    gestionada: false,
    roles: [...new Set(filas.map((f) => codigoRol(f.nombre_rol)))],
    id_empresa: cuenta.id_empresa,
    version_sesion,
  };
}

// Invalida los tokens ya emitidos de la cuenta (JwtStrategy compara la versión).
export async function incrementarVersionSesion(
  db: Consultable,
  idUsuario: number,
): Promise<void> {
  await db.query(
    `UPDATE usuario SET version_sesion = COALESCE(version_sesion, 0) + 1 WHERE id_usuario = $1`,
    [idUsuario],
  );
}

// Técnicos de terreno vigentes: heredados (usuario_rol) que el CRM no gestiona
// más los gestionados con concesión TECNICO_TERRENO en la empresa.
export async function consultarTecnicos(
  db: Consultable,
  filtros: {
    idEmpresa?: number | null;
    idUsuario?: number | null;
    nombresRolTecnico: string[];
  },
): Promise<TecnicoEfectivo[]> {
  const idEmpresa = filtros.idEmpresa ?? null;
  const idUsuario = filtros.idUsuario ?? null;

  const heredados = await leer<TecnicoEfectivo>(
    db,
    `SELECT DISTINCT u.id_usuario, u.nombre_completo, u.id_empresa
     FROM usuario u
     INNER JOIN usuario_rol ur ON ur.id_usuario = u.id_usuario
     INNER JOIN rol r ON r.id_rol = ur.id_rol
     WHERE u.activo = true
       AND u.fecha_eliminacion IS NULL
       AND COALESCE(u.acceso_pendiente, false) = false
       AND r.nombre_rol = ANY($3::text[])
       AND ($1::int IS NULL OR u.id_empresa = $1)
       AND ($2::int IS NULL OR u.id_usuario = $2)`,
    [idEmpresa, idUsuario, filtros.nombresRolTecnico],
  );

  const concesiones = await leerConcesiones(
    db,
    heredados.map((t) => t.id_usuario),
  );
  const idsGestionados = new Set(concesiones?.map((c) => c.id_usuario));

  const gestionados =
    concesiones === null
      ? null
      : await leerG8<TecnicoEfectivo>(
          db,
          `SELECT u.id_usuario, u.nombre_completo, a.id_empresa
           FROM g8_usuario_gestion_accesos g
           INNER JOIN g8_usuario_acceso_modulo a
             ON a.id_usuario = g.id_usuario AND a.modulo = 'INVENTARIO'
           INNER JOIN usuario u ON u.id_usuario = g.id_usuario
           WHERE a.perfil = 'TECNICO_TERRENO'
             AND u.activo = true
             AND u.fecha_eliminacion IS NULL
             AND COALESCE(u.acceso_pendiente, false) = false
             AND (u.id_empresa IS NULL OR u.id_empresa = a.id_empresa)
             AND ($1::int IS NULL OR a.id_empresa = $1)
             AND ($2::int IS NULL OR u.id_usuario = $2)`,
          [idEmpresa, idUsuario],
        );

  const porId = new Map<number, TecnicoEfectivo>();
  for (const t of [
    ...heredados.filter((h) => !idsGestionados.has(h.id_usuario)),
    ...(gestionados ?? []),
  ]) {
    porId.set(t.id_usuario, {
      id_usuario: t.id_usuario,
      nombre_completo: t.nombre_completo,
      id_empresa: t.id_empresa,
    });
  }
  return [...porId.values()].sort(
    (a, b) =>
      a.nombre_completo.localeCompare(b.nombre_completo, 'es') ||
      a.id_usuario - b.id_usuario,
  );
}
