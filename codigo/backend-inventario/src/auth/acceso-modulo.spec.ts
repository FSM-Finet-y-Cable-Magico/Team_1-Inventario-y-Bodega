import {
  BadRequestException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { formatearRut, variantesRut } from '../common/rut';
import { SalidasService } from '../salidas/salidas.service';
import { UsuariosService } from '../usuarios/usuarios.service';
import { Concesion, consultarTecnicos, resolverAcceso } from './acceso-modulo';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';

// sc-205 · Usuarios centralizados en CRM (contrato SC-168)

const errorPg = (code: string) => Object.assign(new Error(code), { code });

// Base simulada: responde según la tabla que lee cada consulta.
function crearBase(
  opciones: {
    cuenta?: Record<string, unknown> | null;
    roles?: string[];
    concesiones?: Concesion[];
    errorG8?: string;
    heredados?: unknown[];
    gestionados?: unknown[];
  } = {},
) {
  const cuenta =
    opciones.cuenta === null
      ? null
      : {
          id_empresa: 1,
          activo: true,
          fecha_eliminacion: null,
          acceso_pendiente: false,
          version_sesion: 0,
          ...opciones.cuenta,
        };
  const query = jest.fn((sql: string, _params?: unknown[]) => {
    if (sql.includes('UPDATE usuario')) return Promise.resolve([]);
    if (sql.includes('g8_')) {
      if (opciones.errorG8) return Promise.reject(errorPg(opciones.errorG8));
      return Promise.resolve(
        sql.includes('LEFT JOIN')
          ? (opciones.concesiones ?? [])
          : (opciones.gestionados ?? []),
      );
    }
    if (sql.includes('SELECT DISTINCT'))
      return Promise.resolve(opciones.heredados ?? []);
    if (sql.includes('usuario_rol'))
      return Promise.resolve(
        (opciones.roles ?? []).map((nombre_rol) => ({ nombre_rol })),
      );
    return Promise.resolve(cuenta ? [cuenta] : []);
  });
  return { query };
}

const concesion = (
  perfil: string | null,
  id_empresa: number | null = 1,
): Concesion => ({ id_usuario: 7, perfil, id_empresa });

describe('resolverAcceso', () => {
  it('cuenta heredada: usa sus roles globales traducidos', async () => {
    const db = crearBase({ roles: ['Administrador', 'superusuario'] });
    expect(await resolverAcceso(db, 7)).toEqual({
      permitido: true,
      gestionada: false,
      roles: ['ADMIN'],
      id_empresa: 1,
      version_sesion: 0,
    });
  });

  it('cuenta gestionada: usa su concesión e ignora los roles globales', async () => {
    const db = crearBase({
      roles: ['Administrador'],
      concesiones: [concesion('TECNICO_TERRENO')],
      cuenta: { version_sesion: 4 },
    });
    expect(await resolverAcceso(db, 7)).toEqual({
      permitido: true,
      gestionada: true,
      roles: ['TECNICO_TERRENO'],
      id_empresa: 1,
      version_sesion: 4,
    });
  });

  it.each([
    ['sin concesión de INVENTARIO', concesion(null, null)],
    ['con concesión de otra empresa', concesion('ADMIN', 2)],
    ['con un perfil desconocido', concesion('JEFE_TECNICO')],
    ['con una concesión sin empresa', concesion('ADMIN', null)],
  ])('cuenta gestionada %s: deniega', async (_caso, fila) => {
    const db = crearBase({ roles: ['Administrador'], concesiones: [fila] });
    expect(await resolverAcceso(db, 7)).toMatchObject({
      permitido: false,
      motivo: 'SIN_ACCESO',
    });
  });

  it.each([
    ['inexistente', null],
    ['desactivada', { activo: false }],
    ['eliminada', { fecha_eliminacion: new Date() }],
    ['pendiente', { acceso_pendiente: true }],
  ])('cuenta %s: inválida', async (_caso, cuenta) => {
    const db = crearBase({ cuenta, concesiones: [concesion('ADMIN')] });
    expect(await resolverAcceso(db, 7)).toMatchObject({
      permitido: false,
      motivo: 'CUENTA_INVALIDA',
    });
  });

  it('sin las tablas g8 (42P01) la cuenta se trata como heredada', async () => {
    const db = crearBase({ roles: ['Inventario'], errorG8: '42P01' });
    expect(await resolverAcceso(db, 7)).toMatchObject({
      permitido: true,
      gestionada: false,
      roles: ['ADMIN_BODEGA'],
    });
  });

  it('sin permiso sobre las tablas g8 (42501) responde 503, no usa roles globales', async () => {
    const db = crearBase({ roles: ['Administrador'], errorG8: '42501' });
    await expect(resolverAcceso(db, 7)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});

describe('JwtStrategy', () => {
  const token = {
    sub: 7,
    nombre_usuario: 'ana',
    id_empresa: 2,
    roles: ['ADMIN'],
  };
  const validar = (
    db: ReturnType<typeof crearBase>,
    payload: Parameters<JwtStrategy['validate']>[0] = token,
  ) =>
    new JwtStrategy({ get: () => 'secreto' } as never, db as never).validate(
      payload,
    );

  it('usa la empresa y el perfil de la base, no los del token; sin versión equivale a 0', async () => {
    const db = crearBase({ concesiones: [concesion('ADMIN_BODEGA')] });
    expect(await validar(db)).toEqual({
      id_usuario: 7,
      nombre_usuario: 'ana',
      id_empresa: 1,
      roles: ['ADMIN_BODEGA'],
    });
  });

  it('rechaza un token anterior a la versión vigente y acepta el actual', async () => {
    const db = crearBase({ cuenta: { version_sesion: 3 }, roles: ['admin'] });
    await expect(validar(db)).rejects.toThrow('Su sesión ya no es válida');
    await expect(validar(db, { ...token, version_sesion: 2 })).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(
      validar(db, { ...token, version_sesion: 3 }),
    ).resolves.toMatchObject({ roles: ['ADMIN'] });
  });

  it('concesión revocada con el token abierto: 401', async () => {
    const error = await validar(
      crearBase({ concesiones: [concesion(null, null)] }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnauthorizedException);
    expect((error as Error).message).toContain('no tiene acceso a Inventario');
  });
});

describe('AuthService con cuentas centralizadas', () => {
  const crear = async (
    db: ReturnType<typeof crearBase>,
    extra: Record<string, unknown> = {},
  ) => {
    const usuario = {
      id_usuario: 7,
      nombre_usuario: 'ana',
      id_empresa: 1,
      activo: true,
      password_hash: await bcrypt.hash('Clave12345', 4),
      usuarioRoles: [{ rol: { id_rol: 1, nombre_rol: 'Administrador' } }],
      ...extra,
    };
    const repo = {
      findOne: jest.fn().mockResolvedValue(usuario),
      update: jest.fn().mockResolvedValue({}),
      manager: db,
    };
    const signAsync = jest.fn().mockResolvedValue('token');
    const service = new AuthService(
      repo as never,
      { signAsync } as never,
      { create: jest.fn() } as never,
    );
    return { service, signAsync };
  };
  const credenciales = { nombre_usuario: 'ana', password: 'Clave12345' };

  it('login gestionado: firma el perfil de la concesión y la versión de sesión', async () => {
    const { service, signAsync } = await crear(
      crearBase({
        cuenta: { version_sesion: 5 },
        concesiones: [concesion('ADMIN_BODEGA')],
      }),
    );
    const respuesta = await service.login(credenciales);
    expect(signAsync).toHaveBeenCalledWith({
      sub: 7,
      nombre_usuario: 'ana',
      id_empresa: 1,
      roles: ['ADMIN_BODEGA'],
      version_sesion: 5,
    });
    expect(respuesta.usuario?.roles).toEqual([
      { id_rol: null, nombre_rol: 'ADMIN_BODEGA', descripcion: null },
    ]);
  });

  it('login sin concesión: deniega antes de pedir cambio de contraseña', async () => {
    const { service, signAsync } = await crear(
      crearBase({ concesiones: [concesion(null, null)] }),
      { debe_cambiar_password: true },
    );
    await expect(service.login(credenciales)).rejects.toThrow(
      'no tiene acceso a Inventario',
    );
    expect(signAsync).not.toHaveBeenCalled();
  });

  it('cambiar la contraseña sube la versión y limpia ambas marcas en una sentencia', async () => {
    const db = crearBase();
    const { service } = await crear(db);
    await service.cambiarPassword({
      nombre_usuario: 'ana',
      password_actual: 'Clave12345',
      nueva_password: 'Nueva12345',
    });
    expect(db.query).toHaveBeenCalledTimes(1);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('debe_cambiar_password = false');
    expect(sql).toContain('es_password_temporal = false');
    expect(sql).toContain('version_sesion = COALESCE(version_sesion, 0) + 1');
    expect(params?.[1]).toBe(7);
    expect(await bcrypt.compare('Nueva12345', params?.[0] as string)).toBe(
      true,
    );
  });
});

describe('técnicos con perfil efectivo', () => {
  const tecnico = (id_usuario: number, nombre_completo: string) => ({
    id_usuario,
    nombre_completo,
    id_empresa: 1,
  });
  const filtros = { idEmpresa: 1, nombresRolTecnico: ['Terreno'] };

  it('une heredados y gestionados sin duplicar y excluye al gestionado sin concesión', async () => {
    const db = crearBase({
      heredados: [tecnico(1, 'Zoe'), tecnico(2, 'Beto'), tecnico(3, 'Caro')],
      concesiones: [
        { id_usuario: 2, perfil: 'TECNICO_TERRENO', id_empresa: 1 },
        { id_usuario: 3, perfil: null, id_empresa: null },
      ],
      gestionados: [tecnico(2, 'Beto'), tecnico(9, 'Ana')],
    });
    expect(await consultarTecnicos(db, filtros)).toEqual([
      tecnico(9, 'Ana'),
      tecnico(2, 'Beto'),
      tecnico(1, 'Zoe'),
    ]);
  });

  it('sin las tablas g8 devuelve solo los heredados', async () => {
    const db = crearBase({ heredados: [tecnico(1, 'Zoe')], errorG8: '42P01' });
    expect(await consultarTecnicos(db, filtros)).toEqual([tecnico(1, 'Zoe')]);
  });

  it('el listado de usuarios muestra el perfil efectivo y el RUT con guion', async () => {
    const usuario = (id_usuario: number) => ({
      id_usuario,
      id_empresa: 1,
      rut: '12345678K',
      usuarioRoles: [{ rol: { id_rol: 1, nombre_rol: 'Administrador' } }],
    });
    const db = crearBase({
      concesiones: [
        { id_usuario: 2, perfil: 'TECNICO_TERRENO', id_empresa: 1 },
        { id_usuario: 3, perfil: null, id_empresa: null },
      ],
    });
    const repo = {
      find: jest.fn().mockResolvedValue([usuario(1), usuario(2), usuario(3)]),
      manager: db,
    };
    const service = new UsuariosService(
      repo as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const lista = (await service.findAll({}, 1)) as unknown as {
      rut: string;
      roles: { nombre_rol: string }[];
    }[];
    expect(lista.map((u) => u.roles.map((r) => r.nombre_rol))).toEqual([
      ['ADMIN'],
      ['TECNICO_TERRENO'],
      [],
    ]);
    expect(lista[0].rut).toBe('12345678-K');
  });

  // La bodega inexistente es la validación siguiente a la del técnico
  it.each([
    [
      'acepta al técnico gestionado sin rol global',
      'TECNICO_TERRENO',
      'bodega',
    ],
    ['rechaza al gestionado sin concesión', null, 'técnico destinatario'],
  ])('salidas: %s', async (_caso, perfil, mensaje) => {
    const db = crearBase({ concesiones: [concesion(perfil)] });
    const findOne = jest
      .fn()
      .mockResolvedValueOnce({ id_usuario: 7, id_empresa: 1 })
      .mockResolvedValue(null);
    const service = new SalidasService(
      {} as never,
      { ...db, getRepository: () => ({ findOne }) } as never,
      {} as never,
      {} as never,
    );
    const error = await service
      .registrarSalida(
        { id_tecnico: 7, id_bodega_origen: 1, items: [] } as never,
        1,
        {},
      )
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toContain(mensaje);
  });
});

describe('rut', () => {
  it('formatearRut agrega el guion solo si tiene forma de RUT', () => {
    expect(formatearRut('12345678k')).toBe('12345678-K');
    expect(formatearRut('12.345.678-5')).toBe('12345678-5');
    expect(formatearRut('EXTRANJERO')).toBe('EXTRANJERO');
    expect(formatearRut(undefined)).toBeNull();
  });

  it('variantesRut entrega las formas guardadas sin repetir', () => {
    expect(variantesRut('12.345.678-5')).toEqual([
      '12.345.678-5',
      '12345678-5',
      '123456785',
    ]);
    expect(variantesRut('123456785')).toEqual(['123456785', '12345678-5']);
  });
});
