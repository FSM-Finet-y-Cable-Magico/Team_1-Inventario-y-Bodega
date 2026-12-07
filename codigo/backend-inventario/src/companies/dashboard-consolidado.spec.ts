import { CompaniesService } from './companies.service';
import {
  puedeVerDashboardConsolidado,
  usuariosDashboardConsolidado,
} from './dashboard-consolidado.config';

interface RespuestaDashboard {
  consolidado: boolean;
  dashboard_consolidado: { id_empresa: number }[];
}

// sc-126 · CU-15 · Dashboard consolidado solo para usuarios listados en configuración
describe('Dashboard consolidado (sc-126)', () => {
  const env = { DASHBOARD_CONSOLIDADO_USUARIOS: ' Jefe.Finet , ,gerente ' };
  const adminListado = {
    id_empresa: 1,
    nombre_usuario: 'jefe.finet',
    roles: ['ADMIN'],
  };

  describe('lista de usuarios', () => {
    it('por defecto está vacía', () => {
      expect(usuariosDashboardConsolidado({})).toEqual([]);
      expect(
        usuariosDashboardConsolidado({ DASHBOARD_CONSOLIDADO_USUARIOS: '  ' }),
      ).toEqual([]);
    });

    it('lee la variable de entorno separada por comas, sin mayúsculas ni vacíos', () => {
      expect(usuariosDashboardConsolidado(env)).toEqual([
        'jefe.finet',
        'gerente',
      ]);
    });

    it('solo un ADMIN listado puede ver el consolidado', () => {
      expect(puedeVerDashboardConsolidado(adminListado, env)).toBe(true);
      expect(
        puedeVerDashboardConsolidado(
          { ...adminListado, nombre_usuario: 'otro.admin' },
          env,
        ),
      ).toBe(false);
      expect(
        puedeVerDashboardConsolidado(
          { ...adminListado, roles: ['ADMIN_BODEGA'] },
          env,
        ),
      ).toBe(false);
      expect(puedeVerDashboardConsolidado(adminListado, {})).toBe(false);
      expect(puedeVerDashboardConsolidado(null, env)).toBe(false);
    });
  });

  describe('CompaniesService.getDashboard', () => {
    const repo = {} as never;
    let service: CompaniesService;

    beforeEach(() => {
      service = new CompaniesService(repo, repo, repo, repo, repo, repo);
      jest
        .spyOn(
          service as unknown as {
            getEstadisticasEmpresa: (id: number, nombre: string) => unknown;
          },
          'getEstadisticasEmpresa',
        )
        .mockImplementation((id: number, nombre: string) =>
          Promise.resolve({ id_empresa: id, empresa: nombre }),
        );
    });

    it('un ADMIN listado recibe ambas empresas', async () => {
      const r: RespuestaDashboard = await service.getDashboard(
        adminListado,
        env,
      );
      expect(r.consolidado).toBe(true);
      expect(r.dashboard_consolidado.map((e) => e.id_empresa)).toEqual([1, 2]);
    });

    it('un ADMIN fuera de la lista recibe solo su empresa', async () => {
      const r: RespuestaDashboard = await service.getDashboard(
        { id_empresa: 2, nombre_usuario: 'admin.cable', roles: ['ADMIN'] },
        env,
      );
      expect(r.consolidado).toBe(false);
      expect(r.dashboard_consolidado.map((e) => e.id_empresa)).toEqual([2]);
    });

    it('con la lista vacía nadie ve el consolidado', async () => {
      const r: RespuestaDashboard = await service.getDashboard(
        adminListado,
        {},
      );
      expect(r.consolidado).toBe(false);
      expect(r.dashboard_consolidado).toHaveLength(1);
    });
  });
});
