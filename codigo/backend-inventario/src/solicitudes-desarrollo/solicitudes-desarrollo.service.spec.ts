import { estadoDesdeShortcut } from './solicitudes-desarrollo.constantes';
import { SolicitudesDesarrolloService } from './solicitudes-desarrollo.service';

describe('Solicitudes de desarrollo', () => {
  it('traduce el estado de Shortcut al estado visible', () => {
    expect(estadoDesdeShortcut('Backlog', false)).toBe('Recibida');
    expect(estadoDesdeShortcut('In Progress', false)).toBe('En desarrollo');
    expect(estadoDesdeShortcut('Done', false)).toBe('Resuelta');
    expect(estadoDesdeShortcut('Done', true)).toBe('Cerrada sin cambios');
    expect(estadoDesdeShortcut('Otro', false)).toBe('Recibida');
  });

  function armar(comentarios: any[], estadoShortcut = 'In Progress') {
    const consultas: { sql: string; params: any[] }[] = [];
    const dataSource = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        consultas.push({ sql, params });
        if (sql.includes('SELECT shortcut_comment_id'))
          return [{ shortcut_comment_id: 5 }];
        return [];
      }),
    };
    const shortcut = {
      configurado: true,
      obtenerHistoria: jest.fn(async () => ({
        id: 99,
        workflow_state_id: 1,
        archived: false,
        comments: comentarios,
      })),
      nombreEstado: jest.fn(async () => estadoShortcut),
      nombreMiembro: jest.fn(async () => 'Javier'),
    };
    const svc = new SolicitudesDesarrolloService(
      dataSource as any,
      shortcut as any,
    );
    return { svc, consultas };
  }

  it('importa solo comentarios [cliente] nuevos y avisa el cambio de estado', async () => {
    const { svc, consultas } = armar([
      {
        id: 5,
        text: '[cliente] ya importado',
        author_id: 'a',
        created_at: '2026-12-17',
      },
      {
        id: 6,
        text: 'comentario interno',
        author_id: 'a',
        created_at: '2026-12-17',
      },
      {
        id: 7,
        text: '[Cliente]  Lo vemos esta semana',
        author_id: 'a',
        created_at: '2026-12-17',
      },
    ]);
    const cambios = await svc.sincronizar({
      id_solicitud: 1,
      shortcut_id: 99,
      estado: 'Recibida',
      titulo: 'X',
      id_empresa: 1,
    });
    expect(cambios).toBe(true);
    const insertados = consultas.filter((c) =>
      c.sql.includes('INSERT INTO solicitud_desarrollo_comentario'),
    );
    expect(insertados).toHaveLength(1);
    expect(insertados[0].params).toEqual([
      1,
      'Javier',
      'Lo vemos esta semana',
      7,
      '2026-12-17',
    ]);
    const avisos = consultas.filter((c) =>
      c.sql.includes('INSERT INTO notificacion'),
    );
    expect(avisos.map((a) => a.params[1])).toEqual([
      'Nueva respuesta en la solicitud #1: X',
      'Solicitud #1 "X" pasó a En desarrollo.',
    ]);
    const update = consultas.find((c) =>
      c.sql.includes('UPDATE solicitud_desarrollo'),
    )!;
    expect(update.params[1]).toBe('En desarrollo');
  });

  it('rechaza el webhook sin el token configurado', async () => {
    process.env.SHORTCUT_WEBHOOK_TOKEN = 'secreto';
    const { svc } = armar([]);
    await expect(svc.recibirWebhook('otro', {})).rejects.toThrow(/Token/);
    await expect(
      svc.recibirWebhook('secreto', { actions: [] }),
    ).resolves.toEqual({ actualizadas: 0 });
    delete process.env.SHORTCUT_WEBHOOK_TOKEN;
  });
});
