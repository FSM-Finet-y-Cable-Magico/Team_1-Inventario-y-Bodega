import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { EMPRESAS } from '../companies/companies.service';
import { TipoEquipo } from '../inventario/entities/tipo-equipo.entity';
import { UnidadEquipo } from '../inventario/entities/unidad-equipo.entity';
import { HistorialEstado } from '../inventario/entities/historial-estado.entity';
import { Bodega } from '../bodegas/entities/bodega.entity';
import { StockConsumible } from '../bodegas/entities/stock-consumible.entity';
import { MovimientoInventario } from '../transferencias/entities/movimiento-inventario.entity';
import { Auditoria } from '../auditoria/entities/auditoria.entity';
import { ExcelExportService } from '../reportes/excel-export.service';
import {
  CAMPOS_IMPORTACION,
  CampoImportacion,
  DEFINICION_CAMPOS,
  Mapeo,
  mapeoAutomatico,
} from './campos';
import { leerPlanilla, PlanillaLeida } from './parser';
import { MapeoLlmService } from './mapeo-llm.service';
import {
  ajustarSerie,
  ContextoValidacion,
  ESTADO_INICIAL,
  UnidadExistente,
  erroresDeMapeo,
  macCanonica,
  OPCIONES_POR_DEFECTO,
  OpcionesNormalizacion,
  Resoluciones,
  ResultadoValidacion,
  validarFilas,
} from './validacion';

// sc-156: lo que quedó en el inventario tras confirmar (vista del resultado)
export interface ItemImportado {
  fila: number;
  clase: 'unidad' | 'consumible';
  id_unidad: number | null;
  numero_serie: string | null;
  tipo_equipo: string;
  tipo_nuevo: boolean;
  modelo: string | null;
  bodega: string;
  estado: string | null;
  fecha_adquisicion: string | null;
  mac_address: string | null;
  cantidad: number;
  unidad_medida: string | null;
  stock_anterior: number | null;
  stock_resultante: number | null;
}

export interface ActorImportacion {
  id_usuario: number;
  id_empresa: number;
  roles?: string[];
}

export interface ArchivoSubido {
  originalname: string;
  buffer: Buffer;
}

// Tipo de movimiento con que la importación queda en movimiento_inventario
export const TIPO_MOVIMIENTO_IMPORTACION = 'IMPORTACION_MASIVA';
const FILAS_VISTA_PREVIA_ANALISIS = 5;

// sc-120 · Importación masiva de inventario · ImportacionInventarioService
// Flujo: analizar (columnas + mapeo sugerido) → validar (vista previa con errores
// por fila) → confirmar (una sola transacción). Validar y confirmar vuelven a leer
// el archivo: lo que se guarda es exactamente lo que dice la planilla.
@Injectable()
export class ImportacionInventarioService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly mapeoLlm: MapeoLlmService,
    private readonly excel: ExcelExportService,
  ) {}

  plantilla(formato: string): {
    contenido: Buffer;
    nombre: string;
    tipo: string;
  } {
    const campos = DEFINICION_CAMPOS.map(
      (d) => d.encabezado_plantilla ?? d.campo,
    );
    if (formato === 'xlsx') {
      return {
        contenido: this.excel.generateXlsx({
          sheetName: 'Inventario',
          columns: campos.map((c) => ({ header: c, key: c, width: 22 })),
          rows: [],
        }),
        nombre: 'plantilla-importacion-inventario.xlsx',
        tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    return {
      // BOM para que Excel abra el CSV en UTF-8
      contenido: Buffer.from(
        `${String.fromCharCode(0xfeff)}${campos.join(';')}\r\n`,
        'utf8',
      ),
      nombre: 'plantilla-importacion-inventario.csv',
      tipo: 'text/csv; charset=utf-8',
    };
  }

  async analizar(archivo: ArchivoSubido | undefined) {
    const planilla = await this.leer(archivo);
    const automatico = mapeoAutomatico(planilla.columnas);
    const mapeo: Mapeo = { ...automatico };
    const origen: Partial<Record<CampoImportacion, 'automatico' | 'sugerido'>> =
      {};
    for (const campo of Object.keys(automatico) as CampoImportacion[]) {
      origen[campo] = 'automatico';
    }

    const columnasLibres = planilla.columnas.filter(
      (c) => !Object.values(mapeo).includes(c),
    );
    const camposLibres = CAMPOS_IMPORTACION.filter((c) => !mapeo[c]);
    let aviso: string | null = null;
    let usado = false;
    let modelo: string | null = null;

    // Solo se consulta al modelo si quedan columnas y campos sin emparejar
    if (columnasLibres.length > 0 && camposLibres.length > 0) {
      const r = await this.mapeoLlm.sugerir(planilla.columnas, planilla.filas);
      aviso = r.aviso;
      modelo = r.modelo;
      if (r.sugerencia) {
        usado = true;
        for (const campo of camposLibres) {
          const columna = r.sugerencia.mapeo[campo];
          if (columna && !Object.values(mapeo).includes(columna)) {
            mapeo[campo] = columna;
            origen[campo] = 'sugerido';
          }
        }
      }
    }

    return {
      success: true,
      data: {
        archivo: archivo!.originalname,
        columnas: planilla.columnas,
        total_filas: planilla.filas.length,
        muestra: planilla.filas.slice(0, FILAS_VISTA_PREVIA_ANALISIS),
        mapeo,
        origen_mapeo: origen,
        opciones: { ...OPCIONES_POR_DEFECTO },
        campos: DEFINICION_CAMPOS.map(
          ({ campo, etiqueta, descripcion, obligatorio }) => ({
            campo,
            etiqueta,
            descripcion,
            obligatorio,
          }),
        ),
        sugerencia: {
          configurada: this.mapeoLlm.disponible(),
          usada: usado,
          modelo,
          aviso,
        },
      },
      message: 'Planilla leída. Revise el emparejamiento de columnas.',
    };
  }

  async validar(
    archivo: ArchivoSubido | undefined,
    mapeoCrudo: unknown,
    opcionesCrudas: unknown,
    actor: ActorImportacion,
    resolucionesCrudas?: unknown,
  ) {
    const { resultado } = await this.prevalidar(
      archivo,
      mapeoCrudo,
      opcionesCrudas,
      actor,
      resolucionesCrudas,
    );
    return {
      success: true,
      data: {
        ...resultado,
        puede_confirmar: puedeConfirmar(resultado),
      },
      message:
        resultado.resumen.con_error > 0
          ? `Hay ${resultado.resumen.con_error} fila(s) con errores. Corríjalas en la planilla y vuelva a validar.`
          : puedeConfirmar(resultado)
            ? `Filas válidas. ${resultado.resumen.omitidas} fila(s) se omitirán (serie ya registrada o consumible sin cambios). Puede confirmar la importación.`
            : 'No hay cambios que importar: las series ya existen y los consumibles no requieren sumar stock.',
    };
  }

  async confirmar(
    archivo: ArchivoSubido | undefined,
    mapeoCrudo: unknown,
    opcionesCrudas: unknown,
    actor: ActorImportacion,
    resolucionesCrudas?: unknown,
  ) {
    const { resultado, mapeo, opciones, resoluciones } = await this.prevalidar(
      archivo,
      mapeoCrudo,
      opcionesCrudas,
      actor,
      resolucionesCrudas,
    );
    if (resultado.resumen.con_error > 0) {
      throw new BadRequestException({
        success: false,
        codigo: 'IMPORTACION_CON_ERRORES',
        message: `No se importó nada: hay ${resultado.resumen.con_error} fila(s) con errores.`,
        data: resultado,
      });
    }

    if (!puedeConfirmar(resultado)) {
      throw new BadRequestException({
        success: false,
        codigo: 'NADA_QUE_IMPORTAR',
        message:
          'No hay cambios que importar: las series ya existen y los consumibles no requieren sumar stock.',
        data: resultado,
      });
    }

    const nombreArchivo = archivo!.originalname;
    const ahora = new Date();
    const motivo = `Importación masiva desde planilla "${nombreArchivo}"`;
    const importados: ItemImportado[] = [];
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      const m = queryRunner.manager;
      // sc-158: primero se crean los tipos que no existían en el catálogo
      const idsTipos = new Map<number, number>();
      for (const t of resultado.tipos_nuevos) {
        const creado = await m.save(
          m.create(TipoEquipo, {
            id_empresa: actor.id_empresa,
            nombre: t.nombre,
            categoria: t.categoria,
            marca: t.marca,
            modelo: t.modelo,
            descripcionTecnica: `Creado por la importación de la planilla "${nombreArchivo}" (fila ${t.fila}). Complete categoría, marca y modelo en el catálogo.`,
            requiereSerialNumber: t.requiereSerialNumber,
            unidadMedida: t.unidadMedida,
            garantiaDias: 0,
            activo: true,
          }),
        );
        idsTipos.set(t.id_temporal, creado.id_tipo_equipo);
        await m.save(
          m.create(Auditoria, {
            id_usuario: actor.id_usuario,
            accion: 'CREAR',
            entidad_afectada: 'tipo_equipo',
            id_entidad_afectada: creado.id_tipo_equipo,
            valor_anterior: null,
            valor_nuevo: {
              nombre: t.nombre,
              categoria: t.categoria,
              marca: t.marca,
              modelo: t.modelo,
              requiere_serie_individual: t.requiereSerialNumber,
              unidad_medida: t.unidadMedida,
              id_empresa: actor.id_empresa,
              origen: `Importación masiva desde planilla "${nombreArchivo}", fila ${t.fila}`,
            },
          }),
        );
      }
      for (const fila of resultado.filas) {
        if (fila.datos?.tipo_nuevo) {
          fila.datos.id_tipo_equipo = idsTipos.get(fila.datos.id_tipo_equipo)!;
        }
      }
      let unidades = 0;
      let consumibles = 0;
      for (const fila of resultado.filas) {
        // Filas omitidas (serie ya registrada) no se guardan ni modifican nada
        if (fila.omitida || !fila.datos) continue;
        const d = fila.datos;
        const base = {
          fila: fila.fila,
          tipo_equipo: d.tipo_equipo,
          tipo_nuevo: d.tipo_nuevo,
          bodega: d.bodega,
          unidad_medida: d.unidad_medida,
        };
        if (d.clase === 'unidad') {
          const idUnidad = await this.guardarUnidad(
            m,
            d,
            fila.fila,
            actor,
            motivo,
            ahora,
          );
          unidades++;
          importados.push({
            ...base,
            clase: 'unidad',
            id_unidad: idUnidad,
            numero_serie: d.numero_serie,
            modelo: d.modelo,
            estado: ESTADO_INICIAL,
            fecha_adquisicion: d.fecha_adquisicion,
            mac_address: d.mac_address,
            cantidad: 1,
            stock_anterior: null,
            stock_resultante: null,
          });
        } else {
          const resultante = await this.sumarConsumible(
            m,
            d,
            fila.fila,
            actor,
            ahora,
            nombreArchivo,
          );
          consumibles++;
          importados.push({
            ...base,
            clase: 'consumible',
            id_unidad: null,
            numero_serie: null,
            modelo: null,
            estado: null,
            fecha_adquisicion: null,
            mac_address: null,
            cantidad: d.cantidad,
            stock_anterior: d.stock_actual,
            stock_resultante: resultante,
          });
        }
      }
      await m.save(
        m.create(Auditoria, {
          id_usuario: actor.id_usuario,
          accion: 'IMPORTAR_INVENTARIO',
          entidad_afectada: 'importacion_inventario',
          id_entidad_afectada: 0,
          valor_anterior: null,
          valor_nuevo: {
            archivo: nombreArchivo,
            filas: resultado.resumen.total,
            unidades,
            consumibles,
            tipos_creados: [...idsTipos.values()],
            cantidad_consumibles: resultado.resumen.cantidad_consumibles,
            omitidas: resultado.resumen.omitidas,
            mapeo,
            opciones,
            resoluciones,
          },
        }),
      );
      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      if ((err as { code?: string })?.code === '23505') {
        throw new ConflictException(
          'Otro registro con la misma serie o MAC se guardó mientras se importaba. No se importó nada; vuelva a validar la planilla.',
        );
      }
      throw err;
    } finally {
      await queryRunner.release();
    }

    return {
      success: true,
      // sc-156: el inventario que entró con esta importación
      data: { resumen: resultado.resumen, importados },
      message: `Importación completada: ${resultado.resumen.unidades} unidad(es) y ${resultado.resumen.consumibles} línea(s) de consumibles${resultado.tipos_nuevos.length > 0 ? `; ${resultado.tipos_nuevos.length} tipo(s) de equipo nuevo(s) creados en el catálogo (complete su marca y modelo)` : ''}. ${resultado.resumen.omitidas} fila(s) omitidas (ya existían, sin cambios o sin bodega).`,
    };
  }

  private async guardarUnidad(
    m: EntityManager,
    d: NonNullable<ResultadoValidacion['filas'][number]['datos']>,
    numeroFila: number,
    actor: ActorImportacion,
    motivo: string,
    ahora: Date,
  ): Promise<number> {
    const unidad = await m.save(
      m.create(UnidadEquipo, {
        id_tipo_equipo: d.id_tipo_equipo,
        id_empresa: d.id_empresa,
        serialNumber: d.numero_serie!,
        modelo: d.modelo ?? undefined,
        estado: ESTADO_INICIAL,
        id_bodega_actual: d.id_bodega,
        // 'date' de PostgreSQL: se pasa 'AAAA-MM-DD' para no correr el día por zona horaria
        fechaAdquisicion: (d.fecha_adquisicion ?? undefined) as unknown as Date,
        fechaVencGarantia: d.fecha_venc_garantia as unknown as Date | null,
        macAddress: d.mac_address,
        proveedor: d.proveedor,
        observaciones: d.observaciones,
      }),
    );
    await m.save(
      m.create(HistorialEstado, {
        id_unidad: unidad.id_unidad,
        id_usuario: actor.id_usuario,
        estadoNuevo: ESTADO_INICIAL,
        motivo: `${motivo} (fila ${numeroFila})`,
        fechaHora: ahora,
      }),
    );
    await m.save(
      m.create(MovimientoInventario, {
        id_tipo_equipo: d.id_tipo_equipo,
        id_unidad: unidad.id_unidad,
        id_empresa_destino: d.id_empresa,
        id_bodega_destino: d.id_bodega,
        id_usuario: actor.id_usuario,
        tipo_movimiento: TIPO_MOVIMIENTO_IMPORTACION,
        cantidad: 1,
        fecha: ahora,
      }),
    );
    await m.save(
      m.create(Auditoria, {
        id_usuario: actor.id_usuario,
        accion: 'CREAR',
        entidad_afectada: 'unidad_equipo',
        id_entidad_afectada: unidad.id_unidad,
        valor_anterior: null,
        valor_nuevo: {
          numero_serie: d.numero_serie,
          id_tipo_equipo: d.id_tipo_equipo,
          estado: ESTADO_INICIAL,
          id_empresa: d.id_empresa,
          id_bodega_actual: d.id_bodega,
          mac_address: d.mac_address,
          fecha_adquisicion: d.fecha_adquisicion,
          fecha_venc_garantia: d.fecha_venc_garantia,
          origen: `${motivo}, fila ${numeroFila}`,
        },
      }),
    );
    return unidad.id_unidad;
  }

  private async sumarConsumible(
    m: EntityManager,
    d: NonNullable<ResultadoValidacion['filas'][number]['datos']>,
    numeroFila: number,
    actor: ActorImportacion,
    ahora: Date,
    nombreArchivo: string,
  ): Promise<number> {
    let stock = await m.findOne(StockConsumible, {
      where: { id_tipo_equipo: d.id_tipo_equipo, id_bodega: d.id_bodega },
      lock: { mode: 'pessimistic_write' },
    });
    const anterior = stock ? Number(stock.cantidad_disponible) : 0;
    // El stock pudo cambiar entre la vista previa y la confirmación: se aborta todo
    if (anterior !== d.stock_actual) {
      throw new ConflictException(
        `El stock de "${d.tipo_equipo}" en "${d.bodega}" cambió desde la vista previa (era ${d.stock_actual}, ahora ${anterior}). No se importó nada; vuelva a validar.`,
      );
    }
    if (!stock) {
      stock = m.create(StockConsumible, {
        id_tipo_equipo: d.id_tipo_equipo,
        id_bodega: d.id_bodega,
        cantidad_disponible: 0,
      });
    }
    stock.cantidad_disponible = Math.round((anterior + d.cantidad) * 100) / 100;
    stock = await m.save(stock);
    await m.save(
      m.create(MovimientoInventario, {
        id_tipo_equipo: d.id_tipo_equipo,
        id_empresa_destino: d.id_empresa,
        id_bodega_destino: d.id_bodega,
        id_usuario: actor.id_usuario,
        tipo_movimiento: TIPO_MOVIMIENTO_IMPORTACION,
        cantidad: d.cantidad,
        fecha: ahora,
      }),
    );
    await m.save(
      m.create(Auditoria, {
        id_usuario: actor.id_usuario,
        accion: 'ACTUALIZAR',
        entidad_afectada: 'stock_consumible',
        id_entidad_afectada: stock.id_stock,
        valor_anterior: { cantidad_disponible: anterior },
        valor_nuevo: {
          cantidad_disponible: Math.round((anterior + d.cantidad) * 100) / 100,
          cantidad_ingresada: d.cantidad,
          stock_total_planilla: d.stock_total,
          id_tipo_equipo: d.id_tipo_equipo,
          id_bodega: d.id_bodega,
          origen: `Importación masiva desde planilla "${nombreArchivo}", fila ${numeroFila}`,
        },
      }),
    );
    return Number(stock.cantidad_disponible);
  }

  private async leer(
    archivo: ArchivoSubido | undefined,
  ): Promise<PlanillaLeida> {
    if (!archivo?.buffer) {
      throw new BadRequestException(
        'Debe adjuntar una planilla (.xlsx o .csv).',
      );
    }
    return leerPlanilla(archivo.buffer, archivo.originalname);
  }

  private async prevalidar(
    archivo: ArchivoSubido | undefined,
    mapeoCrudo: unknown,
    opcionesCrudas: unknown,
    actor: ActorImportacion,
    resolucionesCrudas?: unknown,
  ) {
    const planilla = await this.leer(archivo);
    const mapeo = interpretarMapeo(mapeoCrudo);
    const opciones = interpretarOpciones(opcionesCrudas);
    const resoluciones = interpretarResoluciones(resolucionesCrudas);
    const erroresMapeo = erroresDeMapeo(mapeo, planilla.columnas);
    if (erroresMapeo.length > 0) {
      throw new BadRequestException({
        success: false,
        codigo: 'MAPEO_INVALIDO',
        message: erroresMapeo.join(' '),
      });
    }
    const ctx = await this.cargarContexto(planilla, mapeo, opciones, actor);
    const resultado = validarFilas(
      planilla.columnas,
      planilla.filas,
      planilla.numerosFila,
      mapeo,
      opciones,
      ctx,
      resoluciones,
    );
    return { resultado, mapeo, opciones, resoluciones };
  }

  private async cargarContexto(
    planilla: PlanillaLeida,
    mapeo: Mapeo,
    opciones: OpcionesNormalizacion,
    actor: ActorImportacion,
  ): Promise<ContextoValidacion> {
    // sc-121: solo se importa en la empresa del usuario
    const empresas = [actor.id_empresa];

    const tipos = await this.dataSource
      .getRepository(TipoEquipo)
      .find({ where: { id_empresa: In(empresas) } });
    const bodegas = await this.dataSource
      .getRepository(Bodega)
      .find({ where: { id_empresa: In(empresas) } });

    const col = (campo: CampoImportacion) =>
      mapeo[campo] ? planilla.columnas.indexOf(mapeo[campo]) : -1;
    const iSerie = col('numero_serie');
    const iMac = col('mac_address');
    const series =
      iSerie < 0
        ? []
        : planilla.filas
            .map((f) => ajustarSerie(f[iSerie] ?? '', opciones))
            .filter((s) => s);
    const macs =
      iMac < 0
        ? []
        : planilla.filas
            .map((f) => f[iMac].trim().toUpperCase())
            .filter((s) => s)
            .flatMap((s) =>
              /^[0-9A-F]{12}$/.test(s)
                ? [s.match(/.{2}/g)!.join(':')]
                : [macCanonica(s)],
            );

    const unidadesExistentes = new Map<string, UnidadExistente>();
    if (series.length > 0) {
      const filas: (UnidadExistente & { numero_serie: string })[] =
        await this.dataSource.query(
          `SELECT u.numero_serie, u.id_empresa, u.id_tipo_equipo, t.nombre AS tipo_equipo,
                  u.id_bodega_actual, b.nombre AS bodega, u.estado, u.mac_address, u.modelo,
                  to_char(u.fecha_adquisicion, 'YYYY-MM-DD') AS fecha_adquisicion,
                  u.proveedor, u.observaciones
             FROM unidad_equipo u
             LEFT JOIN tipo_equipo t ON t.id_tipo_equipo = u.id_tipo_equipo
             LEFT JOIN bodega b ON b.id_bodega = u.id_bodega_actual
            WHERE u.numero_serie = ANY($1)`,
          [series],
        );
      filas.forEach(({ numero_serie, ...resto }) =>
        unidadesExistentes.set(numero_serie, resto),
      );
    }
    const macsExistentes = new Set<string>();
    if (macs.length > 0) {
      const filas: { mac: string }[] = await this.dataSource.query(
        "SELECT UPPER(REPLACE(mac_address, '-', ':')) AS mac FROM unidad_equipo WHERE UPPER(REPLACE(mac_address, '-', ':')) = ANY($1)",
        [macs],
      );
      filas.forEach((f) => macsExistentes.add(f.mac));
    }

    // Stock consumible actual de las bodegas de la(s) empresa(s) permitida(s)
    const stockActual = new Map<string, number>();
    const idsBodegas = bodegas.map((b) => b.id_bodega);
    if (idsBodegas.length > 0) {
      const stocks = await this.dataSource
        .getRepository(StockConsumible)
        .find({ where: { id_bodega: In(idsBodegas) } });
      stocks.forEach((st) =>
        stockActual.set(
          `${st.id_tipo_equipo}:${st.id_bodega}`,
          Number(st.cantidad_disponible),
        ),
      );
    }

    return {
      idEmpresaActor: actor.id_empresa,
      empresas: EMPRESAS,
      tipos: tipos.map((t) => ({
        id_tipo_equipo: t.id_tipo_equipo,
        id_empresa: t.id_empresa ?? null,
        nombre: t.nombre,
        requiereSerialNumber: t.requiereSerialNumber,
        activo: t.activo,
        garantiaDias: t.garantiaDias ?? null,
        unidadMedida: t.unidadMedida ?? null,
      })),
      bodegas: bodegas.map((b) => ({
        id_bodega: b.id_bodega,
        id_empresa: b.id_empresa ?? null,
        nombre: b.nombre,
        activa: b.activa,
      })),
      unidadesExistentes,
      macsExistentes,
      stockActual,
      hoy: new Date(),
    };
  }
}

function parsearJson(valor: unknown, nombre: string): unknown {
  if (valor === undefined || valor === null || valor === '') return {};
  if (typeof valor !== 'string') return valor;
  try {
    return JSON.parse(valor);
  } catch {
    throw new BadRequestException(`El campo ${nombre} no es un JSON válido.`);
  }
}

export function interpretarMapeo(valor: unknown): Mapeo {
  const crudo = parsearJson(valor, 'mapeo');
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) {
    throw new BadRequestException('El mapeo de columnas es inválido.');
  }
  const mapeo: Mapeo = {};
  for (const [campo, columna] of Object.entries(crudo)) {
    if (!CAMPOS_IMPORTACION.includes(campo as CampoImportacion)) {
      throw new BadRequestException(`Campo desconocido en el mapeo: ${campo}.`);
    }
    if (columna !== null && columna !== '' && typeof columna !== 'string') {
      throw new BadRequestException(`Columna inválida para el campo ${campo}.`);
    }
    mapeo[campo as CampoImportacion] = (columna as string) || null;
  }
  return mapeo;
}

export function interpretarOpciones(valor: unknown): OpcionesNormalizacion {
  const crudo = parsearJson(valor, 'opciones') as Record<string, unknown>;
  // sc-156: las fechas se reconocen solas; un formato_fecha enviado por un
  // cliente anterior se ignora
  return {
    serie_mayusculas: crudo?.serie_mayusculas === true,
    serie_rellenar_ceros: crudo?.serie_rellenar_ceros === true,
    mac_unificar: crudo?.mac_unificar === true,
  };
}

// sc-158: { tipos: { "<valor>": {accion:'existente', id} | {accion:'crear', nombre, ...} },
//           bodegas: { "<valor>": {accion:'existente', id} | {accion:'omitir'} } }
// Las bodegas no se crean desde la importación.
export function interpretarResoluciones(valor: unknown): Resoluciones {
  const crudo = parsearJson(valor, 'resoluciones') as Record<string, unknown>;
  const invalido = () =>
    new BadRequestException('Las resoluciones de valores son inválidas.');
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) {
    throw invalido();
  }
  const resultado: Resoluciones = { tipos: {}, bodegas: {} };
  const texto = (x: unknown, max: number) =>
    typeof x === 'string' && x.length <= max ? x : undefined;
  for (const grupo of ['tipos', 'bodegas'] as const) {
    const entradas = crudo[grupo] ?? {};
    if (typeof entradas !== 'object' || Array.isArray(entradas)) {
      throw invalido();
    }
    for (const [valorPlanilla, r] of Object.entries(
      entradas as Record<string, unknown>,
    )) {
      const res = r as Record<string, unknown>;
      if (!res || typeof res !== 'object') throw invalido();
      if (grupo === 'bodegas' && res.accion === 'omitir') {
        resultado.bodegas[valorPlanilla] = { accion: 'omitir' };
      } else if (res.accion === 'existente' && Number.isInteger(res.id)) {
        resultado[grupo][valorPlanilla] = {
          accion: 'existente',
          id: res.id as number,
        };
      } else if (
        grupo === 'tipos' &&
        res.accion === 'crear' &&
        texto(res.nombre, 100)
      ) {
        resultado.tipos[valorPlanilla] = {
          accion: 'crear',
          nombre: res.nombre as string,
          categoria: texto(res.categoria, 40),
          marca: texto(res.marca, 60),
          modelo: texto(res.modelo, 60),
        };
      } else {
        throw invalido();
      }
    }
  }
  return resultado;
}

export function puedeConfirmar(r: ResultadoValidacion): boolean {
  return (
    r.resumen.con_error === 0 && r.resumen.unidades + r.resumen.consumibles > 0
  );
}
