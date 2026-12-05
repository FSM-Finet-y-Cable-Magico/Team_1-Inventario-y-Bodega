import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { NOMBRE_FEATURE } from '../feature-flags/feature-flags.config';
import { Bodega } from '../bodegas/entities/bodega.entity';
import { StockConsumible } from '../bodegas/entities/stock-consumible.entity';
import { UnidadEquipo } from '../inventario/entities/unidad-equipo.entity';
import { TipoEquipo } from '../inventario/entities/tipo-equipo.entity';
import { HistorialEstado } from '../inventario/entities/historial-estado.entity';
import { MovimientoInventario } from '../transferencias/entities/movimiento-inventario.entity';
import { TrabajadorEmpresa } from './entities/trabajador-empresa.entity';
import { InventarioTrabajador } from './entities/inventario-trabajador.entity';
import {
  ESTADO_ASIGNADO_TRABAJADOR,
  MOVIMIENTO_ASIGNACION_TRABAJADOR,
  MOVIMIENTO_DEVOLUCION_TRABAJADOR,
  TIPO_TRABAJADOR,
} from './trabajadores.constants';
import {
  DatosTrabajadorEntrada,
  normalizarRut,
  redondear2,
  validarCantidad,
  validarDatosTrabajador,
} from './validacion';

export interface ActorTrabajadores {
  id_usuario: number;
  id_empresa: number;
  roles?: string[];
}

const MAX_EQUIPOS_POR_ASIGNACION = 50;

function ahoraChile(): Date {
  return new Date(
    new Date().toLocaleString('en-US', { timeZone: 'America/Santiago' }),
  );
}

function observacionOpcional(valor: unknown): string | null {
  const obs = typeof valor === 'string' ? valor.trim() : '';
  if (obs.length > 300) {
    throw new BadRequestException(
      'La observación no puede superar los 300 caracteres.',
    );
  }
  return obs || null;
}

// sc-119 · Trabajadores de la empresa · TrabajadoresService (servicio)
// Registro de trabajadores (mismos datos que el alta de cliente, CU-65),
// asignación/devolución de equipos (estado 'Asignado a trabajador') y de
// consumibles por cantidad (descuenta/repone el stock de la bodega).
// Todo opera en la empresa del token (contexto de CompanyIsolationGuard).
// Entidades: TrabajadorEmpresa, InventarioTrabajador, UnidadEquipo, HistorialEstado,
// MovimientoInventario, StockConsumible, Bodega, TipoEquipo
@Injectable()
export class TrabajadoresService {
  constructor(
    @InjectRepository(TrabajadorEmpresa)
    private readonly trabajadorRepo: Repository<TrabajadorEmpresa>,
    private readonly dataSource: DataSource,
    private readonly auditoriaService: AuditoriaService,
    private readonly featureFlags: FeatureFlagsService,
  ) {}

  // El @Feature del controlador deja pasar al SUPERUSUARIO si el módulo está
  // activo en alguna empresa; aquí se exige para la empresa en que se opera.
  private exigirModulo(idEmpresa: number): void {
    if (!this.featureFlags.flagsDeEmpresa(idEmpresa).trabajadores) {
      throw new ForbiddenException({
        success: false,
        codigo: 'MODULO_DESACTIVADO',
        feature: 'trabajadores',
        message: `El módulo "${NOMBRE_FEATURE.trabajadores}" no está disponible para su empresa.`,
      });
    }
  }

  private async obtenerTrabajador(
    manager: EntityManager,
    idTrabajador: number,
    idEmpresa: number,
  ): Promise<TrabajadorEmpresa> {
    if (!Number.isInteger(idTrabajador) || idTrabajador <= 0) {
      throw new BadRequestException('El trabajador indicado no es válido.');
    }
    const trabajador = await manager.findOne(TrabajadorEmpresa, {
      where: { id_trabajador: idTrabajador, id_empresa: idEmpresa },
    });
    if (!trabajador) {
      throw new NotFoundException(
        'El trabajador no existe o no pertenece a su empresa.',
      );
    }
    return trabajador;
  }

  private async obtenerBodegaActiva(
    manager: EntityManager,
    idBodega: unknown,
    idEmpresa: number,
  ): Promise<Bodega> {
    const id = Number(idBodega);
    if (!Number.isInteger(id) || id <= 0) {
      throw new BadRequestException('Debe seleccionar una bodega.');
    }
    const bodega = await manager.findOne(Bodega, {
      where: { id_bodega: id, id_empresa: idEmpresa },
    });
    if (!bodega || !bodega.activa) {
      throw new BadRequestException(
        'La bodega no existe o no está activa en su empresa.',
      );
    }
    return bodega;
  }

  private async obtenerConsumible(
    manager: EntityManager,
    idTipo: unknown,
    idEmpresa: number,
  ): Promise<TipoEquipo> {
    const id = Number(idTipo);
    const tipo =
      Number.isInteger(id) && id > 0
        ? await manager.findOne(TipoEquipo, { where: { id_tipo_equipo: id } })
        : null;
    if (
      !tipo ||
      tipo.requiereSerialNumber !== false ||
      (tipo.id_empresa != null && tipo.id_empresa !== idEmpresa)
    ) {
      throw new BadRequestException(
        'El tipo de equipo indicado no existe o no es un consumible del catálogo.',
      );
    }
    return tipo;
  }

  private aFicha(t: TrabajadorEmpresa) {
    return {
      id_trabajador: t.id_trabajador,
      id_empresa: t.id_empresa,
      rut: t.rut,
      nombre_completo: t.nombreCompleto,
      direccion: t.direccion,
      comuna: t.comuna ?? null,
      telefono: t.telefono,
      email: t.email ?? null,
      tipo: t.tipo,
      activo: t.activo,
      fecha_creacion: t.fechaCreacion,
    };
  }

  // ---------------------------------------------------------------- consultas

  async listar(
    actor: ActorTrabajadores,
    filtros: { buscar?: string; incluir_inactivos?: boolean },
  ) {
    this.exigirModulo(actor.id_empresa);
    const qb = this.trabajadorRepo
      .createQueryBuilder('t')
      .where('t.id_empresa = :empresa', { empresa: actor.id_empresa });
    if (!filtros.incluir_inactivos) qb.andWhere('t.activo = true');
    const buscar = filtros.buscar?.trim();
    if (buscar) {
      const rut = buscar.replace(/[.\s]/g, '').toUpperCase();
      qb.andWhere('(t.nombre_completo ILIKE :nombre OR t.rut LIKE :rut)', {
        nombre: `%${buscar}%`,
        rut: `%${rut}%`,
      });
    }
    qb.orderBy('t.nombre_completo', 'ASC');
    const trabajadores = await qb.getMany();

    const ids = trabajadores.map((t) => t.id_trabajador);
    const equipos: { id: number; n: string }[] = ids.length
      ? await this.dataSource.query(
          `SELECT id_trabajador_asignado AS id, COUNT(*)::text AS n
             FROM unidad_equipo
            WHERE estado = $1 AND id_trabajador_asignado = ANY($2::int[])
            GROUP BY id_trabajador_asignado`,
          [ESTADO_ASIGNADO_TRABAJADOR, ids],
        )
      : [];
    const consumibles: { id: number; n: string }[] = ids.length
      ? await this.dataSource.query(
          `SELECT id_trabajador AS id, COUNT(*)::text AS n
             FROM inventario_trabajador
            WHERE cantidad > 0 AND id_trabajador = ANY($1::int[])
            GROUP BY id_trabajador`,
          [ids],
        )
      : [];
    const contar = (filas: { id: number; n: string }[], id: number) =>
      Number(filas.find((f) => Number(f.id) === id)?.n ?? 0);

    return trabajadores.map((t) => ({
      ...this.aFicha(t),
      equipos_asignados: contar(equipos, t.id_trabajador),
      consumibles_asignados: contar(consumibles, t.id_trabajador),
    }));
  }

  async detalle(idTrabajador: number, actor: ActorTrabajadores) {
    this.exigirModulo(actor.id_empresa);
    const trabajador = await this.obtenerTrabajador(
      this.dataSource.manager,
      idTrabajador,
      actor.id_empresa,
    );

    const unidades = await this.dataSource.getRepository(UnidadEquipo).find({
      where: {
        idTrabajadorAsignado: trabajador.id_trabajador,
        estado: ESTADO_ASIGNADO_TRABAJADOR,
        id_empresa: actor.id_empresa,
      },
      relations: { tipoEquipo: true },
      order: { serialNumber: 'ASC' },
    });

    // Fecha de asignación: último ingreso al estado según el historial
    const fechas: { id_unidad: number; fecha: Date }[] = unidades.length
      ? await this.dataSource.query(
          `SELECT id_unidad, MAX(fecha_hora) AS fecha
             FROM historial_estado_equipo
            WHERE estado_nuevo = $1 AND id_unidad = ANY($2::int[])
            GROUP BY id_unidad`,
          [ESTADO_ASIGNADO_TRABAJADOR, unidades.map((u) => u.id_unidad)],
        )
      : [];

    const saldos = await this.dataSource
      .getRepository(InventarioTrabajador)
      .createQueryBuilder('i')
      .innerJoin(TipoEquipo, 'te', 'te.id_tipo_equipo = i.id_tipo_equipo')
      .select('i.id_tipo_equipo', 'id_tipo_equipo')
      .addSelect('i.cantidad', 'cantidad')
      .addSelect('te.nombre', 'nombre')
      .addSelect('te.unidad_medida', 'unidad_medida')
      .where('i.id_trabajador = :id', { id: trabajador.id_trabajador })
      .andWhere('i.cantidad > 0')
      .orderBy('te.nombre', 'ASC')
      .getRawMany<{
        id_tipo_equipo: number;
        cantidad: string;
        nombre: string;
        unidad_medida: string | null;
      }>();

    return {
      ...this.aFicha(trabajador),
      equipos: unidades.map((u) => ({
        id_unidad: u.id_unidad,
        numero_serie: u.serialNumber,
        tipo_equipo: u.tipoEquipo?.nombre ?? null,
        modelo: u.modelo ?? u.tipoEquipo?.modelo ?? null,
        fecha_asignacion:
          fechas.find((f) => Number(f.id_unidad) === u.id_unidad)?.fecha ??
          null,
      })),
      consumibles: saldos.map((s) => ({
        id_tipo_equipo: Number(s.id_tipo_equipo),
        tipo_equipo: s.nombre,
        unidad_medida: s.unidad_medida ?? null,
        cantidad: Number(s.cantidad),
      })),
    };
  }

  // ------------------------------------------------------------ alta / edición

  async crear(dto: DatosTrabajadorEntrada, actor: ActorTrabajadores) {
    this.exigirModulo(actor.id_empresa);
    const datos = validarDatosTrabajador(dto);

    const existente = await this.trabajadorRepo.findOne({
      where: { id_empresa: actor.id_empresa, rut: datos.rut },
    });
    if (existente) {
      throw new ConflictException({
        success: false,
        message: 'El RUT ya está registrado como trabajador en su empresa.',
        errores: {
          rut: 'El RUT ya está registrado como trabajador en su empresa.',
        },
      });
    }

    let guardado: TrabajadorEmpresa;
    try {
      guardado = await this.trabajadorRepo.save(
        this.trabajadorRepo.create({
          id_empresa: actor.id_empresa,
          rut: datos.rut,
          nombreCompleto: datos.nombreCompleto,
          direccion: datos.direccion,
          comuna: datos.comuna,
          telefono: datos.telefono,
          email: datos.email,
          tipo: TIPO_TRABAJADOR,
          activo: true,
          idUsuarioRegistro: actor.id_usuario,
        }),
      );
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException(
          'El RUT ya está registrado como trabajador en su empresa.',
        );
      }
      throw error;
    }

    await this.auditoriaService.create({
      id_usuario: actor.id_usuario,
      accion: 'CREAR',
      entidad_afectada: 'trabajador_empresa',
      id_entidad_afectada: guardado.id_trabajador,
      valor_anterior: null,
      valor_nuevo: this.aFicha(guardado),
    });

    return {
      success: true,
      data: this.aFicha(guardado),
      message: `Trabajador ${guardado.nombreCompleto} registrado correctamente.`,
    };
  }

  // El RUT no se edita (igual que CU-66). `activo` permite desactivar o
  // reactivar; no se desactiva a quien todavía tiene equipos o consumibles.
  async editar(
    idTrabajador: number,
    dto: DatosTrabajadorEntrada & { activo?: unknown },
    actor: ActorTrabajadores,
  ) {
    this.exigirModulo(actor.id_empresa);
    const trabajador = await this.obtenerTrabajador(
      this.dataSource.manager,
      idTrabajador,
      actor.id_empresa,
    );
    if (dto.rut !== undefined && normalizarRut(dto.rut) !== trabajador.rut) {
      throw new BadRequestException('El RUT del trabajador no es editable.');
    }

    const anterior = this.aFicha(trabajador);
    const datos = validarDatosTrabajador(
      {
        nombre_completo: dto.nombre_completo ?? trabajador.nombreCompleto,
        direccion: dto.direccion ?? trabajador.direccion,
        comuna: dto.comuna !== undefined ? dto.comuna : trabajador.comuna,
        telefono: dto.telefono ?? trabajador.telefono,
        email: dto.email !== undefined ? dto.email : trabajador.email,
      },
      { exigirRut: false },
    );

    let activo = trabajador.activo;
    if (dto.activo !== undefined) {
      if (typeof dto.activo !== 'boolean') {
        throw new BadRequestException(
          'El campo activo debe ser verdadero o falso.',
        );
      }
      activo = dto.activo;
    }
    if (trabajador.activo && !activo) {
      const pendientes = await this.pendientesDe(trabajador.id_trabajador);
      if (pendientes.equipos > 0 || pendientes.consumibles > 0) {
        throw new ConflictException(
          `No se puede desactivar: el trabajador tiene ${pendientes.equipos} equipo(s) y ${pendientes.consumibles} consumible(s) asignados. Regístrelos de vuelta en bodega primero.`,
        );
      }
    }

    trabajador.nombreCompleto = datos.nombreCompleto;
    trabajador.direccion = datos.direccion;
    trabajador.comuna = datos.comuna;
    trabajador.telefono = datos.telefono;
    trabajador.email = datos.email;
    trabajador.activo = activo;
    const guardado = await this.trabajadorRepo.save(trabajador);

    await this.auditoriaService.create({
      id_usuario: actor.id_usuario,
      accion: anterior.activo && !activo ? 'DESACTIVAR' : 'ACTUALIZAR',
      entidad_afectada: 'trabajador_empresa',
      id_entidad_afectada: guardado.id_trabajador,
      valor_anterior: anterior,
      valor_nuevo: this.aFicha(guardado),
    });

    return {
      success: true,
      data: this.aFicha(guardado),
      message: 'Datos del trabajador actualizados correctamente.',
    };
  }

  private async pendientesDe(
    idTrabajador: number,
  ): Promise<{ equipos: number; consumibles: number }> {
    const [equipos, consumibles] = await Promise.all([
      this.dataSource.getRepository(UnidadEquipo).count({
        where: {
          idTrabajadorAsignado: idTrabajador,
          estado: ESTADO_ASIGNADO_TRABAJADOR,
        },
      }),
      this.dataSource
        .getRepository(InventarioTrabajador)
        .createQueryBuilder('i')
        .where('i.id_trabajador = :id AND i.cantidad > 0', { id: idTrabajador })
        .getCount(),
    ]);
    return { equipos, consumibles };
  }

  // ------------------------------------------------------------------ equipos

  // En bodega → Asignado a trabajador (una o varias unidades, todo o nada)
  async asignarEquipos(
    idTrabajador: number,
    dto: { ids_unidades?: unknown; observacion?: unknown },
    actor: ActorTrabajadores,
  ) {
    this.exigirModulo(actor.id_empresa);
    const ids = Array.isArray(dto.ids_unidades)
      ? [...new Set(dto.ids_unidades.map((v) => Number(v)))]
      : [];
    if (
      ids.length === 0 ||
      ids.some((id) => !Number.isInteger(id) || id <= 0)
    ) {
      throw new BadRequestException('Debe seleccionar al menos un equipo.');
    }
    if (ids.length > MAX_EQUIPOS_POR_ASIGNACION) {
      throw new BadRequestException(
        `Se pueden asignar como máximo ${MAX_EQUIPOS_POR_ASIGNACION} equipos por vez.`,
      );
    }
    const observacion = observacionOpcional(dto.observacion);

    const auditorias: Parameters<AuditoriaService['create']>[0][] = [];
    const resultado = await this.dataSource.transaction(async (manager) => {
      const trabajador = await this.obtenerTrabajador(
        manager,
        idTrabajador,
        actor.id_empresa,
      );
      if (!trabajador.activo) {
        throw new BadRequestException(
          'El trabajador está desactivado; no se le pueden asignar equipos.',
        );
      }

      // Sin relaciones eager: FOR UPDATE no admite el LEFT JOIN de tipoEquipo
      const unidades = await manager.find(UnidadEquipo, {
        where: { id_unidad: In(ids) },
        lock: { mode: 'pessimistic_write' },
        loadEagerRelations: false,
      });
      const errores: string[] = [];
      for (const id of ids) {
        const u = unidades.find((x) => x.id_unidad === id);
        if (!u || u.id_empresa !== actor.id_empresa) {
          errores.push(`El equipo #${id} no existe en su empresa.`);
        } else if (u.estado !== 'En bodega') {
          errores.push(
            `El equipo ${u.serialNumber} está "${u.estado}"; solo se asignan equipos "En bodega".`,
          );
        }
      }
      if (errores.length > 0) {
        throw new BadRequestException({
          success: false,
          message: errores.join(' '),
          errores,
        });
      }

      const fecha = ahoraChile();
      let motivo = `Asignado a trabajador de la empresa: ${trabajador.nombreCompleto} (${trabajador.rut}).`;
      if (observacion) motivo += ` Observación: ${observacion}`;

      for (const unidad of unidades) {
        const anterior = {
          estado: unidad.estado,
          id_bodega_actual: unidad.id_bodega_actual ?? null,
          ubicacion_fisica: unidad.ubicacionFisica ?? null,
        };
        const idBodegaOrigen = unidad.id_bodega_actual ?? null;

        unidad.estado = ESTADO_ASIGNADO_TRABAJADOR;
        unidad.idTrabajadorAsignado = trabajador.id_trabajador;
        // Igual que cualquier salida de bodega (CU-47/CU-79)
        unidad.id_bodega_actual = null;
        unidad.numeroPoste = null;
        unidad.ubicacionFisica = null;
        await manager.save(unidad);

        await manager.save(
          manager.create(HistorialEstado, {
            id_unidad: unidad.id_unidad,
            id_usuario: actor.id_usuario,
            estadoAnterior: anterior.estado,
            estadoNuevo: ESTADO_ASIGNADO_TRABAJADOR,
            motivo,
            fechaHora: fecha,
          }),
        );

        await manager.save(
          manager.create(MovimientoInventario, {
            id_tipo_equipo: unidad.id_tipo_equipo,
            id_unidad: unidad.id_unidad,
            id_empresa_origen: actor.id_empresa,
            ...(idBodegaOrigen ? { id_bodega_origen: idBodegaOrigen } : {}),
            id_usuario: actor.id_usuario,
            tipo_movimiento: MOVIMIENTO_ASIGNACION_TRABAJADOR,
            cantidad: 1,
            fecha: new Date(),
            referencia_id: trabajador.id_trabajador,
          }),
        );

        auditorias.push({
          id_usuario: actor.id_usuario,
          accion: 'CAMBIAR_ESTADO',
          entidad_afectada: 'unidad_equipo',
          id_entidad_afectada: unidad.id_unidad,
          valor_anterior: anterior,
          valor_nuevo: {
            estado: ESTADO_ASIGNADO_TRABAJADOR,
            id_trabajador: trabajador.id_trabajador,
            rut_trabajador: trabajador.rut,
            nombre_trabajador: trabajador.nombreCompleto,
            observacion,
          },
        });
      }

      return {
        trabajador,
        series: unidades.map((u) => u.serialNumber),
      };
    });

    for (const a of auditorias) await this.auditoriaService.create(a);

    return {
      success: true,
      asignados: resultado.series,
      message: `${resultado.series.length} equipo(s) asignado(s) a ${resultado.trabajador.nombreCompleto}.`,
    };
  }

  // Asignado a trabajador → En bodega (bodega de destino y ubicación física)
  async devolverEquipo(
    idUnidad: number,
    dto: {
      id_bodega_destino?: unknown;
      ubicacion_fisica?: unknown;
      observacion?: unknown;
    },
    actor: ActorTrabajadores,
  ) {
    this.exigirModulo(actor.id_empresa);
    const observacion = observacionOpcional(dto.observacion);
    const ubicacion =
      typeof dto.ubicacion_fisica === 'string'
        ? dto.ubicacion_fisica.trim()
        : '';
    if (ubicacion.length > 60) {
      throw new BadRequestException(
        'La ubicación física no puede superar los 60 caracteres.',
      );
    }

    let auditoria: Parameters<AuditoriaService['create']>[0] | null = null;
    const resultado = await this.dataSource.transaction(async (manager) => {
      const bodega = await this.obtenerBodegaActiva(
        manager,
        dto.id_bodega_destino,
        actor.id_empresa,
      );
      const unidad = await manager.findOne(UnidadEquipo, {
        where: { id_unidad: idUnidad, id_empresa: actor.id_empresa },
        lock: { mode: 'pessimistic_write' },
        loadEagerRelations: false,
      });
      if (!unidad) {
        throw new NotFoundException('El equipo solicitado no existe.');
      }
      if (unidad.estado !== ESTADO_ASIGNADO_TRABAJADOR) {
        throw new BadRequestException(
          `El equipo está "${unidad.estado}"; solo se reciben equipos "${ESTADO_ASIGNADO_TRABAJADOR}".`,
        );
      }
      const trabajador = unidad.idTrabajadorAsignado
        ? await manager.findOne(TrabajadorEmpresa, {
            where: { id_trabajador: unidad.idTrabajadorAsignado },
          })
        : null;

      unidad.estado = 'En bodega';
      unidad.idTrabajadorAsignado = null;
      unidad.id_bodega_actual = bodega.id_bodega;
      unidad.ubicacionFisica = ubicacion || null;
      await manager.save(unidad);

      let motivo = `Devuelto a bodega por trabajador de la empresa${trabajador ? `: ${trabajador.nombreCompleto} (${trabajador.rut})` : ''}. Bodega: ${bodega.nombre}.`;
      if (ubicacion) motivo += ` Ubicación física: ${ubicacion}.`;
      if (observacion) motivo += ` Observación: ${observacion}`;
      await manager.save(
        manager.create(HistorialEstado, {
          id_unidad: unidad.id_unidad,
          id_usuario: actor.id_usuario,
          estadoAnterior: ESTADO_ASIGNADO_TRABAJADOR,
          estadoNuevo: 'En bodega',
          motivo,
          fechaHora: ahoraChile(),
        }),
      );

      await manager.save(
        manager.create(MovimientoInventario, {
          id_tipo_equipo: unidad.id_tipo_equipo,
          id_unidad: unidad.id_unidad,
          id_empresa_destino: actor.id_empresa,
          id_bodega_destino: bodega.id_bodega,
          id_usuario: actor.id_usuario,
          tipo_movimiento: MOVIMIENTO_DEVOLUCION_TRABAJADOR,
          cantidad: 1,
          fecha: new Date(),
          ...(trabajador ? { referencia_id: trabajador.id_trabajador } : {}),
        }),
      );

      auditoria = {
        id_usuario: actor.id_usuario,
        accion: 'CAMBIAR_ESTADO',
        entidad_afectada: 'unidad_equipo',
        id_entidad_afectada: unidad.id_unidad,
        valor_anterior: {
          estado: ESTADO_ASIGNADO_TRABAJADOR,
          id_trabajador: trabajador?.id_trabajador ?? null,
          rut_trabajador: trabajador?.rut ?? null,
        },
        valor_nuevo: {
          estado: 'En bodega',
          id_bodega_actual: bodega.id_bodega,
          ubicacion_fisica: unidad.ubicacionFisica ?? null,
          observacion,
        },
      };
      return { unidad, bodega };
    });

    if (auditoria) await this.auditoriaService.create(auditoria);

    return {
      success: true,
      estadoActual: 'En bodega',
      message: `Equipo ${resultado.unidad.serialNumber} recibido en ${resultado.bodega.nombre}.`,
    };
  }

  // -------------------------------------------------------------- consumibles

  // Entrega de consumible por cantidad: descuenta stock de la bodega y suma
  // al saldo del trabajador.
  async asignarConsumible(
    idTrabajador: number,
    dto: {
      id_bodega?: unknown;
      id_tipo_equipo?: unknown;
      cantidad?: unknown;
      observacion?: unknown;
    },
    actor: ActorTrabajadores,
  ) {
    this.exigirModulo(actor.id_empresa);
    const cantidad = validarCantidad(dto.cantidad);
    const observacion = observacionOpcional(dto.observacion);

    let auditoria: Parameters<AuditoriaService['create']>[0] | null = null;
    const r = await this.dataSource.transaction(async (manager) => {
      const trabajador = await this.obtenerTrabajador(
        manager,
        idTrabajador,
        actor.id_empresa,
      );
      if (!trabajador.activo) {
        throw new BadRequestException(
          'El trabajador está desactivado; no se le pueden entregar consumibles.',
        );
      }
      const bodega = await this.obtenerBodegaActiva(
        manager,
        dto.id_bodega,
        actor.id_empresa,
      );
      const tipo = await this.obtenerConsumible(
        manager,
        dto.id_tipo_equipo,
        actor.id_empresa,
      );

      const stock = await manager.findOne(StockConsumible, {
        where: {
          id_bodega: bodega.id_bodega,
          id_tipo_equipo: tipo.id_tipo_equipo,
        },
        lock: { mode: 'pessimistic_write' },
      });
      const disponible = stock ? Number(stock.cantidad_disponible) : 0;
      if (!stock || disponible < cantidad) {
        // Mismo mensaje que CU-62
        throw new BadRequestException(
          `Stock insuficiente de [${tipo.nombre}] en [${bodega.nombre}]. ` +
            `Disponible: ${disponible} ${tipo.unidadMedida ?? 'unidades'}.`,
        );
      }
      stock.cantidad_disponible = redondear2(disponible - cantidad);
      await manager.save(stock);

      const saldo = await this.sumarSaldo(
        manager,
        trabajador.id_trabajador,
        tipo.id_tipo_equipo,
        cantidad,
      );

      await manager.save(
        manager.create(MovimientoInventario, {
          id_tipo_equipo: tipo.id_tipo_equipo,
          id_empresa_origen: actor.id_empresa,
          id_bodega_origen: bodega.id_bodega,
          id_usuario: actor.id_usuario,
          tipo_movimiento: MOVIMIENTO_ASIGNACION_TRABAJADOR,
          cantidad,
          fecha: new Date(),
          referencia_id: trabajador.id_trabajador,
        }),
      );

      auditoria = {
        id_usuario: actor.id_usuario,
        accion: 'ASIGNAR_CONSUMIBLE_TRABAJADOR',
        entidad_afectada: 'trabajador_empresa',
        id_entidad_afectada: trabajador.id_trabajador,
        valor_anterior: {
          id_tipo_equipo: tipo.id_tipo_equipo,
          saldo_trabajador: saldo.anterior,
          id_bodega: bodega.id_bodega,
          stock_bodega: disponible,
        },
        valor_nuevo: {
          id_tipo_equipo: tipo.id_tipo_equipo,
          cantidad,
          saldo_trabajador: saldo.nuevo,
          id_bodega: bodega.id_bodega,
          stock_bodega: Number(stock.cantidad_disponible),
          observacion,
        },
      };
      return { trabajador, tipo, bodega, saldo, stock };
    });

    if (auditoria) await this.auditoriaService.create(auditoria);

    const unidad = r.tipo.unidadMedida ?? 'unidades';
    return {
      success: true,
      saldo_trabajador: r.saldo.nuevo,
      stock_bodega: Number(r.stock.cantidad_disponible),
      message: `Se entregaron ${cantidad} ${unidad} de [${r.tipo.nombre}] a ${r.trabajador.nombreCompleto} desde [${r.bodega.nombre}].`,
    };
  }

  // Devolución de consumible: resta del saldo del trabajador y repone el stock
  // de la bodega elegida.
  async devolverConsumible(
    idTrabajador: number,
    dto: {
      id_bodega?: unknown;
      id_tipo_equipo?: unknown;
      cantidad?: unknown;
      observacion?: unknown;
    },
    actor: ActorTrabajadores,
  ) {
    this.exigirModulo(actor.id_empresa);
    const cantidad = validarCantidad(dto.cantidad);
    const observacion = observacionOpcional(dto.observacion);

    let auditoria: Parameters<AuditoriaService['create']>[0] | null = null;
    const r = await this.dataSource.transaction(async (manager) => {
      const trabajador = await this.obtenerTrabajador(
        manager,
        idTrabajador,
        actor.id_empresa,
      );
      const bodega = await this.obtenerBodegaActiva(
        manager,
        dto.id_bodega,
        actor.id_empresa,
      );
      const tipo = await this.obtenerConsumible(
        manager,
        dto.id_tipo_equipo,
        actor.id_empresa,
      );

      const registro = await manager.findOne(InventarioTrabajador, {
        where: {
          id_trabajador: trabajador.id_trabajador,
          id_tipo_equipo: tipo.id_tipo_equipo,
        },
        lock: { mode: 'pessimistic_write' },
      });
      const saldoAnterior = registro ? Number(registro.cantidad) : 0;
      if (!registro || saldoAnterior < cantidad) {
        throw new BadRequestException(
          `El trabajador solo tiene ${saldoAnterior} ${tipo.unidadMedida ?? 'unidades'} de [${tipo.nombre}].`,
        );
      }
      registro.cantidad = String(redondear2(saldoAnterior - cantidad));
      registro.fecha_actualizacion = new Date();
      await manager.save(registro);

      let stock = await manager.findOne(StockConsumible, {
        where: {
          id_bodega: bodega.id_bodega,
          id_tipo_equipo: tipo.id_tipo_equipo,
        },
        lock: { mode: 'pessimistic_write' },
      });
      const stockAnterior = stock ? Number(stock.cantidad_disponible) : 0;
      if (!stock) {
        stock = manager.create(StockConsumible, {
          id_bodega: bodega.id_bodega,
          id_tipo_equipo: tipo.id_tipo_equipo,
          cantidad_disponible: 0,
        });
      }
      stock.cantidad_disponible = redondear2(stockAnterior + cantidad);
      await manager.save(stock);

      await manager.save(
        manager.create(MovimientoInventario, {
          id_tipo_equipo: tipo.id_tipo_equipo,
          id_empresa_destino: actor.id_empresa,
          id_bodega_destino: bodega.id_bodega,
          id_usuario: actor.id_usuario,
          tipo_movimiento: MOVIMIENTO_DEVOLUCION_TRABAJADOR,
          cantidad,
          fecha: new Date(),
          referencia_id: trabajador.id_trabajador,
        }),
      );

      auditoria = {
        id_usuario: actor.id_usuario,
        accion: 'DEVOLVER_CONSUMIBLE_TRABAJADOR',
        entidad_afectada: 'trabajador_empresa',
        id_entidad_afectada: trabajador.id_trabajador,
        valor_anterior: {
          id_tipo_equipo: tipo.id_tipo_equipo,
          saldo_trabajador: saldoAnterior,
          id_bodega: bodega.id_bodega,
          stock_bodega: stockAnterior,
        },
        valor_nuevo: {
          id_tipo_equipo: tipo.id_tipo_equipo,
          cantidad,
          saldo_trabajador: Number(registro.cantidad),
          id_bodega: bodega.id_bodega,
          stock_bodega: Number(stock.cantidad_disponible),
          observacion,
        },
      };
      return { trabajador, tipo, bodega, registro, stock };
    });

    if (auditoria) await this.auditoriaService.create(auditoria);

    const unidad = r.tipo.unidadMedida ?? 'unidades';
    return {
      success: true,
      saldo_trabajador: Number(r.registro.cantidad),
      stock_bodega: Number(r.stock.cantidad_disponible),
      message: `Se recibieron ${cantidad} ${unidad} de [${r.tipo.nombre}] de ${r.trabajador.nombreCompleto} en [${r.bodega.nombre}].`,
    };
  }

  private async sumarSaldo(
    manager: EntityManager,
    idTrabajador: number,
    idTipo: number,
    cantidad: number,
  ): Promise<{ anterior: number; nuevo: number }> {
    // Upsert atómico: la restricción única (id_trabajador, id_tipo_equipo)
    // evita filas duplicadas con entregas simultáneas.
    const filas: { cantidad: string }[] = await manager.query(
      `INSERT INTO inventario_trabajador (id_trabajador, id_tipo_equipo, cantidad, fecha_actualizacion)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (id_trabajador, id_tipo_equipo)
       DO UPDATE SET cantidad = inventario_trabajador.cantidad + EXCLUDED.cantidad,
                     fecha_actualizacion = now()
       RETURNING cantidad`,
      [idTrabajador, idTipo, cantidad],
    );
    const nuevo = Number(filas[0].cantidad);
    return { anterior: redondear2(nuevo - cantidad), nuevo };
  }
}
