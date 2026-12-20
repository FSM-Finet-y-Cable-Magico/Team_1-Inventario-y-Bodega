import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { UnitsService } from './units.service';

// QA 2026-12 · reglas de "Cambiar estado" (PATCH /unidades/:id/cambiar-estado)
// - No permite "Dado de baja" (va por Registrar baja, con motivo y aprobación).
// - No permite "Asignado a técnico" (va por Salidas).
// - Volver a "En bodega" exige bodega de destino y la asigna.
// - El técnico solo cambia el estado de los equipos que tiene asignados.
// - El historial guarda el instante actual, sin convertirlo a hora de Chile.

type Where = Record<string, unknown>;
type Fila = Record<string, unknown>;

function repoEnMemoria(filas: Fila[]) {
  return {
    findOne: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve(
        filas.find((f) =>
          Object.entries(where).every(([k, v]) => f[k] === v),
        ) ?? null,
      ),
    ),
    save: jest.fn((x: Fila) => Promise.resolve(x)),
  };
}

const ADMIN = { id_usuario: 7, id_empresa: 1, roles: ['ADMIN'] };
const BODEGA = { id_usuario: 6, id_empresa: 1, roles: ['ADMIN_BODEGA'] };
const TECNICO = { id_usuario: 4, id_empresa: 1, roles: ['TECNICO_TERRENO'] };
const OTRO_TECNICO = {
  id_usuario: 5,
  id_empresa: 1,
  roles: ['TECNICO_TERRENO'],
};

function crear(unidad: Fila) {
  const bodegas = [
    { id_bodega: 1, id_empresa: 1, activa: true, nombre: 'Central' },
    { id_bodega: 2, id_empresa: 2, activa: true, nombre: 'Otra empresa' },
  ];
  const guardados: Fila[] = [];
  const queryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
    manager: {
      save: jest.fn((x: Fila) => {
        guardados.push({ ...x });
        return Promise.resolve(x);
      }),
    },
  };
  const service = new UnitsService(
    repoEnMemoria([unidad]) as never,
    { create: jest.fn((x: unknown) => x) } as never,
    {} as never,
    {
      createQueryRunner: () => queryRunner,
      getRepository: () => repoEnMemoria(bodegas),
    } as never,
    { create: jest.fn() } as never,
    {} as never,
    {} as never,
  );
  return { service, guardados };
}

// Llamada como la hace el controlador de "Cambiar estado"
function cambiar(
  service: UnitsService,
  nuevoEstado: string,
  actor: Fila,
  idBodegaDestino?: number,
  diagnostico?: string,
) {
  return service.transicionarEstado(
    1,
    nuevoEstado,
    actor,
    undefined,
    diagnostico,
    undefined,
    undefined,
    undefined,
    undefined,
    { forzar: true },
    { idBodegaDestino },
  );
}

const enBodega = () => ({
  id_unidad: 1,
  id_empresa: 1,
  estado: 'En bodega',
  id_bodega_actual: 1,
  serialNumber: 'QA-1',
});
const asignada = (idTecnico = 4) => ({
  id_unidad: 1,
  id_empresa: 1,
  estado: 'Asignado a técnico',
  id_bodega_actual: null,
  idTecnicoAsignado: idTecnico,
  serialNumber: 'QA-1',
});

describe('QA 2026-12 · Cambiar estado', () => {
  it('rechaza "Dado de baja" (debe usarse Registrar baja)', async () => {
    const { service, guardados } = crear(enBodega());
    await expect(cambiar(service, 'Dado de baja', ADMIN)).rejects.toThrow(
      BadRequestException,
    );
    expect(guardados).toHaveLength(0);
  });

  it('rechaza "Asignado a técnico" (debe usarse Salidas)', async () => {
    const { service } = crear(enBodega());
    await expect(
      cambiar(service, 'Asignado a técnico', BODEGA),
    ).rejects.toThrow(BadRequestException);
  });

  it('volver a "En bodega" sin bodega de destino se rechaza', async () => {
    const { service, guardados } = crear(asignada());
    await expect(cambiar(service, 'En bodega', BODEGA)).rejects.toThrow(
      'Debe seleccionar una bodega de destino',
    );
    expect(guardados).toHaveLength(0);
  });

  it('volver a "En bodega" asigna la bodega y libera al técnico', async () => {
    const { service, guardados } = crear(asignada());
    await cambiar(service, 'En bodega', BODEGA, 1);
    expect(guardados[0]).toMatchObject({
      estado: 'En bodega',
      id_bodega_actual: 1,
      idTecnicoAsignado: null,
    });
  });

  it('no acepta una bodega de otra empresa', async () => {
    const { service } = crear(asignada());
    await expect(cambiar(service, 'En bodega', BODEGA, 2)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('el técnico no puede cambiar un equipo que está en bodega', async () => {
    const { service } = crear(enBodega());
    await expect(
      cambiar(service, 'En préstamo externo', TECNICO),
    ).rejects.toThrow(ForbiddenException);
  });

  it('el técnico no puede cambiar un equipo asignado a otro técnico', async () => {
    const { service } = crear(asignada(4));
    await expect(
      cambiar(service, 'En revisión', OTRO_TECNICO, undefined, 'No enciende'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('el técnico sí cambia su propio equipo asignado', async () => {
    const { service, guardados } = crear(asignada(4));
    await cambiar(service, 'En revisión', TECNICO, undefined, 'No enciende');
    expect(guardados[0]).toMatchObject({ estado: 'En revisión' });
  });

  it('el historial guarda el instante actual (sin correrlo 3 horas)', async () => {
    const { service, guardados } = crear(asignada(4));
    const antes = Date.now();
    await cambiar(service, 'En revisión', TECNICO, undefined, 'No enciende');
    const historial = guardados.find((g) => 'fechaHora' in g) as {
      fechaHora: Date;
    };
    expect(historial.fechaHora.getTime()).toBeGreaterThanOrEqual(antes - 1000);
    expect(historial.fechaHora.getTime()).toBeLessThanOrEqual(
      Date.now() + 1000,
    );
  });

  it('la baja interna (Registrar baja) sigue funcionando', async () => {
    const { service, guardados } = crear(enBodega());
    await service.transicionarEstado(
      1,
      'Dado de baja',
      ADMIN,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { motivo: 'Falla irreparable' },
    );
    expect(guardados[0]).toMatchObject({
      estado: 'Dado de baja',
      motivoBaja: 'Falla irreparable',
    });
  });
});
