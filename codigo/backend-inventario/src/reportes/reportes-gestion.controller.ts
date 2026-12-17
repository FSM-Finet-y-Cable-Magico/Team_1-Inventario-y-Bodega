import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import * as express from 'express';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { EMPRESAS } from '../companies/companies.service';
import { ExcelExportService } from './excel-export.service';
import { construirPdfReporte, ColumnaPdf } from './pdf-reporte';
import type { ActorGestion, FiltrosGestion } from './reportes-gestion.service';
import { ReportesGestionService } from './reportes-gestion.service';

type Definicion = {
  titulo: string;
  columnas: (ColumnaPdf & { ancho?: number })[];
};

// Columnas de exportación de cada reporte de gestión (Excel y PDF)
const DEFINICIONES: Record<string, Definicion> = {
  compras: {
    titulo: 'Compras y gasto',
    columnas: [
      { titulo: 'Fecha', campo: 'fecha' },
      { titulo: 'Orden', campo: 'orden' },
      { titulo: 'N° factura', campo: 'factura' },
      { titulo: 'Proveedor', campo: 'proveedor', peso: 2 },
      { titulo: 'Tipo', campo: 'tipo', peso: 2 },
      { titulo: 'Cantidad', campo: 'cantidad' },
      {
        titulo: 'Valor unitario (CLP neto)',
        campo: 'costo_unitario',
        peso: 1.4,
      },
      { titulo: 'Total (CLP neto)', campo: 'total', peso: 1.4 },
    ],
  },
  terreno: {
    titulo: 'Enviado a terreno vs instalado',
    columnas: [
      { titulo: 'Técnico', campo: 'tecnico', peso: 2 },
      { titulo: 'Tipo', campo: 'tipo', peso: 2 },
      { titulo: 'Categoría', campo: 'categoria' },
      { titulo: 'Enviado', campo: 'enviado' },
      { titulo: 'Instalado / usado', campo: 'usado', peso: 1.3 },
      { titulo: 'Devuelto', campo: 'devuelto' },
      { titulo: 'En poder del técnico', campo: 'en_poder', peso: 1.4 },
      { titulo: 'Dado de baja', campo: 'bajas' },
      { titulo: '% uso', campo: 'porcentaje_uso' },
    ],
  },
  bajas: {
    titulo: 'Bajas valorizadas',
    columnas: [
      { titulo: 'Fecha', campo: 'fecha' },
      { titulo: 'N° serie', campo: 'numero_serie', peso: 1.5 },
      { titulo: 'Tipo', campo: 'tipo', peso: 2 },
      { titulo: 'Motivo', campo: 'motivo', peso: 1.5 },
      { titulo: 'Detalle', campo: 'detalle', peso: 2 },
      { titulo: 'Valor de compra (CLP neto)', campo: 'valor', peso: 1.4 },
    ],
  },
  'consumo-valorizado': {
    titulo: 'Consumo valorizado',
    columnas: [
      { titulo: 'Tipo', campo: 'tipo', peso: 2 },
      { titulo: 'Técnico', campo: 'tecnico', peso: 2 },
      { titulo: 'Cantidad usada', campo: 'cantidad' },
      { titulo: 'Unidad', campo: 'unidad_medida' },
      {
        titulo: 'Costo promedio (CLP neto)',
        campo: 'costo_promedio',
        peso: 1.4,
      },
      { titulo: 'Total (CLP neto)', campo: 'total', peso: 1.4 },
    ],
  },
};

// Producción 2026-12 · reportes de gestión (compras, terreno, bajas, consumo valorizado)
@Controller('reportes/gestion')
@UseGuards(AuthGuard('jwt'), RolesGuard)
export class ReportesGestionController {
  constructor(
    private readonly servicio: ReportesGestionService,
    private readonly excel: ExcelExportService,
  ) {}

  private filtros(q: Record<string, string>): FiltrosGestion {
    const entero = (v?: string) => (v ? Number(v) : undefined);
    return {
      anio: entero(q.anio),
      fecha_desde: q.fecha_desde || undefined,
      fecha_hasta: q.fecha_hasta || undefined,
      id_tipo_equipo: entero(q.id_tipo_equipo),
      id_proveedor: entero(q.id_proveedor),
      id_tecnico: entero(q.id_tecnico),
      motivo: q.motivo || undefined,
    };
  }

  private obtener(tipo: string, f: FiltrosGestion, actor: ActorGestion) {
    switch (tipo) {
      case 'compras':
        return this.servicio.compras(f, actor);
      case 'terreno':
        return this.servicio.terreno(f, actor);
      case 'bajas':
        return this.servicio.bajas(f, actor);
      case 'consumo-valorizado':
        return this.servicio.consumoValorizado(f, actor);
      default:
        throw new BadRequestException(
          `Tipo de reporte no válido. Use uno de: ${Object.keys(DEFINICIONES).join(', ')}.`,
        );
    }
  }

  @Get(':tipo/excel')
  @Roles('ADMIN', 'ADMIN_BODEGA')
  async excelReporte(
    @Param('tipo') tipo: string,
    @Query() q: Record<string, string>,
    @CurrentUser() actor: ActorGestion,
    @Res() res: express.Response,
  ) {
    const datos = await this.obtener(tipo, this.filtros(q), actor);
    const def = DEFINICIONES[tipo];
    const archivo = this.excel.generateXlsx({
      sheetName: def.titulo,
      columns: def.columnas.map((c) => ({
        header: c.titulo,
        key: c.campo,
        width: Math.round(14 * (c.peso ?? 1)),
      })),
      rows: datos.filas,
    });
    res.set({
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="reporte-${tipo}-${this.marca()}.xlsx"`,
    });
    res.send(archivo);
  }

  @Get(':tipo/pdf')
  @Roles('ADMIN', 'ADMIN_BODEGA')
  async pdfReporte(
    @Param('tipo') tipo: string,
    @Query() q: Record<string, string>,
    @CurrentUser()
    actor: ActorGestion & { nombre_completo?: string; nombre_usuario?: string },
    @Res() res: express.Response,
  ) {
    const f = this.filtros(q);
    const datos = await this.obtener(tipo, f, actor);
    const def = DEFINICIONES[tipo];
    const filtrosTexto = Object.entries(f)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => ({ etiqueta: k.replace(/_/g, ' '), valor: String(v) }));
    const archivo = construirPdfReporte({
      empresa:
        EMPRESAS.find((e) => e.id === actor.id_empresa)?.nombre ?? 'Empresa',
      titulo: def.titulo,
      filtros: filtrosTexto,
      generadoPor:
        actor.nombre_completo ??
        actor.nombre_usuario ??
        `Usuario ${actor.id_usuario}`,
      fecha: new Date(),
      columnas: def.columnas,
      filas: datos.filas.map((fila: Record<string, unknown>) =>
        Object.fromEntries(
          Object.entries(fila).map(([k, v]) => [k, v === null ? '-' : v]),
        ),
      ),
    });
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="reporte-${tipo}-${this.marca()}.pdf"`,
    });
    res.send(archivo);
  }

  @Get(':tipo')
  @Roles('ADMIN', 'ADMIN_BODEGA')
  consultar(
    @Param('tipo') tipo: string,
    @Query() q: Record<string, string>,
    @CurrentUser() actor: ActorGestion,
  ) {
    return this.obtener(tipo, this.filtros(q), actor);
  }

  private marca(): string {
    return new Date()
      .toLocaleDateString('en-CA', { timeZone: 'America/Santiago' })
      .replace(/-/g, '');
  }
}
