import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { CompanyIsolationGuard } from '../auth/guards/company-isolation.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ImportacionInventarioService } from './importacion-inventario.service';
import type {
  ActorImportacion,
  ArchivoSubido,
} from './importacion-inventario.service';
import { MAX_BYTES_IMPORTACION } from './parser';

// Sin storage: Nest/multer deja el archivo en memoria (file.buffer); no se escribe a disco
const subida = FileInterceptor('archivo', {
  limits: { fileSize: MAX_BYTES_IMPORTACION },
});

interface CuerpoImportacion {
  mapeo?: string;
  opciones?: string;
  // sc-158: cómo resolver tipos/bodegas que no calzan exacto
  resoluciones?: string;
}

// sc-120 · Importación masiva de inventario · ImportacionInventarioController
// Mismos roles que el registro manual de unidades/consumibles (CU-31/CU-32).
@Controller('inventario/importacion')
@UseGuards(AuthGuard('jwt'), CompanyIsolationGuard, RolesGuard)
export class ImportacionInventarioController {
  constructor(private readonly servicio: ImportacionInventarioService) {}

  @Get('plantilla')
  @Roles('ADMIN', 'ADMIN_BODEGA')
  plantilla(@Query('formato') formato: string, @Res() res: Response) {
    const { contenido, nombre, tipo } = this.servicio.plantilla(formato);
    res.setHeader('Content-Type', tipo);
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(contenido);
  }

  @Post('analizar')
  @Roles('ADMIN', 'ADMIN_BODEGA')
  @UseInterceptors(subida)
  analizar(@UploadedFile() archivo: ArchivoSubido) {
    return this.servicio.analizar(archivo);
  }

  @Post('validar')
  @Roles('ADMIN', 'ADMIN_BODEGA')
  @UseInterceptors(subida)
  validar(
    @UploadedFile() archivo: ArchivoSubido,
    @Body() cuerpo: CuerpoImportacion,
    @CurrentUser() actor: ActorImportacion,
  ) {
    return this.servicio.validar(
      archivo,
      cuerpo.mapeo,
      cuerpo.opciones,
      actor,
      cuerpo.resoluciones,
    );
  }

  @Post('confirmar')
  @Roles('ADMIN', 'ADMIN_BODEGA')
  @UseInterceptors(subida)
  confirmar(
    @UploadedFile() archivo: ArchivoSubido,
    @Body() cuerpo: CuerpoImportacion,
    @CurrentUser() actor: ActorImportacion,
  ) {
    return this.servicio.confirmar(
      archivo,
      cuerpo.mapeo,
      cuerpo.opciones,
      actor,
      cuerpo.resoluciones,
    );
  }
}
