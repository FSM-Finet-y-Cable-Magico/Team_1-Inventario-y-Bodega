import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { FEATURE_KEY } from '../feature-flags/feature-flags.config';
import {
  UnitsService,
  TRANSICIONES_PERMITIDAS,
} from '../inventario/units.service';
import { UnidadEquipo } from '../inventario/entities/unidad-equipo.entity';
import { HistorialEstado } from '../inventario/entities/historial-estado.entity';
import { MovimientoInventario } from '../transferencias/entities/movimiento-inventario.entity';
import { StockConsumible } from '../bodegas/entities/stock-consumible.entity';
import { Bodega } from '../bodegas/entities/bodega.entity';
import { TipoEquipo } from '../inventario/entities/tipo-equipo.entity';
import { TrabajadorEmpresa } from './entities/trabajador-empresa.entity';
import { InventarioTrabajador } from './entities/inventario-trabajador.entity';
import { TrabajadoresController } from './trabajadores.controller';
import { TrabajadoresService } from './trabajadores.service';
import {
  ESTADO_ASIGNADO_TRABAJADOR,
  MOVIMIENTO_ASIGNACION_TRABAJADOR,
} from './trabajadores.constants';
import {
  normalizarRut,
  normalizarTelefono,
  rutValido,
  validarCantidad,
  validarDatosTrabajador,
} from './validacion';

// sc-119 · Trabajadores de la empresa. Datos ficticios (RUT de prueba válidos).

const ACTOR = { id_usuario: 7, id_empresa: 1, roles: ['ADMIN'] };
const FLAGS_ON = new FeatureFlagsService({
  FEATURE_TRABAJADORES_EMPRESA_1: 'true',
});
const FLAGS_OFF = new FeatureFlagsService({});

describe('sc-119 · validación de datos del trabajador (reglas de CU-65)', () => {
  it('normaliza el RUT con puntos o sin guion y valida el dígito verificador', () => {
    expect(normalizarRut('12.345.678-5')).toBe('12345678-5');
    expect(normalizarRut('123456785')).toBe('12345678-5');
    expect(normalizarRut('7654321-k')).toBe('7654321-K');
    expect(normalizarRut('12-3')).toBeNull();
    expect(rutValido('12345678-5')).toBe(true);
    expect(rutValido('12345678-6')).toBe(false);
    expect(rutValido('11111111-1')).toBe(true);
  });

  it('teléfono de 8 a 15 dígitos (acepta + inicial, espacios y guiones)', () => {
    expect(normalizarTelefono('+56 9 1234-5678')).toBe('+56912345678');
    expect(normalizarTelefono('1234567')).toBeNull();
    expect(normalizarTelefono('1234567890123456')).toBeNull();
  });

  it('datos válidos quedan normalizados', () => {
    expect(
      validarDatosTrabajador({
        rut: '12.345.678-5',
        nombre_completo: '  Ana   Prueba ',
        direccion: 'Calle Falsa 123',
        telefono: '912345678',
        email: 'ANA@EJEMPLO.CL',
      }),
    ).toEqual({
      rut: '12345678-5',
      nombreCompleto: 'Ana Prueba',
      direccion: 'Calle Falsa 123',
      comuna: null,
      telefono: '912345678',
      email: 'ana@ejemplo.cl',
    });
  });

  it('E1: devuelve un error por cada campo inválido', () => {
    let error: unknown;
    try {
      validarDatosTrabajador({
        rut: '12345678-6',
        nombre_completo: 'A',
        direccion: 'abc',
        telefono: '12',
        email: 'no-es-correo',
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(BadRequestException);
    const cuerpo = (error as BadRequestException).getResponse() as {
      errores: Record<string, string>;
    };
    expect(Object.keys(cuerpo.errores).sort()).toEqual([
      'direccion',
      'email',
      'nombre_completo',
      'rut',
      'telefono',
    ]);
  });

  it('cantidad de consumible: > 0 y hasta 2 decimales', () => {
    expect(validarCantidad('2.5')).toBe(2.5);
    expect(() => validarCantidad(0)).toThrow(BadRequestException);
    expect(() => validarCantidad(1.234)).toThrow(BadRequestException);
    expect(() => validarCantidad('x')).toThrow(BadRequestException);
  });
});

describe('sc-119 · máquina de estados', () => {
  it('el nuevo estado cabe en VARCHAR(30)', () => {
    expect(ESTADO_ASIGNADO_TRABAJADOR.length).toBeLessThanOrEqual(30);
  });

  it('transiciones: desde y hacia En bodega, y hacia En revisión', () => {
    expect(TRANSICIONES_PERMITIDAS['En bodega']).toContain(
      ESTADO_ASIGNADO_TRABAJADOR,
    );
    expect(TRANSICIONES_PERMITIDAS[ESTADO_ASIGNADO_TRABAJADOR]).toEqual([
      'En bodega',
      'En revisión',
    ]);
    // no se llega desde otros estados
    for (const origen of [
      'Asignado a técnico',
      'Instalado en cliente',
      'En revisión',
      'En préstamo externo',
      'Dado de baja',
    ]) {
      expect(TRANSICIONES_PERMITIDAS[origen]).not.toContain(
        ESTADO_ASIGNADO_TRABAJADOR,
      );
    }
  });

  function unitsService(unidad: Record<string, unknown>) {
    const unitRepository = {
      findOne: jest.fn().mockResolvedValue(unidad),
    };
    const guardados: unknown[] = [];
    const queryRunner = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn().mockResolvedValue(undefined),
      release: jest.fn(),
      manager: {
        save: jest.fn((x: unknown) => {
          guardados.push({ ...(x as object) });
          return Promise.resolve(x);
        }),
      },
    };
    const service = new UnitsService(
      unitRepository as never,
      { create: jest.fn((x: unknown) => x) } as never,
      {} as never,
      { createQueryRunner: () => queryRunner } as never,
      { create: jest.fn() } as never,
      {} as never,
      {} as never,
    );
    return { service, guardados };
  }

  it('el cambio de estado genérico no permite asignar a trabajador (va por su flujo)', async () => {
    const { service } = unitsService({ id_unidad: 1, estado: 'En bodega' });
    await expect(
      service.transicionarEstado(1, ESTADO_ASIGNADO_TRABAJADOR, ACTOR),
    ).rejects.toThrow('Asignar a trabajador');
  });

  it('al pasar de Asignado a trabajador a En revisión se libera el trabajador', async () => {
    const { service, guardados } = unitsService({
      id_unidad: 1,
      estado: ESTADO_ASIGNADO_TRABAJADOR,
      idTrabajadorAsignado: 3,
    });
    await service.transicionarEstado(
      1,
      'En revisión',
      ACTOR,
      undefined,
      'No enciende',
    );
    expect(guardados[0]).toMatchObject({
      estado: 'En revisión',
      idTrabajadorAsignado: null,
    });
  });

  it('la ficha (CU-48) muestra al trabajador como ubicación externa', async () => {
    const trabajadorRepo = {
      findOne: jest.fn().mockResolvedValue({
        id_trabajador: 3,
        nombreCompleto: 'Ana Prueba',
        rut: '12345678-5',
        telefono: '912345678',
        email: null,
        direccion: 'Calle Falsa 123',
        comuna: 'Ficticia',
        tipo: 'Trabajador de la empresa',
      }),
    };
    const service = new UnitsService(
      {} as never,
      {} as never,
      {} as never,
      {
        getRepository: (e: { name: string }) =>
          e.name === 'TrabajadorEmpresa' ? trabajadorRepo : null,
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const ubicacion = await service.resolverUbicacionExterna({
      id_unidad: 1,
      estado: ESTADO_ASIGNADO_TRABAJADOR,
      idTrabajadorAsignado: 3,
    } as unknown as UnidadEquipo);
    expect(ubicacion).toEqual({
      tipo: 'TRABAJADOR',
      datos: {
        id_trabajador: 3,
        nombre_completo: 'Ana Prueba',
        rut: '12345678-5',
        telefono: '912345678',
        email: null,
        direccion: 'Calle Falsa 123',
        comuna: 'Ficticia',
        tipo: 'Trabajador de la empresa',
      },
      campos_faltantes: [],
    });
  });
});

describe('sc-119 · controlador detrás del flag y con roles por endpoint', () => {
  it('el controlador lleva @Feature("trabajadores")', () => {
    expect(Reflect.getMetadata(FEATURE_KEY, TrabajadoresController)).toBe(
      'trabajadores',
    );
  });

  it('cada endpoint declara sus roles (RolesGuard solo lee el método)', () => {
    const proto = TrabajadoresController.prototype as unknown as Record<
      string,
      unknown
    >;
    const metodos = Object.getOwnPropertyNames(proto).filter(
      (m) => m !== 'constructor',
    );
    expect(metodos.length).toBe(8);
    for (const m of metodos) {
      expect(Reflect.getMetadata('roles', proto[m] as object)).toEqual([
        'ADMIN',
        'SUPERUSUARIO',
        'ADMIN_BODEGA',
      ]);
    }
  });
});

// ----------------------------------------------------------------- servicio

interface Escenario {
  trabajador?: Partial<TrabajadorEmpresa> | null;
  unidades?: Partial<UnidadEquipo>[];
  bodega?: Partial<Bodega> | null;
  tipo?: Partial<TipoEquipo> | null;
  stock?: Partial<StockConsumible> | null;
  saldo?: Partial<InventarioTrabajador> | null;
  flags?: FeatureFlagsService;
}

function crear(e: Escenario = {}) {
  const guardados: { entidad: string; valor: Record<string, unknown> }[] = [];
  const nombreDe = (x: unknown) =>
    (x as { constructor?: { name?: string } })?.constructor?.name ?? '';
  const manager = {
    findOne: jest.fn((entidad: { name: string }) => {
      switch (entidad.name) {
        case 'TrabajadorEmpresa':
          return Promise.resolve(e.trabajador ?? null);
        case 'Bodega':
          return Promise.resolve(e.bodega ?? null);
        case 'TipoEquipo':
          return Promise.resolve(e.tipo ?? null);
        case 'StockConsumible':
          return Promise.resolve(e.stock ?? null);
        case 'InventarioTrabajador':
          return Promise.resolve(e.saldo ?? null);
        case 'UnidadEquipo':
          return Promise.resolve(e.unidades?.[0] ?? null);
        default:
          return Promise.resolve(null);
      }
    }),
    find: jest.fn(() => Promise.resolve(e.unidades ?? [])),
    create: jest.fn(
      (entidad: new () => object, valor: Record<string, unknown>) =>
        Object.assign(new entidad(), valor),
    ),
    save: jest.fn((valor: Record<string, unknown>) => {
      guardados.push({ entidad: nombreDe(valor), valor: { ...valor } });
      return Promise.resolve(valor);
    }),
    query: jest.fn(() => Promise.resolve([{ cantidad: '5.00' }])),
  };
  const dataSource = {
    transaction: jest.fn((cb: (m: typeof manager) => unknown) => cb(manager)),
    manager,
  };
  const auditoria = { create: jest.fn() };
  const service = new TrabajadoresService(
    {} as never,
    dataSource as never,
    auditoria as never,
    e.flags ?? FLAGS_ON,
  );
  return { service, guardados, auditoria, manager };
}

const TRABAJADOR = {
  id_trabajador: 3,
  id_empresa: 1,
  rut: '12345678-5',
  nombreCompleto: 'Ana Prueba',
  activo: true,
};

describe('sc-119 · TrabajadoresService', () => {
  it('con el flag apagado para la empresa responde 403 MODULO_DESACTIVADO', async () => {
    const { service } = crear({ flags: FLAGS_OFF });
    await expect(service.listar(ACTOR, {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    // el SUPERUSUARIO tampoco opera en una empresa con el módulo apagado
    const { service: s2 } = crear({
      flags: new FeatureFlagsService({
        FEATURE_TRABAJADORES_EMPRESA_2: 'true',
      }),
    });
    await expect(
      s2.asignarEquipos(
        3,
        { ids_unidades: [1] },
        { ...ACTOR, roles: ['SUPERUSUARIO'] },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('asigna equipos En bodega: estado, historial, movimiento y auditoría', async () => {
    const unidad = Object.assign(new UnidadEquipo(), {
      id_unidad: 10,
      id_empresa: 1,
      id_tipo_equipo: 2,
      serialNumber: 'ONT-0001',
      estado: 'En bodega',
      id_bodega_actual: 1,
      ubicacionFisica: 'Rack A',
    });
    const { service, guardados, auditoria } = crear({
      trabajador: TRABAJADOR,
      unidades: [unidad],
    });

    const r = await service.asignarEquipos(3, { ids_unidades: [10] }, ACTOR);

    expect(r.asignados).toEqual(['ONT-0001']);
    expect(unidad).toMatchObject({
      estado: ESTADO_ASIGNADO_TRABAJADOR,
      idTrabajadorAsignado: 3,
      id_bodega_actual: null,
      ubicacionFisica: null,
    });
    const historial = guardados.find((g) => g.entidad === HistorialEstado.name);
    expect(historial?.valor).toMatchObject({
      estadoAnterior: 'En bodega',
      estadoNuevo: ESTADO_ASIGNADO_TRABAJADOR,
    });
    const movimiento = guardados.find(
      (g) => g.entidad === MovimientoInventario.name,
    );
    expect(movimiento?.valor).toMatchObject({
      tipo_movimiento: MOVIMIENTO_ASIGNACION_TRABAJADOR,
      id_bodega_origen: 1,
      referencia_id: 3,
    });
    const [[log]] = auditoria.create.mock.calls as [
      [{ accion: string; valor_anterior: object; valor_nuevo: object }],
    ];
    expect(log.accion).toBe('CAMBIAR_ESTADO');
    expect(log.valor_anterior).toMatchObject({ estado: 'En bodega' });
    expect(log.valor_nuevo).toMatchObject({
      estado: ESTADO_ASIGNADO_TRABAJADOR,
      id_trabajador: 3,
    });
  });

  it('rechaza equipos que no están En bodega o de otra empresa (sin auditar)', async () => {
    const { service, auditoria } = crear({
      trabajador: TRABAJADOR,
      unidades: [
        {
          id_unidad: 10,
          id_empresa: 1,
          serialNumber: 'ONT-1',
          estado: 'Asignado a técnico',
        },
        {
          id_unidad: 11,
          id_empresa: 2,
          serialNumber: 'ONT-2',
          estado: 'En bodega',
        },
      ],
    });
    await expect(
      service.asignarEquipos(3, { ids_unidades: [10, 11] }, ACTOR),
    ).rejects.toThrow(/ONT-1.*Asignado a técnico.*#11 no existe/s);
    expect(auditoria.create).not.toHaveBeenCalled();
  });

  it('no asigna a un trabajador desactivado', async () => {
    const { service } = crear({
      trabajador: { ...TRABAJADOR, activo: false },
      unidades: [],
    });
    await expect(
      service.asignarEquipos(3, { ids_unidades: [10] }, ACTOR),
    ).rejects.toThrow('desactivado');
  });

  it('consumible: descuenta stock de la bodega y suma al saldo del trabajador', async () => {
    const stock = Object.assign(new StockConsumible(), {
      id_bodega: 1,
      id_tipo_equipo: 6,
      cantidad_disponible: '20.00',
    });
    const { service, auditoria, manager } = crear({
      trabajador: TRABAJADOR,
      bodega: {
        id_bodega: 1,
        id_empresa: 1,
        activa: true,
        nombre: 'Bodega Prueba',
      },
      tipo: {
        id_tipo_equipo: 6,
        nombre: 'Conector',
        requiereSerialNumber: false,
        unidadMedida: 'unidades',
      },
      stock,
    });

    const r = await service.asignarConsumible(
      3,
      { id_bodega: 1, id_tipo_equipo: 6, cantidad: 5 },
      ACTOR,
    );

    expect(stock.cantidad_disponible).toBe(15);
    expect(r).toMatchObject({ saldo_trabajador: 5, stock_bodega: 15 });
    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining('ON CONFLICT (id_trabajador, id_tipo_equipo)'),
      [3, 6, 5],
    );
    expect(auditoria.create).toHaveBeenCalledWith(
      expect.objectContaining({ accion: 'ASIGNAR_CONSUMIBLE_TRABAJADOR' }),
    );
  });

  it('consumible: stock insuficiente usa el mensaje de CU-62 y no toca nada', async () => {
    const { service, guardados } = crear({
      trabajador: TRABAJADOR,
      bodega: {
        id_bodega: 1,
        id_empresa: 1,
        activa: true,
        nombre: 'Bodega Prueba',
      },
      tipo: {
        id_tipo_equipo: 6,
        nombre: 'Conector',
        requiereSerialNumber: false,
        unidadMedida: 'unidades',
      },
      stock: { cantidad_disponible: 2 },
    });
    await expect(
      service.asignarConsumible(
        3,
        { id_bodega: 1, id_tipo_equipo: 6, cantidad: 5 },
        ACTOR,
      ),
    ).rejects.toThrow(
      'Stock insuficiente de [Conector] en [Bodega Prueba]. Disponible: 2 unidades.',
    );
    expect(guardados).toHaveLength(0);
  });

  it('consumible: rechaza tipos serializados', async () => {
    const { service } = crear({
      trabajador: TRABAJADOR,
      bodega: { id_bodega: 1, id_empresa: 1, activa: true, nombre: 'B' },
      tipo: { id_tipo_equipo: 1, nombre: 'ONT', requiereSerialNumber: true },
    });
    await expect(
      service.asignarConsumible(
        3,
        { id_bodega: 1, id_tipo_equipo: 1, cantidad: 1 },
        ACTOR,
      ),
    ).rejects.toThrow('no es un consumible');
  });

  it('devolución de consumible: no devuelve más de lo que tiene el trabajador', async () => {
    const { service } = crear({
      trabajador: TRABAJADOR,
      bodega: { id_bodega: 1, id_empresa: 1, activa: true, nombre: 'B' },
      tipo: {
        id_tipo_equipo: 6,
        nombre: 'Conector',
        requiereSerialNumber: false,
        unidadMedida: 'unidades',
      },
      saldo: { cantidad: '3.00' },
    });
    await expect(
      service.devolverConsumible(
        3,
        { id_bodega: 1, id_tipo_equipo: 6, cantidad: 4 },
        ACTOR,
      ),
    ).rejects.toThrow('El trabajador solo tiene 3 unidades de [Conector].');
  });

  it('devolución de consumible: resta del saldo y repone (o crea) el stock', async () => {
    const saldo = Object.assign(new InventarioTrabajador(), {
      cantidad: '3.00',
    });
    const { service, guardados } = crear({
      trabajador: TRABAJADOR,
      bodega: { id_bodega: 1, id_empresa: 1, activa: true, nombre: 'B' },
      tipo: {
        id_tipo_equipo: 6,
        nombre: 'Conector',
        requiereSerialNumber: false,
        unidadMedida: 'unidades',
      },
      saldo,
      stock: null,
    });
    const r = await service.devolverConsumible(
      3,
      { id_bodega: 1, id_tipo_equipo: 6, cantidad: 2 },
      ACTOR,
    );
    expect(r).toMatchObject({ saldo_trabajador: 1, stock_bodega: 2 });
    const stock = guardados.find((g) => g.entidad === StockConsumible.name);
    expect(stock?.valor).toMatchObject({
      id_bodega: 1,
      id_tipo_equipo: 6,
      cantidad_disponible: 2,
    });
  });

  it('devolución de equipo: vuelve a En bodega con bodega y ubicación', async () => {
    const unidad = Object.assign(new UnidadEquipo(), {
      id_unidad: 10,
      id_empresa: 1,
      serialNumber: 'ONT-0001',
      estado: ESTADO_ASIGNADO_TRABAJADOR,
      idTrabajadorAsignado: 3,
    });
    const { service, auditoria } = crear({
      trabajador: TRABAJADOR,
      unidades: [unidad],
      bodega: {
        id_bodega: 1,
        id_empresa: 1,
        activa: true,
        nombre: 'Bodega Prueba',
      },
    });
    await service.devolverEquipo(
      10,
      { id_bodega_destino: 1, ubicacion_fisica: 'Rack B' },
      ACTOR,
    );
    expect(unidad).toMatchObject({
      estado: 'En bodega',
      idTrabajadorAsignado: null,
      id_bodega_actual: 1,
      ubicacionFisica: 'Rack B',
    });
    expect(auditoria.create).toHaveBeenCalledTimes(1);
  });
});
