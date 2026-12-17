import { Injectable, Logger } from '@nestjs/common';

// Cliente mínimo de la API REST v3 de Shortcut. El token vive solo en el backend
// (SHORTCUT_API_TOKEN); el navegador nunca habla con Shortcut.

export interface HistoriaShortcut {
  id: number;
  app_url: string;
  workflow_state_id: number;
  archived: boolean;
  completed: boolean;
  comments?: ComentarioShortcut[];
}

export interface ComentarioShortcut {
  id: number;
  text: string;
  author_id: string | null;
  created_at: string;
  deleted?: boolean;
}

export class ShortcutNoConfigurado extends Error {
  constructor() {
    super(
      'La integración con Shortcut no está configurada (SHORTCUT_API_TOKEN).',
    );
  }
}

@Injectable()
export class ShortcutClient {
  private readonly logger = new Logger(ShortcutClient.name);
  private readonly base = (
    process.env.SHORTCUT_API_URL || 'https://api.app.shortcut.com/api/v3'
  ).replace(/\/$/, '');
  private estados: Map<number, string> | null = null;
  private estadoPorDefecto: number | null = null;
  private miembros = new Map<string, string>();

  get configurado(): boolean {
    return !!process.env.SHORTCUT_API_TOKEN;
  }

  private async llamar<T>(
    metodo: string,
    ruta: string,
    cuerpo?: unknown,
  ): Promise<T> {
    const token = process.env.SHORTCUT_API_TOKEN;
    if (!token) throw new ShortcutNoConfigurado();
    const res = await fetch(`${this.base}${ruta}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', 'Shortcut-Token': token },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(15000),
    });
    const texto = await res.text();
    if (!res.ok) {
      this.logger.warn(
        `Shortcut ${metodo} ${ruta} → ${res.status} ${texto.slice(0, 300)}`,
      );
      throw new Error(`Shortcut respondió ${res.status}`);
    }
    return (texto ? JSON.parse(texto) : null) as T;
  }

  crearHistoria(datos: {
    name: string;
    description: string;
    story_type: 'bug' | 'feature' | 'chore';
    labels: { name: string }[];
    epic_id?: number;
    group_id?: string;
    workflow_state_id?: number;
    external_links?: string[];
  }) {
    return this.llamar<HistoriaShortcut>('POST', '/stories', datos);
  }

  obtenerHistoria(id: number) {
    return this.llamar<HistoriaShortcut>('GET', `/stories/${id}`);
  }

  comentar(idHistoria: number, texto: string) {
    return this.llamar<ComentarioShortcut>(
      'POST',
      `/stories/${idHistoria}/comments`,
      {
        text: texto,
      },
    );
  }

  private async cargarWorkflows() {
    if (!this.estados) {
      const flujos = await this.llamar<
        { default_state_id: number; states: { id: number; name: string }[] }[]
      >('GET', '/workflows');
      this.estados = new Map(
        flujos.flatMap((f) => f.states.map((s) => [s.id, s.name])),
      );
      // Las solicitudes entran como "Recibida": se prefiere Backlog si el workflow lo tiene
      const backlog = flujos
        .flatMap((f) => f.states)
        .find((e) =>
          ['backlog', 'unscheduled'].includes(e.name.trim().toLowerCase()),
        );
      this.estadoPorDefecto =
        backlog?.id ?? flujos[0]?.default_state_id ?? null;
    }
  }

  // Nombre del estado del workflow (Backlog, To Do, In Progress, In Review, Done…)
  async nombreEstado(idEstado: number): Promise<string | null> {
    await this.cargarWorkflows();
    return this.estados!.get(idEstado) ?? null;
  }

  // Estado inicial de las historias nuevas: Backlog o el por defecto del workflow
  async estadoInicial(): Promise<number | null> {
    await this.cargarWorkflows();
    return this.estadoPorDefecto;
  }

  async nombreMiembro(id: string | null): Promise<string> {
    if (!id) return 'Equipo de desarrollo';
    if (!this.miembros.has(id)) {
      try {
        const m = await this.llamar<{ profile?: { name?: string } }>(
          'GET',
          `/members/${id}`,
        );
        this.miembros.set(id, m.profile?.name || 'Equipo de desarrollo');
      } catch {
        return 'Equipo de desarrollo';
      }
    }
    return this.miembros.get(id)!;
  }
}
