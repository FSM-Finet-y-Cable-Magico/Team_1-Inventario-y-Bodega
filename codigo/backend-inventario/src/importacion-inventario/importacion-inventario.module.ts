import { Module } from '@nestjs/common';
import { ImportacionInventarioController } from './importacion-inventario.controller';
import { ImportacionInventarioService } from './importacion-inventario.service';
import { MapeoLlmService } from './mapeo-llm.service';
import { ExcelExportService } from '../reportes/excel-export.service';

// sc-120 · Importación masiva de inventario desde planilla (Excel/CSV)
@Module({
  controllers: [ImportacionInventarioController],
  providers: [
    ImportacionInventarioService,
    ExcelExportService,
    { provide: MapeoLlmService, useFactory: () => new MapeoLlmService() },
  ],
})
export class ImportacionInventarioModule {}
