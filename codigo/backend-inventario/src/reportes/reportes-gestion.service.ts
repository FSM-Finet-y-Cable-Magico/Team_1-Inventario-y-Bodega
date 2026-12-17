import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

// Producción 2026-12 · reportes de gestión pedidos por Finet:
// - Compras y gasto: lo recibido por órdenes de ingreso, con su valor (CLP neto).
// - Enviado vs instalado: de lo que salió a técnicos, cuánto se instaló o usó.
// - Bajas valorizadas: equipos dados de baja y su valor de compra.
// - Consumo valorizado: consumibles usados en cierres de OT por su costo promedio.
// El valor de compra existe desde este cambio: lo anterior aparece "sin valor".

export type ActorGestion = { id_usuario: number; id_empresa?: number };

export interface FiltrosGestion {
  anio?: number;
  fecha_desde?: string;
  fecha_hasta?: string;
  id_tipo_equipo?: number;
  id_proveedor?: number;
  id_tecnico?: number;
  motivo?: string;
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const ZONA = 'America/Santiago';
const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const num = (v: unknown): number =>
  v === null || v === undefined ? 0 : Number(v);
const redondear = (v: number): number => Math.round(v);

@Injectable()
export class ReportesGestionService {
  constructor(private readonly dataSource: DataSource) {}

  private empresa(actor: ActorGestion): number {
    if (!actor.id_empresa) {
      throw new BadRequestException(
        'El usuario no tiene una empresa asignada.',
      );
    }
    return actor.id_empresa;
  }

  // Rango de fechas (YYYY-MM-DD, hora de Chile). Por defecto: el año en curso.
  rango(filtros: FiltrosGestion): { desde: string; hasta: string } {
    const hoy = new Date().toLocaleDateString('en-CA', { timeZone: ZONA });
    const desde = filtros.fecha_desde || `${hoy.slice(0, 4)}-01-01`;
    const hasta = filtros.fecha_hasta || hoy;
    if (!FECHA.test(desde) || !FECHA.test(hasta)) {
      throw new BadRequestException(
        'Las fechas deben tener formato YYYY-MM-DD.',
      );
    }
    if (desde > hasta) {
      throw new BadRequestException(
        'La fecha de inicio no puede ser posterior a la fecha de fin.',
      );
    }
    return { desde, hasta };
  }

  // ---------- Compras y gasto ----------
  async compras(filtros: FiltrosGestion, actor: ActorGestion) {
    const idEmpresa = this.empresa(actor);
    const anioActual = Number(
      new Date().toLocaleDateString('en-CA', { timeZone: ZONA }).slice(0, 4),
    );
    const anio = filtros.anio ? Number(filtros.anio) : anioActual;
    if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) {
      throw new BadRequestException('El año no es válido.');
    }
    const params: unknown[] = [idEmpresa];
    let extra = '';
    if (filtros.id_tipo_equipo) {
      params.push(Number(filtros.id_tipo_equipo));
      extra += ` AND r.id_tipo_equipo = $${params.length}`;
    }
    if (filtros.id_proveedor) {
      params.push(Number(filtros.id_proveedor));
      extra += ` AND oi.id_proveedor = $${params.length}`;
    }
    const base = `FROM orden_ingreso_recepcion r
      JOIN orden_ingreso oi ON oi.id_orden = r.id_orden
      LEFT JOIN tipo_equipo t ON t.id_tipo_equipo = r.id_tipo_equipo
      LEFT JOIN proveedor p ON p.id_proveedor = oi.id_proveedor
      WHERE r.id_empresa = $1${extra}`;

    const filasRaw: any[] = await this.dataSource.query(
      `SELECT r.fecha_recepcion::text AS fecha, oi.correlativo, oi.numero_documento,
              p.nombre_comercial AS proveedor, t.nombre AS tipo, t.unidad_medida,
              SUM(r.cantidad) AS cantidad, MAX(r.valor_unitario) AS costo_unitario,
              SUM(r.cantidad * r.valor_unitario) AS total,
              BOOL_OR(r.valor_unitario IS NULL) AS sin_valor
       ${base} AND EXTRACT(YEAR FROM r.fecha_recepcion) = $${params.length + 1}
       GROUP BY r.fecha_recepcion, oi.correlativo, oi.numero_documento, p.nombre_comercial, t.nombre, t.unidad_medida
       ORDER BY r.fecha_recepcion DESC, oi.correlativo DESC`,
      [...params, anio],
    );
    const porAnio: any[] = await this.dataSource.query(
      `SELECT EXTRACT(YEAR FROM r.fecha_recepcion)::int AS anio,
              EXTRACT(MONTH FROM r.fecha_recepcion)::int AS mes,
              SUM(r.cantidad) AS cantidad,
              COALESCE(SUM(r.cantidad * r.valor_unitario), 0) AS total,
              SUM(CASE WHEN r.valor_unitario IS NULL THEN r.cantidad ELSE 0 END) AS sin_valor
       ${base} AND EXTRACT(YEAR FROM r.fecha_recepcion) IN ($${params.length + 1}, $${params.length + 2})
       GROUP BY 1, 2`,
      [...params, anio, anio - 1],
    );

    const por_mes = MESES.map((nombre, i) => {
      const f = porAnio.find((x) => x.anio === anio && x.mes === i + 1);
      return {
        mes: i + 1,
        nombre_mes: nombre,
        cantidad: num(f?.cantidad),
        total: redondear(num(f?.total)),
      };
    });
    const sumar = (a: number, campo: string) =>
      porAnio
        .filter((x) => x.anio === a)
        .reduce((s, x) => s + num(x[campo]), 0);

    const filas = filasRaw.map((f) => ({
      fecha: f.fecha,
      mes: MESES[Number(f.fecha.slice(5, 7)) - 1],
      orden: f.correlativo,
      factura: f.numero_documento,
      proveedor: f.proveedor ?? '-',
      tipo: f.tipo ?? '-',
      cantidad: num(f.cantidad),
      costo_unitario: f.sin_valor ? null : redondear(num(f.costo_unitario)),
      total: f.sin_valor ? null : redondear(num(f.total)),
    }));

    return {
      resumen: {
        anio,
        total: redondear(sumar(anio, 'total')),
        cantidad: sumar(anio, 'cantidad'),
        cantidad_sin_valor: sumar(anio, 'sin_valor'),
        total_anio_anterior: redondear(sumar(anio - 1, 'total')),
      },
      por_mes,
      filas,
    };
  }

  // ---------- Enviado a terreno vs instalado/usado ----------
  async terreno(filtros: FiltrosGestion, actor: ActorGestion) {
    const idEmpresa = this.empresa(actor);
    const { desde, hasta } = this.rango(filtros);
    const params: unknown[] = [idEmpresa, desde, hasta];
    let extraSalida = '';
    let extraCierre = '';
    if (filtros.id_tecnico) {
      params.push(Number(filtros.id_tecnico));
      extraSalida += ` AND sb.id_tecnico = $${params.length}`;
      extraCierre += ` AND ic.id_tecnico = $${params.length}`;
    }
    let extraTipoEq = '';
    let extraTipoCons = '';
    let extraTipoCierre = '';
    if (filtros.id_tipo_equipo) {
      params.push(Number(filtros.id_tipo_equipo));
      extraTipoEq = ` AND u.id_tipo_equipo = $${params.length}`;
      extraTipoCons = ` AND sd.id_tipo_equipo = $${params.length}`;
      extraTipoCierre = ` AND (d->>'id_tipo_equipo')::int = $${params.length}`;
    }
    const enRango = (col: string) =>
      `(${col} AT TIME ZONE '${ZONA}')::date BETWEEN $2::date AND $3::date`;

    // Equipos: cada unidad que salió a un técnico en el período y qué pasó con ella
    const equipos: any[] = await this.dataSource.query(
      `SELECT sb.id_tecnico, u.id_tipo_equipo,
              COUNT(*) AS enviados,
              COUNT(*) FILTER (WHERE u.estado = 'Instalado en cliente' OR EXISTS (
                SELECT 1 FROM historial_estado_equipo h
                WHERE h.id_unidad = u.id_unidad AND h.estado_nuevo = 'Instalado en cliente'
                  AND h.fecha_hora >= (sb.fecha_hora AT TIME ZONE 'UTC') - INTERVAL '1 minute')) AS instalados,
              COUNT(*) FILTER (WHERE u.estado = 'Asignado a técnico') AS en_poder,
              COUNT(*) FILTER (WHERE u.estado = 'Dado de baja') AS bajas
       FROM salida_detalle sd
       JOIN salida_bodega sb ON sb.id_salida = sd.id_salida
       JOIN unidad_equipo u ON u.id_unidad = sd.id_unidad
       WHERE sb.id_empresa = $1 AND ${enRango('sb.fecha_hora')}${extraSalida}${extraTipoEq}
       GROUP BY sb.id_tecnico, u.id_tipo_equipo`,
      params,
    );
    // Consumibles entregados
    const entregados: any[] = await this.dataSource.query(
      `SELECT sb.id_tecnico, sd.id_tipo_equipo, SUM(sd.cantidad) AS cantidad
       FROM salida_detalle sd
       JOIN salida_bodega sb ON sb.id_salida = sd.id_salida
       WHERE sd.id_unidad IS NULL AND sb.id_empresa = $1 AND ${enRango('sb.fecha_hora')}${extraSalida}${extraTipoCons}
       GROUP BY sb.id_tecnico, sd.id_tipo_equipo`,
      params,
    );
    // Consumibles usados: los que Terreno informó al cerrar las OT (descontados)
    const usados = await this.consumiblesUsados(
      idEmpresa,
      params,
      extraCierre,
      extraTipoCierre,
    );

    const nombres = await this.nombres(idEmpresa);
    const filas: any[] = [];
    for (const e of equipos) {
      const enviados = num(e.enviados);
      const instalados = num(e.instalados);
      const enPoder = num(e.en_poder);
      const bajas = num(e.bajas);
      filas.push({
        tecnico: nombres.tecnico(e.id_tecnico),
        tipo: nombres.tipo(e.id_tipo_equipo),
        categoria: 'Equipo',
        enviado: enviados,
        usado: instalados,
        devuelto: Math.max(enviados - instalados - enPoder - bajas, 0),
        en_poder: enPoder,
        bajas,
        porcentaje_uso: enviados
          ? Math.round((instalados / enviados) * 100)
          : 0,
      });
    }
    const claves = new Set([
      ...entregados.map((x) => `${x.id_tecnico}|${x.id_tipo_equipo}`),
      ...usados.map((x) => `${x.id_tecnico}|${x.id_tipo_equipo}`),
    ]);
    for (const k of claves) {
      const [idTec, idTipo] = k.split('|').map(Number);
      const ent = num(
        entregados.find(
          (x) => x.id_tecnico === idTec && x.id_tipo_equipo === idTipo,
        )?.cantidad,
      );
      const uso = num(
        usados.find(
          (x) => x.id_tecnico === idTec && x.id_tipo_equipo === idTipo,
        )?.cantidad,
      );
      filas.push({
        tecnico: nombres.tecnico(idTec),
        tipo: nombres.tipo(idTipo),
        categoria: 'Consumible',
        enviado: ent,
        usado: uso,
        devuelto: null,
        en_poder: null,
        bajas: null,
        porcentaje_uso: ent ? Math.round((uso / ent) * 100) : 0,
      });
    }
    filas.sort((a, b) =>
      a.tecnico === b.tecnico
        ? a.categoria.localeCompare(b.categoria) || a.tipo.localeCompare(b.tipo)
        : a.tecnico.localeCompare(b.tecnico),
    );
    const eq = filas.filter((f) => f.categoria === 'Equipo');
    return {
      resumen: {
        fecha_desde: desde,
        fecha_hasta: hasta,
        equipos_enviados: eq.reduce((s, f) => s + f.enviado, 0),
        equipos_instalados: eq.reduce((s, f) => s + f.usado, 0),
        equipos_en_poder: eq.reduce((s, f) => s + f.en_poder, 0),
      },
      filas,
    };
  }

  private async consumiblesUsados(
    idEmpresa: number,
    params: unknown[],
    extraCierre: string,
    extraTipoCierre: string,
  ): Promise<
    { id_tecnico: number; id_tipo_equipo: number; cantidad: number }[]
  > {
    const filas: any[] = await this.dataSource
      .query(
        `SELECT ic.id_tecnico, (d->>'id_tipo_equipo')::int AS id_tipo_equipo,
                SUM((d->>'cantidad')::numeric) AS cantidad
         FROM integracion_cierre ic,
              jsonb_array_elements(COALESCE(ic.materiales_aplicados->'descontados', '[]'::jsonb)) d
         WHERE ic.id_empresa = $1
           AND (ic.fecha_proceso AT TIME ZONE '${ZONA}')::date BETWEEN $2::date AND $3::date${extraCierre}${extraTipoCierre}
         GROUP BY ic.id_tecnico, (d->>'id_tipo_equipo')::int`,
        params,
      )
      .catch(() => []);
    return filas.map((f) => ({
      id_tecnico: f.id_tecnico,
      id_tipo_equipo: f.id_tipo_equipo,
      cantidad: num(f.cantidad),
    }));
  }

  // ---------- Bajas valorizadas ----------
  async bajas(filtros: FiltrosGestion, actor: ActorGestion) {
    const idEmpresa = this.empresa(actor);
    const { desde, hasta } = this.rango(filtros);
    const params: unknown[] = [idEmpresa, desde, hasta];
    let extra = '';
    if (filtros.motivo) {
      params.push(filtros.motivo);
      extra += ` AND u.motivo_baja = $${params.length}`;
    }
    if (filtros.id_tipo_equipo) {
      params.push(Number(filtros.id_tipo_equipo));
      extra += ` AND u.id_tipo_equipo = $${params.length}`;
    }
    // historial_estado_equipo.fecha_hora es timestamp sin zona guardado en UTC
    const filasRaw: any[] = await this.dataSource.query(
      `SELECT DISTINCT ON (u.id_unidad)
              ((h.fecha_hora AT TIME ZONE 'UTC') AT TIME ZONE '${ZONA}')::date::text AS fecha,
              u.numero_serie, t.nombre AS tipo, u.motivo_baja, u.motivo_baja_detalle, u.valor_unitario AS costo_unitario
       FROM historial_estado_equipo h
       JOIN unidad_equipo u ON u.id_unidad = h.id_unidad
       LEFT JOIN tipo_equipo t ON t.id_tipo_equipo = u.id_tipo_equipo
       WHERE u.id_empresa = $1 AND h.estado_nuevo = 'Dado de baja'
         AND ((h.fecha_hora AT TIME ZONE 'UTC') AT TIME ZONE '${ZONA}')::date BETWEEN $2::date AND $3::date${extra}
       ORDER BY u.id_unidad, h.fecha_hora DESC`,
      params,
    );
    const filas = filasRaw
      .map((f) => ({
        fecha: f.fecha,
        numero_serie: f.numero_serie,
        tipo: f.tipo ?? '-',
        motivo: f.motivo_baja ?? '-',
        detalle: f.motivo_baja_detalle ?? '',
        valor:
          f.costo_unitario === null ? null : redondear(num(f.costo_unitario)),
      }))
      .sort((a, b) => b.fecha.localeCompare(a.fecha));
    const porMotivo = new Map<string, { cantidad: number; valor: number }>();
    for (const f of filas) {
      const m = porMotivo.get(f.motivo) ?? { cantidad: 0, valor: 0 };
      m.cantidad += 1;
      m.valor += f.valor ?? 0;
      porMotivo.set(f.motivo, m);
    }
    return {
      resumen: {
        fecha_desde: desde,
        fecha_hasta: hasta,
        cantidad: filas.length,
        valor_total: filas.reduce((s, f) => s + (f.valor ?? 0), 0),
        cantidad_sin_valor: filas.filter((f) => f.valor === null).length,
        por_motivo: [...porMotivo.entries()].map(([motivo, v]) => ({
          motivo,
          ...v,
        })),
      },
      filas,
    };
  }

  // ---------- Consumo valorizado ----------
  async consumoValorizado(filtros: FiltrosGestion, actor: ActorGestion) {
    const idEmpresa = this.empresa(actor);
    const { desde, hasta } = this.rango(filtros);
    const params: unknown[] = [idEmpresa, desde, hasta];
    let extraCierre = '';
    let extraTipo = '';
    if (filtros.id_tecnico) {
      params.push(Number(filtros.id_tecnico));
      extraCierre = ` AND ic.id_tecnico = $${params.length}`;
    }
    if (filtros.id_tipo_equipo) {
      params.push(Number(filtros.id_tipo_equipo));
      extraTipo = ` AND (d->>'id_tipo_equipo')::int = $${params.length}`;
    }
    const usados = await this.consumiblesUsados(
      idEmpresa,
      params,
      extraCierre,
      extraTipo,
    );
    // Costo promedio ponderado de las compras del tipo hasta la fecha de fin
    const costos: any[] = await this.dataSource.query(
      `SELECT id_tipo_equipo, SUM(cantidad * valor_unitario) / NULLIF(SUM(cantidad), 0) AS costo
       FROM orden_ingreso_recepcion
       WHERE id_empresa = $1 AND valor_unitario IS NOT NULL AND fecha_recepcion <= $2::date
       GROUP BY id_tipo_equipo`,
      [idEmpresa, hasta],
    );
    const costoDe = (id: number) => {
      const c = costos.find((x) => x.id_tipo_equipo === id)?.costo;
      return c === undefined || c === null ? null : Number(c);
    };
    const nombres = await this.nombres(idEmpresa);
    const filas = usados
      .map((u) => {
        const costo = costoDe(u.id_tipo_equipo);
        return {
          tipo: nombres.tipo(u.id_tipo_equipo),
          unidad_medida: nombres.unidad(u.id_tipo_equipo),
          tecnico: nombres.tecnico(u.id_tecnico),
          cantidad: u.cantidad,
          costo_promedio: costo === null ? null : redondear(costo),
          total: costo === null ? null : redondear(costo * u.cantidad),
        };
      })
      .sort(
        (a, b) =>
          a.tipo.localeCompare(b.tipo) || a.tecnico.localeCompare(b.tecnico),
      );
    return {
      resumen: {
        fecha_desde: desde,
        fecha_hasta: hasta,
        total: filas.reduce((s, f) => s + (f.total ?? 0), 0),
        tipos_sin_valor: [
          ...new Set(filas.filter((f) => f.total === null).map((f) => f.tipo)),
        ],
      },
      filas,
    };
  }

  // Nombres de técnicos y tipos de la empresa (para no repetir joins)
  private async nombres(idEmpresa: number) {
    const tecnicos: any[] = await this.dataSource.query(
      `SELECT id_usuario, nombre_completo FROM usuario WHERE id_empresa = $1`,
      [idEmpresa],
    );
    const tipos: any[] = await this.dataSource.query(
      `SELECT id_tipo_equipo, nombre, unidad_medida FROM tipo_equipo WHERE id_empresa = $1`,
      [idEmpresa],
    );
    return {
      tecnico: (id: number | null) =>
        tecnicos.find((t) => t.id_usuario === id)?.nombre_completo ??
        (id ? `Técnico #${id}` : 'Sin técnico'),
      tipo: (id: number) =>
        tipos.find((t) => t.id_tipo_equipo === id)?.nombre ?? `Tipo #${id}`,
      unidad: (id: number) =>
        tipos.find((t) => t.id_tipo_equipo === id)?.unidad_medida ?? '',
    };
  }
}
