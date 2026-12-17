import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { EscaneoService } from './escaneo.service';
import type { ActorEscaneo } from './escaneo.service';

// Escaneo móvil enlazado al formulario abierto en el escritorio (misma cuenta).
// Lo usan quienes registran unidades y reciben órdenes de ingreso.
@Controller('escaneo/sesiones')
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Roles('ADMIN', 'ADMIN_BODEGA')
export class EscaneoController {
  constructor(private readonly escaneo: EscaneoService) {}

  @Post()
  abrir(
    @Body() body: { contexto?: string; etiqueta?: string; campos?: string[] },
    @CurrentUser() actor: ActorEscaneo,
  ) {
    return this.escaneo.abrir(actor, body ?? {});
  }

  @Get('activa')
  activa(@CurrentUser() actor: ActorEscaneo) {
    return { sesion: this.escaneo.activa(actor) };
  }

  @Get(':id/lecturas')
  lecturas(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('desde') desde: string,
    @CurrentUser() actor: ActorEscaneo,
  ) {
    return this.escaneo.lecturas(id, actor, Number(desde) || 0);
  }

  @Post(':id/lecturas')
  registrar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { campo?: string; valor?: string; formato?: string },
    @CurrentUser() actor: ActorEscaneo,
  ) {
    return this.escaneo.registrarLectura(id, actor, body ?? {});
  }

  @Delete(':id')
  cerrar(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: ActorEscaneo,
  ) {
    return this.escaneo.cerrar(id, actor);
  }
}
