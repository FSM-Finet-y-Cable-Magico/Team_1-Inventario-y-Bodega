import {
  ForbiddenException,
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import { G3ClientService } from '../integraciones/g3/g3-client.service';
import { UnidadEquipo } from './entities/unidad-equipo.entity';
import { TipoEquipo } from './entities/tipo-equipo.entity';
import { Bodega } from '../bodegas/entities/bodega.entity';
import { StockConsumible } from '../bodegas/entities/stock-consumible.entity';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { EMPRESAS } from '../companies/companies.service';
import { formatearRut } from '../common/rut';
import { CatalogService } from './catalog.service';
import { HistorialEstado } from './entities/historial-estado.entity';
import { EditarDatosUnidadDto } from './dto/editar-datos-unidad.dto';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PrestamoExterno } from './entities/prestamo-externo.entity';
import { TrabajadorEmpresa } from '../trabajadores/entities/trabajador-empresa.entity';
import { ESTADO_ASIGNADO_TRABAJADOR } from '../trabajadores/trabajadores.constants';
import { AsignacionEquipoServicio } from '../integraciones/entities/asignacion-equipo-servicio.entity';
import { ProveedoresService } from '../proveedores/proveedores.service';
import { IntegracionCierre } from '../integraciones/entities/cierre-integracion.entity';
import {
  ESTADOS_CON_AVISO_GARANTIA,
  exigirConfirmacionGarantia,
  auditarAvisoGarantiaIgnorado,
} from './aviso-garantia';

const MAC_REGEX = /^([0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}$/;

// CU-71: estado visual del equipo al momento de la devolución (lista cerrada del CU)
const ESTADOS_VISUALES_DEVOLUCION = [
  'Sin daño visible',
  'Daño leve',
  'Daño grave',
  'No enciende',
  'Incompleto',
];

export const TRANSICIONES_PERMITIDAS: Record<string, string[]> = {
  'En bodega': [
    'Asignado a técnico',
    'En préstamo externo',
    'Dado de baja',
    // sc-119: solo por la asignación a trabajador (exige indicar el trabajador)
    ESTADO_ASIGNADO_TRABAJADOR,
  ],
  'Asignado a técnico': ['Instalado en cliente', 'En bodega', 'En revisión'],
  // sc-119: por analogía con 'Asignado a técnico' (sin instalación en cliente)
  [ESTADO_ASIGNADO_TRABAJADOR]: ['En bodega', 'En revisión'],
  'Instalado en cliente': ['En revisión'],
  'En revisión': ['En bodega', 'En préstamo externo', 'Dado de baja'],
  // CU-76: ratificado por el jefe de grupo (2026-09-07) — el retorno de
  // reparación externa deja el equipo "En revisión" para reevaluación.
  'En préstamo externo': ['En bodega', 'En revisión'],
  'Dado de baja': [],
};

// Inventario · UnitsService (servicio)
// CU-31 · Distinguiendo equipo individualizable de consumible
// CU-32 · Registrando unidad de equipo individualizable
// CU-33 · Consultando ficha de detalle de unidad de equipo
// CU-34 · Editando datos de unidad de equipo
// CU-35 · Gestionando transiciones de estado de equipo
// CU-36 · Registrando automáticamente cambio de estado de equipo
// CU-37 · Consultando historial completo de estados de equipo
// CU-48 · Consultando ubicación externa de equipo fuera de bodega
// CU-59 · Validando número de serie en salida de bodega
// CU-71 · Registrando devolución de equipo desde cliente
// CU-72 · Registrando resultado de revisión de equipo
// CU-73 · Mostrando información de equipo en devolución
// CU-74 · Reacondicionando equipo operativo desde revisión a bodega
// CU-75 · Enviando equipo a reparación externa
// CU-76 · Reingresando equipo desde reparación externa
// CU-77 · Consultando listado de equipos en revisión
// Listado de unidades (base de CU-33 y CU-35)
// Entidades: UnidadEquipo, TipoEquipo, Bodega, StockConsumible, Usuario, HistorialEstado, PrestamoExterno, AsignacionEquipoServicio, IntegracionCierre
@Injectable()
export class UnitsService {
  private readonly logger = new Logger(UnitsService.name);

  constructor(
    @InjectRepository(UnidadEquipo)
    private readonly unitRepository: Repository<UnidadEquipo>,
    @InjectRepository(HistorialEstado)
    private readonly historyRepository: Repository<HistorialEstado>,
    private readonly catalogService: CatalogService,
    private readonly dataSource: DataSource,
    private readonly auditoriaService: AuditoriaService,
    private readonly proveedoresService: ProveedoresService,
    private readonly g3Client: G3ClientService,
  ) {}

  // Listado de unidades (base de CU-33 y CU-35)
  async listarUnidades(
    filtros: { estado?: string; buscar?: string },
    idEmpresaContexto: number,
  ) {
    const qb = this.unitRepository
      .createQueryBuilder('unidad')
      .leftJoinAndSelect('unidad.tipoEquipo', 'tipoEquipo')
      .where('unidad.id_empresa = :idEmpresa', {
        idEmpresa: idEmpresaContexto,
      });

    if (filtros.estado) {
      qb.andWhere('unidad.estado = :estado', { estado: filtros.estado });
    }

    if (filtros.buscar) {
      qb.andWhere(
        '(unidad.serialNumber ILIKE :buscar OR unidad.macAddress ILIKE :buscar OR unidad.modelo ILIKE :buscar OR tipoEquipo.nombre ILIKE :buscar)',
        { buscar: `%${filtros.buscar.trim()}%` },
      );
    }

    const unidades = await qb.orderBy('unidad.id_unidad', 'DESC').getMany();

    const resultado: any[] = unidades.map((u) => ({
      id_unidad: u.id_unidad,
      numero_serie: u.serialNumber,
      mac_address: u.macAddress ?? null,
      modelo: u.modelo ?? u.tipoEquipo?.modelo ?? null,
      estado: u.estado,
      proveedor: u.proveedor ?? null,
      fecha_adquisicion: u.fechaAdquisicion,
      fecha_venc_garantia: u.fechaVencGarantia,
      // CU-38 E1: sin fecha de adquisición o sin garantía configurada
      garantia_no_calculable:
        !u.fechaAdquisicion ||
        u.tipoEquipo?.garantiaDias === null ||
        u.tipoEquipo?.garantiaDias === undefined,
      id_bodega_actual: u.id_bodega_actual,
      es_consumible: false,
      tipo_equipo: u.tipoEquipo
        ? {
            nombre: u.tipoEquipo.nombre,
            categoria: u.tipoEquipo.categoria,
            marca: u.tipoEquipo.marca ?? null,
            modelo: u.tipoEquipo.modelo ?? null,
          }
        : null,
    }));

    // CU-28/CU-31: los consumibles no son unidades individualizadas
    if (!filtros.estado || filtros.estado === 'En bodega') {
      const consumibleQb = this.dataSource
        .getRepository(StockConsumible)
        .createQueryBuilder('stock')
        .innerJoinAndSelect('stock.tipoEquipo', 'tipoEquipo')
        .innerJoin('stock.bodega', 'bodega')
        .where('bodega.id_empresa = :idEmpresa', {
          idEmpresa: idEmpresaContexto,
        })
        .andWhere('stock.cantidad_disponible > 0');

      if (filtros.buscar) {
        consumibleQb.andWhere('tipoEquipo.nombre ILIKE :buscar', {
          buscar: `%${filtros.buscar.trim()}%`,
        });
      }

      const consumibles = await consumibleQb
        .orderBy('stock.id_stock', 'DESC')
        .getMany();

      for (const c of consumibles) {
        const cantidad = Number(c.cantidad_disponible);
        const unidadMedida = c.tipoEquipo?.unidadMedida ?? 'unidades';
        resultado.push({
          // Usamos id negativo para distinguir del serializado y evitar colisiones visuales
          id_unidad: -c.id_stock,
          numero_serie: `${cantidad} ${unidadMedida}`,
          mac_address: null,
          modelo: null,
          estado: 'En bodega',
          proveedor: null,
          fecha_adquisicion: null,
          fecha_venc_garantia: null,
          garantia_no_calculable: true,
          id_bodega_actual: c.id_bodega,
          es_consumible: true,
          id_stock_consumible: c.id_stock,
          cantidad_disponible: cantidad,
          unidad_medida: unidadMedida,
          umbral_minimo:
            c.umbral_minimo === null || c.umbral_minimo === undefined
              ? null
              : Number(c.umbral_minimo),
          tipo_equipo: c.tipoEquipo
            ? {
                nombre: c.tipoEquipo.nombre,
                categoria: c.tipoEquipo.categoria,
                marca: c.tipoEquipo.marca ?? null,
                modelo: c.tipoEquipo.modelo ?? null,
              }
            : null,
        });
      }
    }

    // Ordenar por ID descendente
    return resultado.sort(
      (a, b) => Math.abs(b.id_unidad) - Math.abs(a.id_unidad),
    );
  }

  // CU-77 · Consultando listado de equipos en revisión
  async listarEnRevision(actor: any) {
    const qb = this.unitRepository
      .createQueryBuilder('unidad')
      .leftJoinAndSelect('unidad.tipoEquipo', 'tipoEquipo')
      .where('unidad.estado = :estado', { estado: 'En revisión' });

    // CU-77: aislamiento por empresa
    qb.andWhere('unidad.id_empresa = :idEmpresa', {
      idEmpresa: actor.id_empresa,
    });

    const unidades = await qb.orderBy('unidad.id_unidad', 'ASC').getMany();
    if (unidades.length === 0) return [];

    const idsUnidades = unidades.map((u) => u.id_unidad);

    // CU-77: fecha de ingreso a revisión = última transición hacia 'En revisión' en el historial
    const ingresos = await this.historyRepository
      .createQueryBuilder('historial')
      .distinctOn(['historial.id_unidad'])
      .where('historial.id_unidad IN (:...ids)', { ids: idsUnidades })
      .andWhere('historial.estado_nuevo = :estadoNuevo', {
        estadoNuevo: 'En revisión',
      })
      .orderBy('historial.id_unidad', 'ASC')
      .addOrderBy('historial.fecha_hora', 'DESC')
      .getMany();
    const mapaIngreso = new Map(
      ingresos.map((h) => [h.id_unidad, h.fechaHora]),
    );

    // Nota: por la máquina de estados
    const idsBodegas = [
      ...new Set(
        unidades
          .map((u) => u.id_bodega_actual)
          .filter((id): id is number => !!id),
      ),
    ];
    const bodegas = idsBodegas.length
      ? await this.dataSource
          .getRepository(Bodega)
          .findBy({ id_bodega: In(idsBodegas) })
      : [];
    const mapaBodegas = new Map(bodegas.map((b) => [b.id_bodega, b.nombre]));

    const ahora = Date.now();

    return unidades.map((u) => {
      const fechaIngreso = mapaIngreso.get(u.id_unidad) ?? null;
      const diasEnRevision = fechaIngreso
        ? Math.floor((ahora - new Date(fechaIngreso).getTime()) / 86400000)
        : null;

      return {
        id_unidad: u.id_unidad,
        numero_serie: u.serialNumber,
        tipo_equipo: u.tipoEquipo ? { nombre: u.tipoEquipo.nombre } : null,
        empresa: EMPRESAS.find((e) => e.id === u.id_empresa)?.nombre ?? null,
        bodega: u.id_bodega_actual
          ? (mapaBodegas.get(u.id_bodega_actual) ?? null)
          : null,
        fecha_ingreso_revision: fechaIngreso,
        dias_en_revision: diasEnRevision,
        diagnostico_tecnico: u.diagnosticoTecnico ?? null,
        // CU-94 (B): permite detectar equipos en revisión con garantía vigente
        fecha_venc_garantia: u.fechaVencGarantia ?? null,
      };
    });
  }

  // CU-32 · Registrando unidad de equipo individualizable
  async registrarUnidad(
    dto: {
      id_tipo_equipo: number;
      numero_serie: string;
      modelo?: string;
      id_bodega_actual: number;
      fecha_adquisicion?: string;
      mac_address?: string;
      proveedor?: string;
      observaciones?: string;
    },
    idEmpresaContexto: number,
  ) {
    if (!dto.id_tipo_equipo || !dto.numero_serie || !dto.id_bodega_actual) {
      throw new BadRequestException(
        'El tipo de equipo, el número de serie y la bodega de destino son campos obligatorios.',
      );
    }

    const naturaleza = await this.catalogService.determinarNaturalezaEquipo(
      dto.id_tipo_equipo,
      idEmpresaContexto,
    );
    if (naturaleza.clasificacion === 'CONSUMIBLE / VOLUMEN') {
      throw new BadRequestException(
        `Restricción de Flujo (CU-32): El ítem [${naturaleza.nombre}] está clasificado como Consumible. ` +
          `No se puede registrar de manera individualizada en esta tabla.`,
      );
    }

    this.catalogService.validarFormatoSerialNumber(dto.numero_serie.trim());

    const serieNormalizada = dto.numero_serie.trim();
    const existeUnidad = await this.unitRepository.findOne({
      where: { serialNumber: serieNormalizada },
    });

    if (existeUnidad) {
      throw new ConflictException(
        `El número de serie [${serieNormalizada}] ya se encuentra registrado en el sistema.`,
      );
    }

    let macNormalizada: string | undefined;
    if (dto.mac_address) {
      macNormalizada = dto.mac_address.trim().toUpperCase();
      if (!MAC_REGEX.test(macNormalizada)) {
        throw new BadRequestException(
          'El formato de la dirección MAC es inválido. Debe tener el formato XX:XX:XX:XX:XX:XX con dígitos hexadecimales.',
        );
      }
      const existeMac = await this.unitRepository.findOne({
        where: { macAddress: macNormalizada },
      });
      if (existeMac) {
        throw new ConflictException(
          `Conflicto de Inventario: La dirección MAC [${macNormalizada}] ya está registrada en otro equipo del sistema.`,
        );
      }
    }

    // CU-38 E1: sin fecha de adquisición la garantía no es calculable
    let fechaAdq: Date | null = null;
    if (dto.fecha_adquisicion) {
      fechaAdq = new Date(dto.fecha_adquisicion);
      if (isNaN(fechaAdq.getTime())) {
        throw new BadRequestException(
          'La fecha de adquisición no tiene un formato válido (DD/MM/YYYY).',
        );
      }
      // CU-32: la fecha de adquisición no puede ser futura
      const hoyFin = new Date();
      hoyFin.setHours(23, 59, 59, 999);
      if (fechaAdq > hoyFin) {
        throw new BadRequestException(
          'La fecha de adquisición no puede ser una fecha futura.',
        );
      }
    }

    // CU-38: vencimiento de garantía = fecha de adquisición + días del tipo de equipo
    const tipo = await this.dataSource.getRepository(TipoEquipo).findOne({
      where: { id_tipo_equipo: dto.id_tipo_equipo },
    });
    let fechaVencGarantia: Date | null = null;
    if (fechaAdq && tipo?.garantiaDias && tipo.garantiaDias > 0) {
      fechaVencGarantia = new Date(fechaAdq);
      fechaVencGarantia.setDate(
        fechaVencGarantia.getDate() + tipo.garantiaDias,
      );
    }

    const datosNuevaUnidad: Partial<UnidadEquipo> = {
      id_tipo_equipo: dto.id_tipo_equipo,
      id_empresa: idEmpresaContexto,
      serialNumber: serieNormalizada,
      modelo: dto.modelo ? dto.modelo.trim() : undefined,
      estado: 'En bodega',
      id_bodega_actual: dto.id_bodega_actual,
      fechaAdquisicion: fechaAdq ?? undefined,
      fechaVencGarantia: fechaVencGarantia,
      macAddress: macNormalizada ?? null,
      proveedor: dto.proveedor?.trim() || null,
      observaciones: dto.observaciones?.trim().slice(0, 300) || null,
    };

    const nuevaUnidad = this.unitRepository.create(datosNuevaUnidad);

    const unidadGuardada = await this.unitRepository.save(nuevaUnidad);

    return {
      success: true,
      id_unidad: unidadGuardada.id_unidad,
      numero_serie: unidadGuardada.serialNumber,
      estado: unidadGuardada.estado,
      id_empresa: unidadGuardada.id_empresa,
      message:
        'La unidad física de equipo ha sido registrada en el inventario e ingresada a la bodega con éxito.',
    };
  }

  // CU-31 · Distinguiendo equipo individualizable de consumible
  async ingresarConsumible(
    dto: { id_tipo_equipo: number; id_bodega: number; cantidad: number },
    idEmpresaContexto: number,
  ) {
    if (!dto.id_tipo_equipo || !dto.id_bodega) {
      throw new BadRequestException(
        'El tipo de equipo y la bodega de destino son campos obligatorios.',
      );
    }

    // CU-31 E1: si el tipo no tiene definido 'Requiere número de serie individual'
    const naturaleza = await this.catalogService.determinarNaturalezaEquipo(
      dto.id_tipo_equipo,
      idEmpresaContexto,
    );
    if (naturaleza.clasificacion !== 'CONSUMIBLE / VOLUMEN') {
      throw new BadRequestException(
        `El tipo [${naturaleza.nombre}] requiere número de serie individual. Debe registrarse como unidad de equipo, no por cantidad.`,
      );
    }

    // CU-28 E2: la cantidad debe ser un entero positivo mayor a 0
    const cantidad = Number(dto.cantidad);
    if (!Number.isInteger(cantidad) || cantidad <= 0) {
      throw new BadRequestException(
        'La cantidad debe ser un número entero positivo mayor a cero.',
      );
    }

    const bodega = await this.dataSource.getRepository(Bodega).findOne({
      where: { id_bodega: dto.id_bodega, id_empresa: idEmpresaContexto },
    });
    if (!bodega || !bodega.activa) {
      throw new BadRequestException(
        'La bodega de destino no existe o no está activa en su empresa.',
      );
    }

    const tipo = await this.dataSource.getRepository(TipoEquipo).findOne({
      where: { id_tipo_equipo: dto.id_tipo_equipo },
    });

    const stockRepo = this.dataSource.getRepository(StockConsumible);
    let stock = await stockRepo.findOne({
      where: { id_tipo_equipo: dto.id_tipo_equipo, id_bodega: dto.id_bodega },
    });
    if (!stock) {
      stock = stockRepo.create({
        id_tipo_equipo: dto.id_tipo_equipo,
        id_bodega: dto.id_bodega,
        cantidad_disponible: 0,
      });
    }
    stock.cantidad_disponible = Number(stock.cantidad_disponible) + cantidad;
    await stockRepo.save(stock);

    return {
      success: true,
      id_tipo_equipo: dto.id_tipo_equipo,
      id_bodega: dto.id_bodega,
      cantidad_ingresada: cantidad,
      cantidad_disponible: stock.cantidad_disponible,
      unidad_medida: tipo?.unidadMedida ?? null,
      message: `Se ingresaron ${cantidad} ${tipo?.unidadMedida ?? 'unidades'} de [${naturaleza.nombre}] al stock de la bodega [${bodega.nombre}].`,
    };
  }

  // CU-31 · Distinguiendo equipo individualizable de consumible
  async editarConsumible(
    idStock: number,
    dto: { cantidad_disponible?: number; umbral_minimo?: number },
    idEmpresaContexto: number,
    actorId: number,
  ) {
    if (!idStock || isNaN(idStock)) {
      throw new BadRequestException(
        'El identificador del stock consumible es inválido.',
      );
    }

    const stockRepo = this.dataSource.getRepository(StockConsumible);
    const stock = await stockRepo.findOne({
      where: { id_stock: idStock },
      relations: { bodega: true, tipoEquipo: true },
    });
    if (!stock || stock.bodega.id_empresa !== idEmpresaContexto) {
      throw new NotFoundException('Stock consumible no encontrado.');
    }

    const anterior = { ...stock };
    let cambioCantidad = false;
    let cambioUmbral = false;

    if (dto.cantidad_disponible !== undefined) {
      const cantidad = Number(dto.cantidad_disponible);
      if (isNaN(cantidad) || cantidad < 0) {
        throw new BadRequestException(
          'La cantidad disponible debe ser un número mayor o igual a cero.',
        );
      }
      cambioCantidad = Number(stock.cantidad_disponible) !== cantidad;
      stock.cantidad_disponible = cantidad;
    }

    if (dto.umbral_minimo !== undefined) {
      const umbral = Number(dto.umbral_minimo);
      if (isNaN(umbral) || umbral < 0 || umbral > 9999) {
        throw new BadRequestException(
          'El umbral mínimo debe ser un número entre 0 y 9999.',
        );
      }
      cambioUmbral = Number(stock.umbral_minimo) !== umbral;
      stock.umbral_minimo = umbral;
    }

    await stockRepo.save(stock);

    if (actorId && (cambioCantidad || cambioUmbral)) {
      await this.auditoriaService.create({
        id_usuario: actorId,
        accion: 'MODIFICAR',
        entidad_afectada: 'stock_consumible',
        id_entidad_afectada: stock.id_stock,
        valor_anterior: anterior,
        valor_nuevo: stock,
      });
    }

    return {
      success: true,
      id_stock: stock.id_stock,
      cantidad_disponible: Number(stock.cantidad_disponible),
      umbral_minimo: stock.umbral_minimo,
      unidad_medida: stock.tipoEquipo?.unidadMedida ?? null,
      message: 'Stock de consumible actualizado correctamente.',
    };
  }

  // CU-35 · Gestionando transiciones de estado de equipo
  // CU-36 · Registrando automáticamente cambio de estado de equipo
  async transicionarEstado(
    unitId: number,
    nuevoEstado: string,
    actor: any,
    motivoPayload?: string,
    diagnosticoPayload?: string,
    descripcionOtroPayload?: string,
    simularErrorHistorial?: boolean,
    ubicacionFisicaPayload?: string,
    bajaPayload?: { motivo: string; descripcion?: string | null },
    // CU-95: solo lo envía el endpoint de cambio de estado; los flujos que ya
    // mostraron el aviso (p. ej. la baja de CU-78) no lo pasan
    avisoGarantia?: { forzar: boolean },
    // QA 2026-12: datos que solo llegan desde "Cambiar estado" (PATCH
    // /unidades/:id/cambiar-estado). Si viene, se aplican las reglas del endpoint.
    desdeCambioEstado?: { idBodegaDestino?: number },
  ) {
    // CU-36: la observación es opcional, con máximo 300 caracteres
    const observacion = motivoPayload?.trim() || undefined;
    if (observacion && observacion.length > 300) {
      throw new BadRequestException(
        'La observación no puede superar los 300 caracteres.',
      );
    }

    // CU-47: la ubicación física es texto libre opcional, con máximo 60 caracteres
    const ubicacionFisica = ubicacionFisicaPayload?.trim() || null;
    if (ubicacionFisica && ubicacionFisica.length > 60) {
      throw new BadRequestException(
        'La ubicación física no puede superar los 60 caracteres.',
      );
    }

    // sc-128: solo unidades de la empresa del actor (aislamiento por empresa).
    // Una unidad de la otra empresa responde igual que una inexistente.
    const idEmpresaActor = (actor as { id_empresa?: number } | undefined)
      ?.id_empresa;
    if (idEmpresaActor == null) {
      throw new NotFoundException('El equipo solicitado no existe.');
    }
    const unidad = await this.unitRepository.findOne({
      where: { id_unidad: unitId, id_empresa: idEmpresaActor },
      relations: { tipoEquipo: true },
    });
    if (!unidad) {
      throw new NotFoundException('El equipo solicitado no existe.');
    }

    const estadoOrigen = unidad.estado;

    // CU-35 E1
    if (!TRANSICIONES_PERMITIDAS[estadoOrigen]?.includes(nuevoEstado)) {
      throw new BadRequestException(
        'Transición de estado no permitida para este equipo.',
      );
    }

    // QA 2026-12: reglas propias de "Cambiar estado"
    let bodegaDestino: Bodega | null = null;
    if (desdeCambioEstado) {
      // La baja definitiva exige motivo y, para el técnico, aprobación (CU-78)
      if (nuevoEstado === 'Dado de baja') {
        throw new BadRequestException(
          'Para dar de baja un equipo use la opción "Registrar baja definitiva".',
        );
      }
      // La asignación a técnico exige indicar el técnico y registrar la salida (CU-56)
      if (nuevoEstado === 'Asignado a técnico') {
        throw new BadRequestException(
          'Para asignar el equipo a un técnico registre una salida de bodega.',
        );
      }
      // El técnico solo opera los equipos que tiene asignados
      const roles: string[] = (actor as { roles?: string[] })?.roles ?? [];
      const esSoloTecnico =
        roles.includes('TECNICO_TERRENO') &&
        !roles.includes('ADMIN') &&
        !roles.includes('ADMIN_BODEGA');
      if (
        esSoloTecnico &&
        (estadoOrigen !== 'Asignado a técnico' ||
          unidad.idTecnicoAsignado !== actor.id_usuario)
      ) {
        throw new ForbiddenException(
          'Solo puede cambiar el estado de los equipos que tiene asignados.',
        );
      }
      // Volver a bodega exige indicar a qué bodega (si no, el equipo queda sin bodega)
      if (nuevoEstado === 'En bodega') {
        const destino = await this.validarDestinoOperativo(
          desdeCambioEstado.idBodegaDestino,
          ubicacionFisicaPayload,
          idEmpresaActor,
        );
        bodegaDestino = destino.bodega;
      }
    }

    // sc-119: la asignación a trabajador necesita el trabajador, así que va por
    // su propio flujo (POST /trabajadores/:id/equipos)
    if (nuevoEstado === ESTADO_ASIGNADO_TRABAJADOR) {
      throw new BadRequestException(
        'Para asignar el equipo a un trabajador de la empresa use la opción "Asignar a trabajador".',
      );
    }

    if (nuevoEstado === 'En revisión') {
      // CU-40 E1: diagnóstico técnico obligatorio al ingresar a revisión
      if (!diagnosticoPayload || diagnosticoPayload.trim() === '') {
        throw new BadRequestException(
          'Debe seleccionar un diagnóstico técnico para enviar el equipo a revisión.',
        );
      }

      const DIAGNOSTICOS_PERMITIDOS = [
        'No enciende',
        'Se reinicia continuamente',
        'Sin señal óptica',
        'Copla o puerto dañado',
        'Falla de configuración',
        'Daño físico visible',
        'Causa desconocida',
        'Otro',
      ];

      const diagnosticoNormalizado = diagnosticoPayload.trim();

      if (!DIAGNOSTICOS_PERMITIDOS.includes(diagnosticoNormalizado)) {
        throw new BadRequestException(
          `El diagnóstico seleccionado no es válido. Opciones permitidas: ${DIAGNOSTICOS_PERMITIDOS.join(', ')}.`,
        );
      }

      // CU-40 E1: si selecciona "Otro" debe incluir una descripción obligatoria
      if (diagnosticoNormalizado === 'Otro') {
        const descripcion =
          (descripcionOtroPayload ?? motivoPayload)?.trim() ?? '';
        if (descripcion.length < 5 || descripcion.length > 200) {
          throw new BadRequestException(
            'Debe ingresar una descripción cuando selecciona Otro.',
          );
        }
        unidad.diagnosticoTecnico = `Otro: ${descripcion}`;
      } else {
        unidad.diagnosticoTecnico = diagnosticoNormalizado;
      }
    }

    // CU-95: garantía vigente al registrar 'Dado de baja' o 'En revisión' → aviso
    if (avisoGarantia && ESTADOS_CON_AVISO_GARANTIA.includes(nuevoEstado)) {
      const vigentes = exigirConfirmacionGarantia(
        [unidad],
        avisoGarantia.forzar,
      );
      await auditarAvisoGarantiaIgnorado(
        this.auditoriaService,
        vigentes,
        nuevoEstado,
        actor.id_usuario,
      );
    }

    // CU-78: motivo de la baja definitiva
    if (nuevoEstado === 'Dado de baja' && bajaPayload) {
      unidad.motivoBaja = bajaPayload.motivo;
      unidad.motivoBajaDetalle = bajaPayload.descripcion ?? null;
    }

    // CU-47: ubicación física actual antes de la transición (para auditoría)
    const ubicacionOrigen = unidad.ubicacionFisica ?? null;

    // CU-47: al ingresar/reingresar a bodega se registra la ubicación física indicada
    if (nuevoEstado === 'En bodega') {
      unidad.ubicacionFisica = ubicacionFisica;
      if (bodegaDestino) unidad.id_bodega_actual = bodegaDestino.id_bodega;
      // Al volver a bodega el equipo deja de estar a cargo del técnico
      unidad.idTecnicoAsignado = null;
    }

    // sc-119: al salir de 'Asignado a trabajador' se libera el trabajador
    if (estadoOrigen === ESTADO_ASIGNADO_TRABAJADOR) {
      unidad.idTrabajadorAsignado = null;
    }

    if (estadoOrigen === 'En bodega' && nuevoEstado !== 'En bodega') {
      // CU-79 (B): se limpia con null explícito
      unidad.id_bodega_actual = null;
      unidad.numeroPoste = null;
      // CU-47: al salir de la bodega el sistema vacía automáticamente la ubicación física
      unidad.ubicacionFisica = null;
    }

    // CU-36: registro transaccional del cambio de estado con reintentos
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();

    const maxIntentos = 3;
    let ultimoError: Error | undefined;

    try {
      for (let intento = 0; intento < maxIntentos; intento++) {
        await queryRunner.startTransaction();
        try {
          unidad.estado = nuevoEstado;
          await queryRunner.manager.save(unidad);

          const fechaChile = new Date();

          // CU-36/CU-40: el historial registra la observación opcional y, al entrar a revisión
          let motivoHistorial = observacion ?? 'Cambio de estado ordinario';
          // CU-47: la ubicación física queda registrada junto al cambio de estado
          if (nuevoEstado === 'En bodega' && ubicacionFisica) {
            motivoHistorial += `. Ubicación física: ${ubicacionFisica}`;
          }
          // CU-78/CU-79: el historial deja constancia del motivo de la baja
          if (nuevoEstado === 'Dado de baja' && unidad.motivoBaja) {
            motivoHistorial = `Baja definitiva. Motivo: ${unidad.motivoBaja}`;
            if (unidad.motivoBajaDetalle)
              motivoHistorial += ` (${unidad.motivoBajaDetalle})`;
            if (observacion) motivoHistorial += `. Observación: ${observacion}`;
          }
          if (nuevoEstado === 'En revisión') {
            motivoHistorial = `Ingreso a taller técnico. Diagnóstico: ${unidad.diagnosticoTecnico}`;
            // si la descripción de "Otro" vino en el campo de observación (compatibilidad)
            const obsExtra =
              !descripcionOtroPayload &&
              unidad.diagnosticoTecnico?.startsWith('Otro:')
                ? undefined
                : observacion;
            if (obsExtra) motivoHistorial += `. Observación: ${obsExtra}`;
          }

          const nuevoHistorial = this.historyRepository.create({
            id_unidad: unidad.id_unidad,
            id_usuario: actor.id_usuario,
            estadoAnterior: estadoOrigen,
            estadoNuevo: nuevoEstado,
            motivo: motivoHistorial,
            fechaHora: fechaChile,
          });

          if (simularErrorHistorial) {
            throw new Error(
              'Simulación de error al registrar el historial de estados.',
            );
          }

          await queryRunner.manager.save(nuevoHistorial);
          await queryRunner.commitTransaction();

          // CU-47: auditoría de la transición; valor_nuevo incluye la ubicación física
          await this.auditoriaService.create({
            id_usuario: actor.id_usuario,
            // CU-78/CU-79 (D): la baja definitiva se audita con su propia acción e incluye número
            accion:
              nuevoEstado === 'Dado de baja'
                ? 'BAJA_DEFINITIVA'
                : 'CAMBIAR_ESTADO',
            entidad_afectada: 'unidad_equipo',
            id_entidad_afectada: unidad.id_unidad,
            valor_anterior: {
              estado: estadoOrigen,
              ubicacion_fisica: ubicacionOrigen,
            },
            valor_nuevo:
              nuevoEstado === 'Dado de baja'
                ? {
                    estado: nuevoEstado,
                    numero_serie: unidad.serialNumber,
                    motivo_baja: unidad.motivoBaja ?? null,
                    motivo_baja_detalle: unidad.motivoBajaDetalle ?? null,
                    id_empresa: unidad.id_empresa,
                  }
                : {
                    estado: nuevoEstado,
                    ubicacion_fisica: unidad.ubicacionFisica ?? null,
                  },
          });

          return {
            success: true,
            estadoActual: unidad.estado,
            diagnostico_registrado: unidad.diagnosticoTecnico ?? 'N/A',
            ubicacion_fisica: unidad.ubicacionFisica ?? null,
            // CU-78: motivo con el que quedó registrada la baja definitiva
            motivo_baja: unidad.motivoBaja ?? null,
          };
        } catch (err) {
          ultimoError = err instanceof Error ? err : new Error(String(err));
          await queryRunner.rollbackTransaction().catch(() => {
            /* la transacción ya puede estar abortada */
          });
          if (intento < maxIntentos - 1) {
            await new Promise((resolve) =>
              setTimeout(resolve, 100 * (intento + 1)),
            );
          }
        }
      }

      throw new BadRequestException(
        'Error al registrar el cambio en el historial. El sistema reintentó la escritura pero el error persiste.',
      );
    } finally {
      await queryRunner.release();
    }
  }

  // Apoyo de CU-71, CU-72, CU-74
  private async validarDestinoOperativo(
    idBodegaDestino: number | undefined,
    ubicacionFisicaInput: string | undefined,
    idEmpresaContexto: number,
  ): Promise<{ bodega: Bodega; ubicacionFisica: string | null }> {
    // CU-74 E1
    if (!idBodegaDestino) {
      throw new BadRequestException(
        'Debe seleccionar una bodega de destino para continuar.',
      );
    }
    const bodega = await this.dataSource.getRepository(Bodega).findOne({
      where: { id_bodega: idBodegaDestino, id_empresa: idEmpresaContexto },
    });
    if (!bodega || !bodega.activa) {
      throw new BadRequestException(
        'La bodega de destino no existe o no está activa en su empresa.',
      );
    }
    const ubicacionFisica = ubicacionFisicaInput?.trim() || null;
    if (ubicacionFisica && ubicacionFisica.length > 60) {
      throw new BadRequestException(
        'La ubicación física no puede superar los 60 caracteres.',
      );
    }
    return { bodega, ubicacionFisica };
  }

  // Apoyo de CU-72, CU-75
  private validarRutOpcional(rut: string | undefined): string | null {
    if (!rut || !rut.trim()) return null;
    const rutNormalizado = rut.trim().toUpperCase();
    if (!/^\d{7,8}-[0-9K]$/.test(rutNormalizado)) {
      throw new BadRequestException('El RUT debe tener el formato XXXXXXXX-X.');
    }
    if (!this.proveedoresService.validarRut(rutNormalizado)) {
      throw new BadRequestException(
        'El dígito verificador del RUT no es válido.',
      );
    }
    return rutNormalizado;
  }

  // Apoyo de CU-72, CU-75
  private validarDatosReparacionExterna(
    dto: {
      nombre_receptor?: string;
      rut_receptor?: string;
      fecha_retorno_estimada?: string;
      descripcion_falla?: string;
    },
    hoy: Date,
  ): {
    nombreReceptor: string;
    rutReceptor: string | null;
    fechaRetorno: Date;
    descripcionFalla: string;
  } {
    const nombreReceptor = dto.nombre_receptor?.trim() ?? '';
    if (nombreReceptor.length < 3 || nombreReceptor.length > 80) {
      throw new BadRequestException(
        'El nombre del receptor debe tener entre 3 y 80 caracteres.',
      );
    }

    const rutReceptor = this.validarRutOpcional(dto.rut_receptor);

    if (!dto.fecha_retorno_estimada) {
      throw new BadRequestException(
        'La fecha estimada de retorno es obligatoria.',
      );
    }
    const fechaRetorno = new Date(dto.fecha_retorno_estimada);
    if (isNaN(fechaRetorno.getTime()) || fechaRetorno <= hoy) {
      throw new BadRequestException(
        'La fecha estimada de retorno debe ser posterior a la fecha actual.',
      );
    }

    const descripcionFalla = dto.descripcion_falla?.trim() ?? '';
    if (descripcionFalla.length < 5 || descripcionFalla.length > 300) {
      throw new BadRequestException(
        'La descripción de la falla debe tener entre 5 y 300 caracteres.',
      );
    }

    return { nombreReceptor, rutReceptor, fechaRetorno, descripcionFalla };
  }

  // CU-74 · Reacondicionando equipo operativo desde revisión a bodega
  async reacondicionarEquipo(
    idUnidad: number,
    dto: {
      id_bodega_destino?: number;
      ubicacion_fisica?: string;
      observacion?: string;
    },
    actor: any,
  ) {
    if (!idUnidad || isNaN(idUnidad)) {
      throw new BadRequestException('El ID de la unidad es inválido.');
    }

    const unidad = await this.unitRepository.findOne({
      where: { id_unidad: idUnidad, id_empresa: actor.id_empresa },
    });
    if (!unidad) throw new NotFoundException('El equipo solicitado no existe.');

    // Precondición del CU-74: solo se puede reacondicionar desde 'En revisión'
    if (unidad.estado !== 'En revisión') {
      throw new BadRequestException(
        'Transición de estado no permitida para este equipo.',
      );
    }

    const { bodega, ubicacionFisica } = await this.validarDestinoOperativo(
      dto.id_bodega_destino,
      dto.ubicacion_fisica,
      actor.id_empresa,
    );

    // Observación opcional (≤300); si no se indica, el historial usa un texto por defecto
    const observacion = dto.observacion?.trim() || undefined;
    if (observacion && observacion.length > 300) {
      throw new BadRequestException(
        'La observación no puede superar los 300 caracteres.',
      );
    }

    const estadoOrigen = unidad.estado;
    const ubicacionOrigen = unidad.ubicacionFisica ?? null;

    let motivoHistorial =
      observacion ?? 'Reacondicionamiento: equipo operativo enviado a bodega';
    if (ubicacionFisica) {
      motivoHistorial += `. Ubicación física: ${ubicacionFisica}`;
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      unidad.estado = 'En bodega';
      unidad.id_bodega_actual = bodega.id_bodega;
      unidad.ubicacionFisica = ubicacionFisica;
      await queryRunner.manager.save(unidad);

      const fechaChile = new Date();
      const nuevoHistorial = this.historyRepository.create({
        id_unidad: unidad.id_unidad,
        id_usuario: actor.id_usuario,
        estadoAnterior: estadoOrigen,
        estadoNuevo: 'En bodega',
        motivo: motivoHistorial,
        fechaHora: fechaChile,
      });
      await queryRunner.manager.save(nuevoHistorial);

      await queryRunner.commitTransaction();
    } catch {
      await queryRunner.rollbackTransaction();
      throw new BadRequestException(
        'Error al registrar el reacondicionamiento del equipo. Intente nuevamente.',
      );
    } finally {
      await queryRunner.release();
    }

    await this.auditoriaService.create({
      id_usuario: actor.id_usuario,
      accion: 'CAMBIAR_ESTADO',
      entidad_afectada: 'unidad_equipo',
      id_entidad_afectada: unidad.id_unidad,
      valor_anterior: {
        estado: estadoOrigen,
        ubicacion_fisica: ubicacionOrigen,
      },
      valor_nuevo: {
        estado: 'En bodega',
        ubicacion_fisica: unidad.ubicacionFisica ?? null,
        id_bodega_actual: unidad.id_bodega_actual,
      },
    });

    return {
      success: true,
      estadoActual: unidad.estado,
      id_bodega_actual: unidad.id_bodega_actual,
      ubicacion_fisica: unidad.ubicacionFisica ?? null,
      message:
        'El equipo fue reacondicionado y enviado a bodega correctamente.',
    };
  }

  // CU-75 · Enviando equipo a reparación externa
  async enviarAReparacionExterna(
    idUnidad: number,
    dto: {
      nombre_receptor?: string;
      rut_receptor?: string;
      fecha_retorno_estimada?: string;
      descripcion_falla?: string;
    },
    actor: any,
  ) {
    if (!idUnidad || isNaN(idUnidad)) {
      throw new BadRequestException('El ID de la unidad es inválido.');
    }

    const unidad = await this.unitRepository.findOne({
      where: { id_unidad: idUnidad, id_empresa: actor.id_empresa },
    });
    if (!unidad) throw new NotFoundException('El equipo solicitado no existe.');

    // Precondición del CU-75: solo se puede enviar a reparación externa desde 'En revisión'
    if (unidad.estado !== 'En revisión') {
      throw new BadRequestException(
        'Transición de estado no permitida para este equipo.',
      );
    }

    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const { nombreReceptor, rutReceptor, fechaRetorno, descripcionFalla } =
      this.validarDatosReparacionExterna(dto, hoy);

    const estadoOrigen = unidad.estado;
    const motivoHistorial = `Envío a reparación externa. Receptor: ${nombreReceptor}. Retorno estimado: ${dto.fecha_retorno_estimada}.`;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      unidad.estado = 'En préstamo externo';
      await queryRunner.manager.save(unidad);

      const prestamo = queryRunner.manager.create(PrestamoExterno, {
        tipo: 'REPARACION_EXTERNA',
        id_empresa: actor.id_empresa,
        id_unidad: unidad.id_unidad,
        nombreReceptor,
        rutReceptor,
        fechaRetornoEstimada: fechaRetorno,
        detalle: descripcionFalla,
        estado: 'ACTIVO',
        idUsuarioRegistro: actor.id_usuario,
      });
      await queryRunner.manager.save(prestamo);

      const fechaChile = new Date();
      const nuevoHistorial = this.historyRepository.create({
        id_unidad: unidad.id_unidad,
        id_usuario: actor.id_usuario,
        estadoAnterior: estadoOrigen,
        estadoNuevo: 'En préstamo externo',
        motivo: motivoHistorial,
        fechaHora: fechaChile,
      });
      await queryRunner.manager.save(nuevoHistorial);

      await queryRunner.commitTransaction();
    } catch {
      await queryRunner.rollbackTransaction();
      throw new BadRequestException(
        'Error al registrar el envío a reparación externa. Intente nuevamente.',
      );
    } finally {
      await queryRunner.release();
    }

    await this.auditoriaService.create({
      id_usuario: actor.id_usuario,
      accion: 'CAMBIAR_ESTADO',
      entidad_afectada: 'unidad_equipo',
      id_entidad_afectada: unidad.id_unidad,
      valor_anterior: { estado: estadoOrigen },
      valor_nuevo: { estado: 'En préstamo externo' },
    });

    return {
      success: true,
      estadoActual: unidad.estado,
      message: 'El equipo fue enviado a reparación externa correctamente.',
    };
  }

  // CU-76 · Reingresando equipo desde reparación externa
  async registrarRetornoReparacion(
    idUnidad: number,
    dto: {
      resultado?: 'REPARADO' | 'NO_REPARADO';
      observacion?: string;
      forzar_aviso_garantia?: boolean;
    },
    actor: any,
  ) {
    if (!idUnidad || isNaN(idUnidad)) {
      throw new BadRequestException('El ID de la unidad es inválido.');
    }

    const unidad = await this.unitRepository.findOne({
      where: { id_unidad: idUnidad, id_empresa: actor.id_empresa },
    });
    if (!unidad) throw new NotFoundException('El equipo solicitado no existe.');

    // Precondición del CU-76: 'En préstamo externo' con préstamo de reparación externa activo
    if (unidad.estado !== 'En préstamo externo') {
      throw new BadRequestException(
        'Transición de estado no permitida para este equipo.',
      );
    }

    const prestamoRepo = this.dataSource.getRepository(PrestamoExterno);
    const prestamo = await prestamoRepo.findOne({
      where: {
        id_unidad: unidad.id_unidad,
        tipo: 'REPARACION_EXTERNA',
        estado: 'ACTIVO',
      },
    });
    if (!prestamo) {
      throw new BadRequestException(
        'Transición de estado no permitida para este equipo.',
      );
    }

    if (!['REPARADO', 'NO_REPARADO'].includes(dto.resultado ?? '')) {
      throw new BadRequestException(
        'Debe seleccionar el resultado del servicio (Reparado o No reparado).',
      );
    }

    // CU-76 Excepción
    const observacion = dto.observacion?.trim() ?? '';
    if (observacion.length < 5) {
      throw new BadRequestException(
        'La observación debe tener al menos 5 caracteres.',
      );
    }
    if (observacion.length > 300) {
      throw new BadRequestException(
        'La observación no puede superar los 300 caracteres.',
      );
    }

    // CU-95: aviso de garantía vigente antes de pasar a 'En revisión'
    const vigentes = exigirConfirmacionGarantia(
      [unidad],
      dto.forzar_aviso_garantia,
    );
    await auditarAvisoGarantiaIgnorado(
      this.auditoriaService,
      vigentes,
      'En revisión',
      actor.id_usuario,
    );

    const estadoOrigen = unidad.estado;
    const motivoHistorial = `Retorno de reparación externa: ${dto.resultado === 'REPARADO' ? 'Reparado' : 'No reparado'}. ${observacion}`;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      unidad.estado = 'En revisión';
      await queryRunner.manager.save(unidad);

      prestamo.estado = 'CERRADO';
      prestamo.fechaRetornoReal = new Date();
      prestamo.resultado = dto.resultado;
      await queryRunner.manager.save(prestamo);

      const fechaChile = new Date();
      const nuevoHistorial = this.historyRepository.create({
        id_unidad: unidad.id_unidad,
        id_usuario: actor.id_usuario,
        estadoAnterior: estadoOrigen,
        estadoNuevo: 'En revisión',
        motivo: motivoHistorial,
        fechaHora: fechaChile,
      });
      await queryRunner.manager.save(nuevoHistorial);

      await queryRunner.commitTransaction();
    } catch {
      await queryRunner.rollbackTransaction();
      throw new BadRequestException(
        'Error al registrar el retorno de reparación externa. Intente nuevamente.',
      );
    } finally {
      await queryRunner.release();
    }

    await this.auditoriaService.create({
      id_usuario: actor.id_usuario,
      accion: 'CAMBIAR_ESTADO',
      entidad_afectada: 'unidad_equipo',
      id_entidad_afectada: unidad.id_unidad,
      valor_anterior: { estado: estadoOrigen },
      valor_nuevo: { estado: 'En revisión', resultado: dto.resultado },
    });

    return {
      success: true,
      estadoActual: unidad.estado,
      message: 'El retorno de reparación externa fue registrado correctamente.',
    };
  }

  // CU-72 · Registrando resultado de revisión de equipo
  async registrarResultadoRevision(
    unitId: number,
    dto: {
      resultado: 'OPERATIVO' | 'REPARACION_EXTERNA' | 'BAJA';
      id_bodega_actual?: number;
      ubicacion_fisica?: string;
      nombre_receptor?: string;
      rut_receptor?: string;
      fecha_retorno_estimada?: string;
      descripcion_falla?: string;
      motivo?: string;
      forzar_aviso_garantia?: boolean;
    },
    actor: any,
  ) {
    const unidad = await this.unitRepository.findOne({
      where: { id_unidad: unitId, id_empresa: actor.id_empresa },
      relations: { tipoEquipo: true },
    });
    if (!unidad) throw new NotFoundException('El equipo solicitado no existe.');

    // Precondición del CU-72: solo se puede registrar resultado desde 'En revisión'
    if (unidad.estado !== 'En revisión') {
      throw new BadRequestException(
        `Transición de estado no permitida para este equipo. Estado actual: ${unidad.estado}.`,
      );
    }

    if (!['OPERATIVO', 'REPARACION_EXTERNA', 'BAJA'].includes(dto.resultado)) {
      throw new BadRequestException(
        'Debe seleccionar un resultado de revisión válido.',
      );
    }

    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);

    let nuevoEstado: string;
    let motivoHistorial: string;
    let prestamoData: Partial<PrestamoExterno> | null = null;

    if (dto.resultado === 'OPERATIVO') {
      // CU-74: misma validación de bodega destino + ubicación física que usa
      const { bodega, ubicacionFisica: ubicacion } =
        await this.validarDestinoOperativo(
          dto.id_bodega_actual,
          dto.ubicacion_fisica,
          actor.id_empresa,
        );
      nuevoEstado = 'En bodega';
      unidad.id_bodega_actual = bodega.id_bodega;
      unidad.ubicacionFisica = ubicacion;
      motivoHistorial = `Resultado de revisión: Operativo. Ubicación física: ${ubicacion ?? 'no registrada'}.`;
    } else if (dto.resultado === 'REPARACION_EXTERNA') {
      // CU-75: misma validación (+ RUT opcional) que usa el envío directo a reparación externa
      const { nombreReceptor, rutReceptor, fechaRetorno, descripcionFalla } =
        this.validarDatosReparacionExterna(dto, hoy);
      nuevoEstado = 'En préstamo externo';
      prestamoData = {
        tipo: 'REPARACION_EXTERNA',
        id_empresa: actor.id_empresa,
        id_unidad: unidad.id_unidad,
        nombreReceptor,
        rutReceptor,
        fechaRetornoEstimada: fechaRetorno,
        detalle: descripcionFalla,
        estado: 'ACTIVO',
        idUsuarioRegistro: actor.id_usuario,
      };
      motivoHistorial = `Resultado de revisión: Requiere reparación externa. Receptor: ${nombreReceptor}. Retorno estimado: ${dto.fecha_retorno_estimada}.`;
    } else {
      // (C) BAJA — E1: garantía vigente exige confirmación explícita con el aviso unificado
      const motivo = dto.motivo?.trim() ?? '';
      if (motivo.length === 0 || motivo.length > 200) {
        throw new BadRequestException(
          'Debe ingresar un motivo de baja (máximo 200 caracteres).',
        );
      }
      const vigentes = exigirConfirmacionGarantia(
        [unidad],
        dto.forzar_aviso_garantia,
      );
      await auditarAvisoGarantiaIgnorado(
        this.auditoriaService,
        vigentes,
        'Dado de baja',
        actor.id_usuario,
      );
      nuevoEstado = 'Dado de baja';
      motivoHistorial = `Resultado de revisión: Dado de baja. Motivo: ${motivo}.`;
    }

    const estadoOrigen = unidad.estado;
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      unidad.estado = nuevoEstado;
      await queryRunner.manager.save(unidad);

      if (prestamoData) {
        const prestamo = queryRunner.manager.create(
          PrestamoExterno,
          prestamoData,
        );
        await queryRunner.manager.save(prestamo);
      }

      const fechaChile = new Date();
      const nuevoHistorial = this.historyRepository.create({
        id_unidad: unidad.id_unidad,
        id_usuario: actor.id_usuario,
        estadoAnterior: estadoOrigen,
        estadoNuevo: nuevoEstado,
        motivo: motivoHistorial,
        fechaHora: fechaChile,
      });
      await queryRunner.manager.save(nuevoHistorial);

      await queryRunner.commitTransaction();
    } catch {
      await queryRunner.rollbackTransaction();
      throw new BadRequestException(
        'Error al registrar el resultado de la revisión. Intente nuevamente.',
      );
    } finally {
      await queryRunner.release();
    }

    await this.auditoriaService.create({
      id_usuario: actor.id_usuario,
      accion: 'CAMBIAR_ESTADO',
      entidad_afectada: 'unidad_equipo',
      id_entidad_afectada: unidad.id_unidad,
      valor_anterior: { estado: estadoOrigen },
      valor_nuevo: { estado: nuevoEstado, resultado: dto.resultado },
    });

    return {
      success: true,
      estadoActual: unidad.estado,
      message: 'El resultado de la revisión fue registrado correctamente.',
    };
  }

  // CU-59 · Validando número de serie en salida de bodega
  async verificarSerie(
    numeroSerie: string,
    idEmpresaContexto: number,
    idBodega?: number,
  ) {
    const serie = (numeroSerie ?? '').trim();
    const unidad =
      serie === ''
        ? null
        : await this.unitRepository.findOne({
            where: { serialNumber: serie, id_empresa: idEmpresaContexto },
          });

    if (!unidad) {
      return { existe: false, disponible: false };
    }

    const disponible =
      unidad.estado === 'En bodega' &&
      (idBodega === undefined || unidad.id_bodega_actual === idBodega);

    return {
      existe: true,
      numero_serie: unidad.serialNumber,
      estado: unidad.estado,
      id_bodega_actual: unidad.id_bodega_actual ?? null,
      disponible,
    };
  }

  // Apoyo de CU-71, CU-73
  private async buscarClienteInstalacion(
    numeroSerie: string,
    idEmpresa: number,
  ): Promise<{ nombre: string | null; direccion: string | null }> {
    const cierre = await this.dataSource
      .getRepository(IntegracionCierre)
      .createQueryBuilder('c')
      .where('c.id_empresa = :idEmpresa', { idEmpresa })
      .andWhere('c.acciones_aplicadas @> :filtro::jsonb', {
        filtro: JSON.stringify([
          { numero_serie: numeroSerie, estado_nuevo: 'Instalado en cliente' },
        ]),
      })
      .orderBy('c.fecha_proceso', 'DESC')
      .getOne();

    const payload = cierre?.payload as
      | {
          cliente?: { nombre_completo?: unknown };
          direccion?: { direccion?: unknown; comuna?: unknown };
        }
      | undefined;
    const cliente = payload?.cliente;
    const direccion = payload?.direccion;
    const nombre =
      typeof cliente?.nombre_completo === 'string' &&
      cliente.nombre_completo.trim() !== ''
        ? cliente.nombre_completo.trim()
        : null;
    const partesDireccion = [direccion?.direccion, direccion?.comuna].filter(
      (p) => typeof p === 'string' && p.trim() !== '',
    ) as string[];

    return {
      nombre,
      direccion:
        partesDireccion.length > 0
          ? partesDireccion.map((p) => p.trim()).join(', ')
          : null,
    };
  }

  // CU-73 · Mostrando información de equipo en devolución
  async consultarParaDevolucion(numeroSerie: string, actor: any) {
    const serie = (numeroSerie ?? '').trim();
    if (serie === '') {
      throw new BadRequestException('El número de serie es obligatorio.');
    }

    const unidad = await this.unitRepository.findOne({
      where: { serialNumber: serie, id_empresa: actor.id_empresa },
      relations: { tipoEquipo: true },
    });
    if (!unidad) throw new NotFoundException('El equipo solicitado no existe.');

    // CU-71 E1
    if (unidad.estado !== 'Instalado en cliente') {
      throw new BadRequestException(
        `Transición de estado no permitida para este equipo. Estado actual: ${unidad.estado}.`,
      );
    }

    const cliente = await this.buscarClienteInstalacion(
      unidad.serialNumber,
      actor.id_empresa,
    );

    // CU-73: últimos 5 cambios de estado del historial de la unidad (CU-37)
    const ultimosCambios = await this.historyRepository.find({
      where: { id_unidad: unidad.id_unidad },
      order: { fechaHora: 'DESC', id_historial: 'DESC' },
      take: 5,
    });

    const datos = {
      tipo: unidad.tipoEquipo?.nombre ?? null,
      marca: unidad.tipoEquipo?.marca ?? null,
      modelo: unidad.modelo ?? unidad.tipoEquipo?.modelo ?? null,
      // CU-73: fechas en DD/MM/YYYY; sin vencimiento → literal 'Sin garantía' (CU-38/CU-39)
      fecha_adquisicion: this.formatearFechaDDMMYYYY(unidad.fechaAdquisicion),
      fecha_venc_garantia:
        this.formatearFechaDDMMYYYY(unidad.fechaVencGarantia) ?? 'Sin garantía',
      nombre_cliente: cliente.nombre,
      direccion_instalacion: cliente.direccion,
    };

    // CU-73 E1: se indican explícitamente los campos no registrados
    const etiquetas: Record<string, string> = {
      tipo: 'Tipo de equipo',
      marca: 'Marca',
      modelo: 'Modelo',
      fecha_adquisicion: 'Fecha de adquisición',
      nombre_cliente: 'Nombre del cliente',
      direccion_instalacion: 'Dirección de instalación',
    };
    const camposNoRegistrados = Object.keys(etiquetas)
      .filter((campo) => datos[campo as keyof typeof datos] === null)
      .map((campo) => etiquetas[campo]);

    return {
      id_unidad: unidad.id_unidad,
      numero_serie: unidad.serialNumber,
      estado: unidad.estado,
      ...datos,
      ultimos_cambios_estado: ultimosCambios.map((h) => ({
        fecha_hora: h.fechaHora,
        estado_anterior: h.estadoAnterior ?? null,
        estado_nuevo: h.estadoNuevo ?? null,
        observacion: h.motivo ?? null,
      })),
      campos_no_registrados: camposNoRegistrados,
    };
  }

  // Apoyo de CU-73
  private formatearFechaDDMMYYYY(
    fecha: Date | string | null | undefined,
  ): string | null {
    if (!fecha) return null;
    const iso =
      typeof fecha === 'string'
        ? fecha.slice(0, 10)
        : fecha.toISOString().slice(0, 10);
    const [anio, mes, dia] = iso.split('-');
    return anio && mes && dia ? `${dia}/${mes}/${anio}` : null;
  }

  // CU-71 · Registrando devolución de equipo desde cliente
  async registrarDevolucion(
    idUnidad: number,
    dto: {
      fecha_devolucion?: string;
      estado_visual?: string;
      nombre_tecnico_retiro?: string;
      id_bodega_destino?: number;
      forzar_aviso_garantia?: boolean;
    },
    actor: any,
  ) {
    if (!idUnidad || isNaN(idUnidad)) {
      throw new BadRequestException('El ID de la unidad es inválido.');
    }

    const unidad = await this.unitRepository.findOne({
      where: { id_unidad: idUnidad, id_empresa: actor.id_empresa },
    });
    if (!unidad) throw new NotFoundException('El equipo solicitado no existe.');

    // CU-71 E1
    if (unidad.estado !== 'Instalado en cliente') {
      throw new BadRequestException(
        `Transición de estado no permitida para este equipo. Estado actual: ${unidad.estado}.`,
      );
    }

    // Fecha de devolución (YYYY-MM-DD desde el input; se muestra DD/MM/YYYY): no futura
    const fechaDevolucion = dto.fecha_devolucion?.trim() ?? '';
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(fechaDevolucion) ||
      isNaN(new Date(fechaDevolucion).getTime())
    ) {
      throw new BadRequestException('La fecha de devolución es obligatoria.');
    }
    const hoyChile = new Date().toLocaleDateString('en-CA', {
      timeZone: 'America/Santiago',
    });
    if (fechaDevolucion > hoyChile) {
      throw new BadRequestException(
        'La fecha de devolución no puede ser una fecha futura.',
      );
    }

    const estadoVisual = dto.estado_visual?.trim() ?? '';
    if (!ESTADOS_VISUALES_DEVOLUCION.includes(estadoVisual)) {
      throw new BadRequestException(
        'Debe seleccionar el estado visual del equipo al momento de la devolución.',
      );
    }

    const nombreTecnico = dto.nombre_tecnico_retiro?.trim() ?? '';
    if (nombreTecnico === '') {
      throw new BadRequestException(
        'Debe ingresar el nombre del técnico que realiza el retiro.',
      );
    }

    // Bodega de destino activa y de la empresa (misma validación que CU-72/CU-74)
    const { bodega } = await this.validarDestinoOperativo(
      dto.id_bodega_destino,
      undefined,
      actor.id_empresa,
    );

    // CU-95: aviso de garantía vigente antes de pasar a 'En revisión'
    const vigentes = exigirConfirmacionGarantia(
      [unidad],
      dto.forzar_aviso_garantia,
    );
    await auditarAvisoGarantiaIgnorado(
      this.auditoriaService,
      vigentes,
      'En revisión',
      actor.id_usuario,
    );

    const cliente = await this.buscarClienteInstalacion(
      unidad.serialNumber,
      actor.id_empresa,
    );

    const estadoOrigen = unidad.estado;
    const bodegaOrigen = unidad.id_bodega_actual ?? null;
    const [anio, mes, dia] = fechaDevolucion.split('-');
    const motivoHistorial =
      `Devolución desde cliente: ${cliente.nombre ?? 'no registrado'}. ` +
      `Dirección de instalación: ${cliente.direccion ?? 'no registrada'}. ` +
      `Fecha de devolución: ${dia}/${mes}/${anio}. ` +
      `Estado visual: ${estadoVisual}. ` +
      `Técnico que realiza el retiro: ${nombreTecnico}. ` +
      `Bodega de destino: ${bodega.nombre}.`;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      unidad.estado = 'En revisión';
      unidad.id_bodega_actual = bodega.id_bodega;
      await queryRunner.manager.save(unidad);

      const fechaChile = new Date();
      const nuevoHistorial = this.historyRepository.create({
        id_unidad: unidad.id_unidad,
        id_usuario: actor.id_usuario,
        estadoAnterior: estadoOrigen,
        estadoNuevo: 'En revisión',
        motivo: motivoHistorial,
        fechaHora: fechaChile,
      });
      await queryRunner.manager.save(nuevoHistorial);

      await queryRunner.commitTransaction();
    } catch {
      await queryRunner.rollbackTransaction();
      throw new BadRequestException(
        'Error al registrar la devolución del equipo. Intente nuevamente.',
      );
    } finally {
      await queryRunner.release();
    }

    await this.auditoriaService.create({
      id_usuario: actor.id_usuario,
      accion: 'DEVOLUCION_CLIENTE',
      entidad_afectada: 'unidad_equipo',
      id_entidad_afectada: unidad.id_unidad,
      valor_anterior: {
        estado: estadoOrigen,
        id_bodega_actual: bodegaOrigen,
      },
      valor_nuevo: {
        estado: 'En revisión',
        id_bodega_actual: unidad.id_bodega_actual,
        fecha_devolucion: fechaDevolucion,
        estado_visual: estadoVisual,
        nombre_tecnico_retiro: nombreTecnico,
        nombre_cliente: cliente.nombre,
        direccion_instalacion: cliente.direccion,
      },
    });

    return {
      success: true,
      estadoActual: unidad.estado,
      id_bodega_actual: unidad.id_bodega_actual,
      message: 'La devolución del equipo fue registrada correctamente.',
    };
  }

  // CU-33 · Consultando ficha de detalle de unidad de equipo
  async verFichaDetalle(idUnidad: number, idEmpresaContexto: number) {
    if (!idUnidad || isNaN(idUnidad)) {
      throw new BadRequestException(
        'El identificador de la unidad proporcionado es inválido.',
      );
    }

    const unidad = await this.unitRepository.findOne({
      where: { id_unidad: idUnidad, id_empresa: idEmpresaContexto },
      relations: { tipoEquipo: true },
    });

    if (!unidad) {
      throw new NotFoundException(
        `No se encontró ninguna unidad con el ID [${idUnidad}].`,
      );
    }

    // CU-48: ubicación externa resuelta según el estado (técnico/cliente/préstamo)
    const ubicacionExterna = await this.resolverUbicacionExterna(unidad);
    let alertaGarantia = {
      posee_garantia: false,
      garantia_vigente: false,
      no_calculable: false,
      dias_restantes: 0,
      mensaje_alerta:
        'Este dispositivo fue registrado sin un contrato de garantía comercial asociado.',
    };

    // CU-38 E1: sin fecha de adquisición o sin duración de garantía configurada en el tipo
    const garantiaDiasTipo = unidad.tipoEquipo?.garantiaDias;
    if (
      !unidad.fechaAdquisicion ||
      garantiaDiasTipo === null ||
      garantiaDiasTipo === undefined
    ) {
      alertaGarantia = {
        posee_garantia: false,
        garantia_vigente: false,
        no_calculable: true,
        dias_restantes: 0,
        mensaje_alerta: 'Garantía no calculable',
      };
    } else if (unidad.fechaVencGarantia) {
      const hoy = new Date();
      hoy.setHours(0, 0, 0, 0);

      const fechaVencimiento = new Date(unidad.fechaVencGarantia);
      fechaVencimiento.setHours(0, 0, 0, 0);

      const diferenciaMilisegundos = fechaVencimiento.getTime() - hoy.getTime();
      const diasCalculados = Math.ceil(
        diferenciaMilisegundos / (1000 * 60 * 60 * 24),
      );

      if (diasCalculados >= 0) {
        alertaGarantia = {
          posee_garantia: true,
          garantia_vigente: true,
          no_calculable: false,
          dias_restantes: diasCalculados,
          mensaje_alerta: `¡ALERTA VIGENTE! El dispositivo cuenta con cobertura de soporte técnico de fábrica por ${diasCalculados} días más.`,
        };
      } else {
        alertaGarantia = {
          posee_garantia: true,
          garantia_vigente: false,
          no_calculable: false,
          dias_restantes: 0, // Ya expiró, el contador de días hábiles restantes cae a cero
          mensaje_alerta: `COBERTURA EXPIRADA. La garantía comercial de este hardware venció hace ${Math.abs(diasCalculados)} días.`,
        };
      }
    }

    // CU-33: bodega actual (nombre) y empresa propietaria
    const bodega = unidad.id_bodega_actual
      ? await this.dataSource
          .getRepository(Bodega)
          .findOne({ where: { id_bodega: unidad.id_bodega_actual } })
      : null;
    const empresa = EMPRESAS.find((e) => e.id === unidad.id_empresa) ?? null;

    // CU-33: ficha plana con todos los campos del caso de uso
    return {
      id_unidad: unidad.id_unidad,
      numero_serie: unidad.serialNumber,
      mac_address: unidad.macAddress ?? null,
      tipo_equipo: {
        nombre: unidad.tipoEquipo?.nombre ?? null,
        categoria: unidad.tipoEquipo?.categoria ?? null,
        marca: unidad.tipoEquipo?.marca ?? null,
        modelo: unidad.tipoEquipo?.modelo ?? null,
        ficha_tecnica_pdf_url: unidad.tipoEquipo?.fichaTecnicaPdfUrl ?? null,
      },
      marca: unidad.tipoEquipo?.marca ?? null,
      modelo: unidad.modelo ?? unidad.tipoEquipo?.modelo ?? null,
      empresa: empresa?.nombre ?? null,
      id_empresa: unidad.id_empresa,
      bodega: bodega?.nombre ?? null,
      id_bodega_actual: unidad.id_bodega_actual ?? null,
      estado: unidad.estado,
      // QA 2026-12: la ficha lo usa para ofrecer "Cambiar estado" solo al técnico asignado
      id_tecnico_asignado: unidad.idTecnicoAsignado ?? null,
      proveedor: unidad.proveedor ?? null,
      fecha_adquisicion: unidad.fechaAdquisicion ?? null,
      fecha_venc_garantia: unidad.fechaVencGarantia ?? null,
      garantia: alertaGarantia,
      ubicacion_fisica: unidad.ubicacionFisica ?? null,
      // CU-78: motivo con el que se registró la baja definitiva (si aplica)
      motivo_baja: unidad.motivoBaja ?? null,
      motivo_baja_detalle: unidad.motivoBajaDetalle ?? null,
      observaciones: unidad.observaciones ?? null,
      numero_poste: unidad.numeroPoste ?? null,
      id_cliente_instalado: unidad.id_cliente_instalado ?? null,
      id_caja_nap: unidad.id_caja_nap ?? null,
      // CU-64: cliente/dirección persistidos del cierre de instalación y SRV vigente
      cliente_rut: unidad.clienteRut ?? null,
      cliente_nombre: unidad.clienteNombre ?? null,
      direccion_instalacion: unidad.direccionInstalacion ?? null,
      comuna_instalacion: unidad.comunaInstalacion ?? null,
      srv: unidad.srv ?? null,
      // CU-48: ubicación externa (null en bodega o dado de baja)
      ubicacion_externa: ubicacionExterna,
    };
  }

  // Apoyo de CU-48
  async buscarClienteGlobal(
    unidad: UnidadEquipo,
    rutConocido: string | null,
  ): Promise<{ rut: string | null; nombre: string | null } | null> {
    try {
      const asignacion = await this.dataSource
        .getRepository(AsignacionEquipoServicio)
        .findOne({
          where: { id_unidad: unidad.id_unidad, activa: true },
          order: { fechaInstalacion: 'DESC', id_asignacion: 'DESC' },
        })
        .catch(() => null);

      const idCliente =
        unidad.id_cliente_instalado ?? asignacion?.idClienteExterno ?? null;
      const rut = rutConocido ?? asignacion?.rutCliente ?? null;
      const idOt = asignacion?.id_ot ?? null;
      if (!idCliente && !rut && !idOt) return null;

      const filas: { c: Record<string, any> }[] = await this.dataSource.query(
        `SELECT to_jsonb(c) AS c FROM cliente c
          WHERE ($1::int IS NOT NULL AND c.id_cliente = $1::int)
             OR ($2::text IS NOT NULL
                 AND upper(regexp_replace(to_jsonb(c)->>'rut', '[^0-9kK]', '', 'g'))
                   = upper(regexp_replace($2::text, '[^0-9kK]', '', 'g')))
             OR ($3::int IS NOT NULL AND c.id_cliente = (
                   SELECT (to_jsonb(o)->>'id_cliente')::int FROM orden_trabajo o
                    WHERE o.id_ot = $3::int LIMIT 1))
          ORDER BY (c.id_cliente = $1::int) DESC NULLS LAST
          LIMIT 1`,
        [idCliente, rut, idOt],
      );
      const c = filas[0]?.c;
      if (!c) return rut ? { rut, nombre: null } : null;

      const texto = (v: any): string | null =>
        typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
      const compuesto = [c.nombres ?? c.nombre, c.apellidos ?? c.apellido]
        .map(texto)
        .filter(Boolean)
        .join(' ');
      return {
        rut: texto(c.rut) ?? rut,
        nombre:
          texto(c.nombre_completo) ??
          texto(c.razon_social) ??
          (compuesto !== '' ? compuesto : null),
      };
    } catch (error) {
      this.logger.warn(
        `No se pudo leer el cliente global de la unidad ${unidad.id_unidad}: ${(error as Error).message}`,
      );
      return null;
    }
  }

  // CU-48 · Consultando ubicación externa de equipo fuera de bodega
  async resolverUbicacionExterna(unidad: UnidadEquipo): Promise<{
    tipo: 'TECNICO' | 'CLIENTE' | 'PRESTAMO_EXTERNO' | 'TRABAJADOR';
    datos: Record<string, any>;
    campos_faltantes: string[];
  } | null> {
    if (unidad.estado === 'Asignado a técnico') {
      const tecnico = unidad.idTecnicoAsignado
        ? await this.dataSource
            .getRepository(Usuario)
            .findOne({ where: { id_usuario: unidad.idTecnicoAsignado } })
        : null;

      const datos = {
        id_usuario: tecnico?.id_usuario ?? unidad.idTecnicoAsignado ?? null,
        nombre_completo: tecnico?.nombre_completo ?? null,
        rut: formatearRut(tecnico?.rut),
      };
      return {
        tipo: 'TECNICO',
        datos,
        campos_faltantes: [
          ...(datos.nombre_completo ? [] : ['nombre_completo']),
          ...(datos.rut ? [] : ['rut']),
        ],
      };
    }

    // sc-119: equipo en poder de un trabajador de la empresa
    if (unidad.estado === ESTADO_ASIGNADO_TRABAJADOR) {
      const trabajador = unidad.idTrabajadorAsignado
        ? await this.dataSource.getRepository(TrabajadorEmpresa).findOne({
            where: { id_trabajador: unidad.idTrabajadorAsignado },
          })
        : null;
      const datos = {
        id_trabajador:
          trabajador?.id_trabajador ?? unidad.idTrabajadorAsignado ?? null,
        nombre_completo: trabajador?.nombreCompleto ?? null,
        rut: trabajador?.rut ?? null,
        telefono: trabajador?.telefono ?? null,
        email: trabajador?.email ?? null,
        direccion: trabajador?.direccion ?? null,
        comuna: trabajador?.comuna ?? null,
        tipo: trabajador?.tipo ?? null,
      };
      return {
        tipo: 'TRABAJADOR',
        datos,
        campos_faltantes: [
          ...(datos.nombre_completo ? [] : ['nombre_completo']),
          ...(datos.rut ? [] : ['rut']),
        ],
      };
    }

    if (unidad.estado === 'Instalado en cliente') {
      const datos: {
        rut: string | null;
        nombre: string | null;
        direccion: string | null;
        comuna: string | null;
      } = {
        rut: unidad.clienteRut ?? null,
        nombre: unidad.clienteNombre ?? null,
        direccion: unidad.direccionInstalacion ?? null,
        comuna: unidad.comunaInstalacion ?? null,
      };

      // Si el cierre no trajo nombre/RUT, se buscan en la tabla cliente de la BDD global (G8)
      if (!datos.nombre || !datos.rut) {
        const clienteGlobal = await this.buscarClienteGlobal(unidad, datos.rut);
        if (clienteGlobal) {
          datos.nombre = datos.nombre ?? clienteGlobal.nombre;
          datos.rut = datos.rut ?? clienteGlobal.rut;
        }
      }

      // Enriquecimiento opcional con G3 (GET /clientes/rut/{rut}, X-API-KEY)
      if (datos.rut) {
        const clienteG3 = await this.g3Client.consultarClientePorRut(
          datos.rut,
          unidad.id_empresa,
        );
        if (clienteG3) {
          datos.nombre = datos.nombre ?? clienteG3.nombre_completo ?? null;
          datos.rut = clienteG3.rut ?? datos.rut;
          const direccionG3 = Array.isArray(clienteG3.direcciones)
            ? clienteG3.direcciones[0]
            : null;
          if (!datos.direccion && direccionG3) {
            datos.direccion = direccionG3.direccion ?? null;
            datos.comuna = datos.comuna ?? direccionG3.comuna ?? null;
          }
        }
      }

      return {
        tipo: 'CLIENTE',
        datos,
        campos_faltantes: [
          ...(datos.nombre ? [] : ['nombre']),
          ...(datos.rut ? [] : ['rut']),
          ...(datos.direccion ? [] : ['direccion']),
        ],
      };
    }

    if (unidad.estado === 'En préstamo externo') {
      const prestamo = await this.dataSource
        .getRepository(PrestamoExterno)
        .findOne({
          where: { id_unidad: unidad.id_unidad, estado: 'ACTIVO' },
          order: { id_prestamo: 'DESC' },
        });

      const datos = {
        nombre_receptor: prestamo?.nombreReceptor ?? null,
        rut_receptor: prestamo?.rutReceptor ?? null,
        numero_prestamo: prestamo?.correlativo ?? null,
        motivo: prestamo?.detalle ?? null,
      };
      return {
        tipo: 'PRESTAMO_EXTERNO',
        datos,
        campos_faltantes: [
          ...(datos.nombre_receptor ? [] : ['nombre_receptor']),
          ...(datos.numero_prestamo ? [] : ['numero_prestamo']),
          ...(datos.motivo ? [] : ['motivo']),
        ],
      };
    }

    // 'En bodega' y 'Dado de baja' no tienen ubicación externa
    return null;
  }

  // CU-34 · Editando datos de unidad de equipo
  async editarDatos(idUnidad: number, dto: EditarDatosUnidadDto, actor: any) {
    if (!idUnidad || isNaN(idUnidad)) {
      throw new BadRequestException('El ID de la unidad es inválido.');
    }

    const unidad = await this.unitRepository.findOne({
      where: { id_unidad: idUnidad, id_empresa: actor.id_empresa },
    });

    if (!unidad) {
      throw new NotFoundException(
        `No se encontró la unidad con ID [${idUnidad}] en su empresa.`,
      );
    }

    // CU-34: las observaciones van a su propio campo (no al diagnóstico técnico)
    if (dto.observaciones !== undefined)
      unidad.observaciones = dto.observaciones;
    // CU-34: la ubicación física solo aplica con la unidad en bodega
    if (dto.ubicacion_fisica !== undefined) {
      if (unidad.estado !== 'En bodega') {
        throw new BadRequestException(
          'La ubicación física en bodega solo puede editarse cuando la unidad está en estado [En bodega].',
        );
      }
      unidad.ubicacionFisica = dto.ubicacion_fisica;
    }
    if (dto.id_bodega_actual !== undefined)
      unidad.id_bodega_actual = dto.id_bodega_actual;
    if (dto.numero_poste !== undefined) unidad.numeroPoste = dto.numero_poste;
    if (dto.modelo !== undefined) unidad.modelo = dto.modelo;

    await this.unitRepository.save(unidad);

    return {
      success: true,
      id_unidad: unidad.id_unidad,
      message: 'Los datos de la unidad fueron actualizados correctamente.',
    };
  }

  // CU-37 · Consultando historial completo de estados de equipo
  async verHistorialEstados(serialNumber: string, idEmpresaContexto: number) {
    if (!serialNumber || serialNumber.trim() === '') {
      throw new BadRequestException(
        'El número de serie es un parámetro obligatorio para realizar el rastreo.',
      );
    }

    const serialNormalizado = serialNumber.trim();

    const historial = await this.historyRepository
      .createQueryBuilder('historial')
      .innerJoin(
        UnidadEquipo,
        'unidad',
        'unidad.id_unidad = historial.id_unidad',
      )
      .where('unidad.numero_serie = :serial', { serial: serialNormalizado })
      .andWhere('unidad.id_empresa = :idEmpresa', {
        idEmpresa: idEmpresaContexto,
      })
      .orderBy('historial.fecha_hora', 'DESC')
      .getMany();

    // CU-36/CU-37: el historial incluye el nombre del usuario y la empresa
    const idsUsuarios = [
      ...new Set(historial.map((h) => h.id_usuario).filter(Boolean)),
    ];
    const usuarios = idsUsuarios.length
      ? await this.dataSource
          .getRepository(Usuario)
          .findBy({ id_usuario: In(idsUsuarios) as any })
      : [];
    const mapaUsuarios = new Map(
      usuarios.map((u) => [u.id_usuario, u.nombre_completo]),
    );
    const nombreEmpresa =
      EMPRESAS.find((e) => e.id === idEmpresaContexto)?.nombre ?? null;

    if (!historial || historial.length === 0) {
      const existeEquipo = await this.unitRepository.findOne({
        where: {
          serialNumber: serialNormalizado,
          id_empresa: idEmpresaContexto,
        },
      });

      if (!existeEquipo) {
        // CU-33/CU-37 E1
        throw new NotFoundException('Número de serie no encontrado.');
      }

      return {
        success: true,
        numero_serie: serialNormalizado,
        total_movimientos: 0,
        historial_transiciones: [],
        message:
          'El dispositivo se encuentra en su estado inicial de fábrica de manera íntegra. No registra movimientos históricos aún.',
      };
    }

    return {
      success: true,
      numero_serie: serialNormalizado,
      total_movimientos: historial.length,
      historial_transiciones: historial.map((item) => ({
        id_historial: item.id_historial,
        estado_anterior: item.estadoAnterior,
        estado_nuevo: item.estadoNuevo,
        fecha_movimiento: item.fechaHora,
        observacion_motivo: item.motivo,
        // CU-36/CU-37: usuario responsable y empresa del movimiento
        usuario: mapaUsuarios.get(item.id_usuario) ?? null,
        empresa: nombreEmpresa,
      })),
    };
  }
}
