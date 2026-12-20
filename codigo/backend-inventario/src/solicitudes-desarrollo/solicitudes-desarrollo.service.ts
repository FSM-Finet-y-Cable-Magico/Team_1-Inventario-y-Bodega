import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { EMPRESAS } from '../companies/companies.service';
import { ShortcutClient } from './shortcut.client';
import {
  ComentarSolicitudDto,
  CrearSolicitudDto,
} from './dto/crear-solicitud.dto';
import {
  ESTADO_PENDIENTE_ENVIO,
  ESTADOS_FINALES,
  PREFIJO_CLIENTE,
  TIPOS_SOLICITUD,
  estadoDesdeShortcut,
} from './solicitudes-desarrollo.constantes';

// Solicitudes de desarrollo: los usuarios reportan errores o piden cambios desde
// Inventario; cada solicitud se crea como historia en Shortcut y su estado y los
// comentarios marcados con [cliente] vuelven solos (webhook + revisión periódica).

export interface ActorSolicitud {
  id_usuario: number;
  id_empresa: number;
  nombre_usuario?: string;
  roles?: string[];
}

const INTERVALO_SINCRONIZACION_MS = 15 * 60 * 1000;
const FRESCURA_DETALLE_MS = 60 * 1000;
const MAX_CAMPO = 2000;

@Injectable()
export class SolicitudesDesarrolloService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(SolicitudesDesarrolloService.name);
  private temporizador: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly shortcut: ShortcutClient,
  ) {}

  onModuleInit() {
    if (!this.shortcut.configurado || process.env.NODE_ENV === 'test') return;
    this.temporizador = setInterval(() => {
      this.sincronizarPendientes().catch((e) =>
        this.logger.warn(`Sincronización con Shortcut falló: ${e}`),
      );
    }, INTERVALO_SINCRONIZACION_MS);
    this.temporizador.unref?.();
  }

  onModuleDestroy() {
    if (this.temporizador) clearInterval(this.temporizador);
  }

  // ---------------------------------------------------------------- consultas

  async listar(actor: ActorSolicitud, filtros: { mias?: boolean }) {
    const params: unknown[] = [actor.id_empresa];
    let filtro = '';
    if (filtros.mias) {
      params.push(actor.id_usuario);
      filtro = 'AND s.id_usuario = $2';
    }
    const filas: any[] = await this.dataSource.query(
      `SELECT s.id_solicitud, s.tipo, s.titulo, s.seccion, s.urgencia, s.estado,
              s.autor_nombre, s.autor_usuario, s.id_usuario, s.shortcut_id, s.fecha_creacion,
              s.fecha_actualizacion,
              (SELECT COUNT(*)::int FROM solicitud_desarrollo_comentario c
                WHERE c.id_solicitud = s.id_solicitud) AS comentarios
         FROM solicitud_desarrollo s
        WHERE s.id_empresa = $1 ${filtro}
        ORDER BY s.fecha_creacion DESC
        LIMIT 500`,
      params,
    );
    return filas.map((f) => ({
      ...f,
      tipo_nombre: TIPOS_SOLICITUD[f.tipo]?.nombre ?? f.tipo,
      es_mia: f.id_usuario === actor.id_usuario,
    }));
  }

  private async fila(id: number, actor: ActorSolicitud) {
    const [s] = await this.dataSource.query(
      `SELECT * FROM solicitud_desarrollo WHERE id_solicitud = $1`,
      [id],
    );
    if (!s) throw new NotFoundException('La solicitud no existe.');
    if (s.id_empresa !== actor.id_empresa) {
      throw new ForbiddenException('La solicitud pertenece a otra empresa.');
    }
    return s;
  }

  async obtener(id: number, actor: ActorSolicitud) {
    let s = await this.fila(id, actor);
    const reciente =
      s.ultima_sincronizacion &&
      Date.now() - new Date(s.ultima_sincronizacion).getTime() <
        FRESCURA_DETALLE_MS;
    if (s.shortcut_id && !reciente && this.shortcut.configurado) {
      await this.sincronizar(s).catch((e) =>
        this.logger.warn(`No se pudo actualizar la solicitud ${id}: ${e}`),
      );
      s = await this.fila(id, actor);
    }
    const comentarios = await this.dataSource.query(
      `SELECT id_comentario, autor, origen, texto, fecha, id_usuario
         FROM solicitud_desarrollo_comentario
        WHERE id_solicitud = $1 ORDER BY fecha ASC, id_comentario ASC`,
      [id],
    );
    const tipo = TIPOS_SOLICITUD[s.tipo];
    return {
      id_solicitud: s.id_solicitud,
      tipo: s.tipo,
      tipo_nombre: tipo?.nombre ?? s.tipo,
      titulo: s.titulo,
      seccion: s.seccion,
      urgencia: s.urgencia,
      estado: s.estado,
      autor_nombre: s.autor_nombre,
      autor_usuario: s.autor_usuario,
      es_mia: s.id_usuario === actor.id_usuario,
      campos: (tipo?.campos ?? [])
        .map((c) => ({
          etiqueta: c.etiqueta,
          valor: s.detalle?.[c.clave] ?? '',
        }))
        .filter((c) => c.valor),
      contexto: s.contexto,
      shortcut_id: s.shortcut_id,
      error_envio: s.error_envio,
      fecha_creacion: s.fecha_creacion,
      fecha_actualizacion: s.fecha_actualizacion,
      comentarios,
    };
  }

  // ---------------------------------------------------------------- creación

  private async nombreAutor(actor: ActorSolicitud): Promise<string> {
    try {
      const [u] = await this.dataSource.query(
        `SELECT nombre_completo FROM usuario WHERE id_usuario = $1`,
        [actor.id_usuario],
      );
      if (u?.nombre_completo) return String(u.nombre_completo).slice(0, 150);
    } catch {
      /* cuentas centralizadas en CRM: se usa el nombre de usuario */
    }
    return actor.nombre_usuario || `Usuario ${actor.id_usuario}`;
  }

  private validarDetalle(dto: CrearSolicitudDto): Record<string, string> {
    const tipo = TIPOS_SOLICITUD[dto.tipo];
    const limpio: Record<string, string> = {};
    for (const campo of tipo.campos) {
      const valor = String(dto.detalle?.[campo.clave] ?? '').trim();
      if (campo.obligatorio && !valor) {
        throw new BadRequestException(`Complete el campo "${campo.etiqueta}".`);
      }
      if (valor.length > MAX_CAMPO) {
        throw new BadRequestException(
          `El campo "${campo.etiqueta}" no puede superar ${MAX_CAMPO} caracteres.`,
        );
      }
      if (valor) limpio[campo.clave] = valor;
    }
    return limpio;
  }

  private limpiarContexto(contexto?: Record<string, string>) {
    if (!contexto) return null;
    const permitido = ['pagina', 'navegador', 'pantalla', 'version'];
    const out: Record<string, string> = {};
    for (const k of permitido) {
      if (contexto[k]) out[k] = String(contexto[k]).slice(0, 300);
    }
    return out;
  }

  async crear(dto: CrearSolicitudDto, actor: ActorSolicitud) {
    const detalle = this.validarDetalle(dto);
    const autor = await this.nombreAutor(actor);
    const [{ id_solicitud }] = await this.dataSource.query(
      `INSERT INTO solicitud_desarrollo
         (id_empresa, id_usuario, autor_nombre, autor_usuario, tipo, titulo, seccion,
          urgencia, detalle, contexto, estado)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id_solicitud`,
      [
        actor.id_empresa,
        actor.id_usuario,
        autor,
        actor.nombre_usuario ?? null,
        dto.tipo,
        dto.titulo.trim(),
        dto.seccion?.trim() || null,
        dto.urgencia,
        JSON.stringify(detalle),
        JSON.stringify(this.limpiarContexto(dto.contexto)),
        ESTADO_PENDIENTE_ENVIO,
      ],
    );
    await this.enviar(id_solicitud);
    return this.obtener(id_solicitud, actor);
  }

  async reintentar(id: number, actor: ActorSolicitud) {
    const s = await this.fila(id, actor);
    if (s.shortcut_id) return this.obtener(id, actor);
    await this.enviar(id);
    return this.obtener(id, actor);
  }

  private descripcion(s: any): string {
    const tipo = TIPOS_SOLICITUD[s.tipo];
    const empresa =
      EMPRESAS.find((e) => e.id === s.id_empresa)?.nombre ??
      `Empresa ${s.id_empresa}`;
    const lineas = [
      `**Solicitud #${s.id_solicitud} creada desde Inventario** · ${tipo?.nombre ?? s.tipo}`,
      '',
      `- Empresa: ${empresa}`,
      `- Creada por: ${s.autor_nombre}${s.autor_usuario ? ` (${s.autor_usuario})` : ''}`,
      `- Sección: ${s.seccion || 'No indicada'}`,
      `- Urgencia: ${s.urgencia}`,
    ];
    for (const campo of tipo?.campos ?? []) {
      const valor = s.detalle?.[campo.clave];
      if (valor) lineas.push('', `### ${campo.etiqueta}`, valor);
    }
    const ctx = s.contexto ?? {};
    if (Object.keys(ctx).length) {
      lineas.push('', '### Contexto automático');
      if (ctx.pagina) lineas.push(`- Página: ${ctx.pagina}`);
      if (ctx.pantalla) lineas.push(`- Pantalla: ${ctx.pantalla}`);
      if (ctx.navegador) lineas.push(`- Navegador: ${ctx.navegador}`);
      if (ctx.version) lineas.push(`- Versión: ${ctx.version}`);
    }
    lineas.push(
      '',
      '---',
      '_Para responder al usuario en Inventario, escriba un comentario que empiece con `[cliente]`. El resto de los comentarios es interno._',
    );
    return lineas.join('\n');
  }

  private async enviar(id: number) {
    const [s] = await this.dataSource.query(
      `SELECT * FROM solicitud_desarrollo WHERE id_solicitud = $1`,
      [id],
    );
    if (!s || s.shortcut_id) return;
    try {
      const tipo = TIPOS_SOLICITUD[s.tipo];
      const labels = [{ name: 'reportado-por-cliente' }];
      if (s.id_empresa === 1) labels.push({ name: 'isp:finet' });
      if (s.id_empresa === 2) labels.push({ name: 'isp:cable-magico' });
      const epic = Number(process.env.SHORTCUT_EPIC_ID) || undefined;
      const estadoInicial =
        Number(process.env.SHORTCUT_ESTADO_INICIAL) ||
        (await this.shortcut.estadoInicial()) ||
        undefined;
      const historia = await this.shortcut.crearHistoria({
        name: `[Inventario] ${s.titulo}`.slice(0, 512),
        description: this.descripcion(s),
        story_type: tipo?.storyType ?? 'feature',
        labels,
        ...(epic ? { epic_id: epic } : {}),
        ...(process.env.SHORTCUT_GROUP_ID
          ? { group_id: process.env.SHORTCUT_GROUP_ID }
          : {}),
        ...(estadoInicial ? { workflow_state_id: estadoInicial } : {}),
      });
      const nombreEstado = await this.shortcut
        .nombreEstado(historia.workflow_state_id)
        .catch(() => null);
      await this.dataSource.query(
        `UPDATE solicitud_desarrollo
            SET shortcut_id = $2, shortcut_url = $3, shortcut_estado = $4, estado = $5,
                error_envio = NULL, ultima_sincronizacion = now(), fecha_actualizacion = now()
          WHERE id_solicitud = $1`,
        [
          id,
          historia.id,
          historia.app_url,
          nombreEstado,
          estadoDesdeShortcut(nombreEstado, historia.archived),
        ],
      );
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : String(e);
      this.logger.warn(
        `Solicitud ${id} no se pudo enviar a Shortcut: ${mensaje}`,
      );
      await this.dataSource.query(
        `UPDATE solicitud_desarrollo SET error_envio = $2, fecha_actualizacion = now()
          WHERE id_solicitud = $1`,
        [id, mensaje.slice(0, 300)],
      );
    }
  }

  // -------------------------------------------------------------- comentarios

  async comentar(id: number, dto: ComentarSolicitudDto, actor: ActorSolicitud) {
    const s = await this.fila(id, actor);
    const texto = dto.texto.trim();
    if (!texto) throw new BadRequestException('El comentario está vacío.');
    const autor = await this.nombreAutor(actor);
    let idShortcut: number | null = null;
    if (s.shortcut_id && this.shortcut.configurado) {
      try {
        const c = await this.shortcut.comentar(
          s.shortcut_id,
          `**${autor}** (desde Inventario):\n\n${texto}`,
        );
        idShortcut = c.id;
      } catch (e) {
        this.logger.warn(
          `Comentario de la solicitud ${id} no llegó a Shortcut: ${e}`,
        );
      }
    }
    await this.dataSource.query(
      `INSERT INTO solicitud_desarrollo_comentario
         (id_solicitud, autor, id_usuario, origen, texto, shortcut_comment_id)
       VALUES ($1, $2, $3, 'usuario', $4, $5)`,
      [id, autor, actor.id_usuario, texto, idShortcut],
    );
    await this.dataSource.query(
      `UPDATE solicitud_desarrollo SET fecha_actualizacion = now() WHERE id_solicitud = $1`,
      [id],
    );
    return this.obtener(id, actor);
  }

  // ------------------------------------------------------------ sincronización

  async sincronizar(s: any): Promise<boolean> {
    const historia = await this.shortcut.obtenerHistoria(s.shortcut_id);
    const nombreEstado = await this.shortcut
      .nombreEstado(historia.workflow_state_id)
      .catch(() => null);
    const estado = estadoDesdeShortcut(nombreEstado, historia.archived);
    let cambios = false;

    const existentes: { shortcut_comment_id: number }[] =
      await this.dataSource.query(
        `SELECT shortcut_comment_id FROM solicitud_desarrollo_comentario
        WHERE id_solicitud = $1 AND shortcut_comment_id IS NOT NULL`,
        [s.id_solicitud],
      );
    const vistos = new Set(
      existentes.map((c) => Number(c.shortcut_comment_id)),
    );
    for (const c of historia.comments ?? []) {
      if (c.deleted || vistos.has(c.id) || !PREFIJO_CLIENTE.test(c.text ?? ''))
        continue;
      const texto = c.text.replace(PREFIJO_CLIENTE, '').trim();
      if (!texto) continue;
      const autor = await this.shortcut.nombreMiembro(c.author_id);
      await this.dataSource.query(
        `INSERT INTO solicitud_desarrollo_comentario
           (id_solicitud, autor, origen, texto, shortcut_comment_id, fecha)
         VALUES ($1, $2, 'equipo', $3, $4, $5)
         ON CONFLICT DO NOTHING`,
        [s.id_solicitud, autor, texto, c.id, c.created_at],
      );
      cambios = true;
      await this.notificar(
        s,
        `Nueva respuesta en la solicitud #${s.id_solicitud}: ${s.titulo}`,
        `com-${c.id}`,
      );
    }

    if (estado !== s.estado) {
      cambios = true;
      await this.notificar(
        s,
        `Solicitud #${s.id_solicitud} "${s.titulo}" pasó a ${estado}.`,
        `estado-${estado}`,
      );
    }
    await this.dataSource.query(
      `UPDATE solicitud_desarrollo
          SET estado = $2, shortcut_estado = $3, ultima_sincronizacion = now()
              ${cambios ? ', fecha_actualizacion = now()' : ''}
        WHERE id_solicitud = $1`,
      [s.id_solicitud, estado, nombreEstado],
    );
    return cambios;
  }

  // Aviso en la campana (CU-96) para la empresa de la solicitud
  private async notificar(s: any, descripcion: string, sufijo: string) {
    try {
      await this.dataSource.query(
        `INSERT INTO notificacion (tipo, id_empresa, descripcion, clave_dedupe)
         VALUES ('Solicitud de desarrollo', $1, $2, $3)
         ON CONFLICT (clave_dedupe) DO NOTHING`,
        [
          s.id_empresa,
          descripcion.slice(0, 150),
          `SOLICITUD:${s.id_solicitud}:${sufijo}`.slice(0, 120),
        ],
      );
    } catch (e) {
      this.logger.warn(`No se pudo crear la notificación: ${e}`);
    }
  }

  async sincronizarPendientes() {
    if (!this.shortcut.configurado) return { revisadas: 0, enviadas: 0 };
    const sinEnviar: { id_solicitud: number }[] = await this.dataSource.query(
      `SELECT id_solicitud FROM solicitud_desarrollo
        WHERE shortcut_id IS NULL AND fecha_creacion > now() - interval '30 days'`,
    );
    for (const s of sinEnviar) await this.enviar(s.id_solicitud);
    const abiertas: any[] = await this.dataSource.query(
      `SELECT * FROM solicitud_desarrollo
        WHERE shortcut_id IS NOT NULL
          AND (estado <> ALL($1) OR fecha_actualizacion > now() - interval '7 days')`,
      [ESTADOS_FINALES],
    );
    for (const s of abiertas) {
      await this.sincronizar(s).catch((e) =>
        this.logger.warn(`Solicitud ${s.id_solicitud}: ${e}`),
      );
    }
    return { revisadas: abiertas.length, enviadas: sinEnviar.length };
  }

  // Webhook de Shortcut: se actualizan solo las historias mencionadas en el evento
  async recibirWebhook(token: string | undefined, cuerpo: any) {
    const esperado = process.env.SHORTCUT_WEBHOOK_TOKEN;
    if (!esperado || token !== esperado) {
      throw new ForbiddenException('Token de webhook inválido.');
    }
    const ids = new Set<number>();
    for (const a of cuerpo?.actions ?? []) {
      if (a?.entity_type === 'story' && Number.isInteger(a.id)) ids.add(a.id);
      if (Number.isInteger(a?.story_id)) ids.add(a.story_id);
    }
    for (const r of cuerpo?.references ?? []) {
      if (r?.entity_type === 'story' && Number.isInteger(r.id)) ids.add(r.id);
    }
    if (!ids.size) return { actualizadas: 0 };
    const filas: any[] = await this.dataSource.query(
      `SELECT * FROM solicitud_desarrollo WHERE shortcut_id = ANY($1)`,
      [[...ids]],
    );
    for (const s of filas) {
      await this.sincronizar(s).catch((e) =>
        this.logger.warn(`Webhook, solicitud ${s.id_solicitud}: ${e}`),
      );
    }
    return { actualizadas: filas.length };
  }
}
