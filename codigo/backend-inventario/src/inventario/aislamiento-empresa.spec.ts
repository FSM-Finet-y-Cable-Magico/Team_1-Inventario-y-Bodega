import { existsSync, mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { NotFoundException } from '@nestjs/common';
import { UnitsService } from './units.service';
import { CatalogService } from './catalog.service';

// sc-128 · Aislamiento por empresa en endpoints de inventario por :id
// - PATCH /unidades/:id/cambiar-estado (CU-35) no validaba la empresa.
// - POST /catalogo/:id/ficha-tecnica (CU-29) no validaba la empresa.

type Where = Record<string, unknown>;

// Repositorio en memoria que respeta el filtro `where` como lo haría TypeORM
function repoEnMemoria<T extends Record<string, unknown>>(filas: T[]) {
  return {
    findOne: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve(
        filas.find((f) =>
          Object.entries(where).every(([k, v]) => f[k] === v),
        ) ?? null,
      ),
    ),
    save: jest.fn((x: T) => Promise.resolve(x)),
  };
}

const ACTOR_FINET = { id_usuario: 7, id_empresa: 1, roles: ['ADMIN'] };
const ACTOR_CABLE = { id_usuario: 8, id_empresa: 2, roles: ['ADMIN'] };

describe('sc-128 · cambiar estado de una unidad de otra empresa', () => {
  function crear() {
    const unidadCable = {
      id_unidad: 36,
      id_empresa: 2,
      estado: 'Instalado en cliente',
      serialNumber: 'CABLE-0036',
    };
    const unitRepository = repoEnMemoria([unidadCable]);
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
    return { service, guardados, unidadCable };
  }

  it('un ADMIN de Finet recibe 404 y la unidad de Cable no cambia', async () => {
    const { service, guardados, unidadCable } = crear();
    await expect(
      service.transicionarEstado(
        36,
        'En revisión',
        ACTOR_FINET,
        undefined,
        'No enciende',
      ),
    ).rejects.toThrow(NotFoundException);
    expect(guardados).toHaveLength(0);
    expect(unidadCable.estado).toBe('Instalado en cliente');
  });

  it('el ADMIN de Cable sí puede cambiar el estado de su unidad', async () => {
    const { service, guardados } = crear();
    await service.transicionarEstado(
      36,
      'En revisión',
      ACTOR_CABLE,
      undefined,
      'No enciende',
    );
    expect(guardados[0]).toMatchObject({ estado: 'En revisión' });
  });

  it('un actor sin empresa recibe 404', async () => {
    const { service } = crear();
    await expect(
      service.transicionarEstado(36, 'En revisión', { id_usuario: 1 }),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('sc-128 · adjuntar ficha técnica a un tipo de otra empresa', () => {
  function crear() {
    const tipoCable = {
      id_tipo_equipo: 9,
      id_empresa: 2,
      fichaTecnicaPdfUrl: null as string | null,
      fichaTecnicaNombre: null as string | null,
    };
    const catalogRepository = repoEnMemoria([tipoCable]);
    const service = new CatalogService(
      catalogRepository as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const dir = mkdtempSync(join(tmpdir(), 'sc128-'));
    const subido = join(dir, '9-123.pdf');
    writeFileSync(subido, '%PDF-1.4 prueba');
    return { service, tipoCable, subido };
  }

  it('un ADMIN de Finet recibe 404, el tipo no cambia y se borra lo subido', async () => {
    const { service, tipoCable, subido } = crear();
    await expect(
      service.adjuntarPdfPath('9', subido, 'ficha.pdf', ACTOR_FINET.id_empresa),
    ).rejects.toThrow(NotFoundException);
    expect(tipoCable.fichaTecnicaPdfUrl).toBeNull();
    expect(existsSync(subido)).toBe(false);
  });

  it('el ADMIN de Cable adjunta la ficha a su tipo', async () => {
    const { service, tipoCable, subido } = crear();
    await service.adjuntarPdfPath(
      '9',
      subido,
      'ficha.pdf',
      ACTOR_CABLE.id_empresa,
    );
    expect(tipoCable.fichaTecnicaPdfUrl).toBe(subido);
    expect(existsSync(subido)).toBe(true);
  });
});
