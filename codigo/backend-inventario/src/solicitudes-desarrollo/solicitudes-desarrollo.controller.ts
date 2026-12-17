import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { SolicitudesDesarrolloService } from './solicitudes-desarrollo.service';
import type { ActorSolicitud } from './solicitudes-desarrollo.service';
import {
  ComentarSolicitudDto,
  CrearSolicitudDto,
} from './dto/crear-solicitud.dto';
import {
  TIPOS_SOLICITUD,
  URGENCIAS,
} from './solicitudes-desarrollo.constantes';

const TODOS = ['ADMIN', 'ADMIN_BODEGA', 'TECNICO_TERRENO'];

@Controller('solicitudes-desarrollo')
export class SolicitudesDesarrolloController {
  constructor(private readonly solicitudes: SolicitudesDesarrolloService) {}

  // Webhook de Shortcut (sin JWT; se valida con SHORTCUT_WEBHOOK_TOKEN en la URL)
  @Post('webhook/shortcut')
  @HttpCode(200)
  webhook(@Query('token') token: string, @Body() cuerpo: unknown) {
    return this.solicitudes.recibirWebhook(token, cuerpo);
  }

  @Get('opciones')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(...TODOS)
  opciones() {
    return {
      tipos: Object.entries(TIPOS_SOLICITUD).map(([clave, t]) => ({
        clave,
        nombre: t.nombre,
        campos: t.campos,
      })),
      urgencias: URGENCIAS,
      // Contacto directo con el equipo de desarrollo (vacío = no se muestra)
      contacto_whatsapp:
        (process.env.SOLICITUDES_WHATSAPP ?? '').replace(/\D/g, '') || null,
    };
  }

  @Get()
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(...TODOS)
  listar(@Query('mias') mias: string, @CurrentUser() actor: ActorSolicitud) {
    return this.solicitudes.listar(actor, { mias: mias === 'true' });
  }

  @Get(':id')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(...TODOS)
  obtener(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: ActorSolicitud,
  ) {
    return this.solicitudes.obtener(id, actor);
  }

  @Post()
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(...TODOS)
  crear(@Body() dto: CrearSolicitudDto, @CurrentUser() actor: ActorSolicitud) {
    return this.solicitudes.crear(dto, actor);
  }

  @Post(':id/comentarios')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(...TODOS)
  comentar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ComentarSolicitudDto,
    @CurrentUser() actor: ActorSolicitud,
  ) {
    return this.solicitudes.comentar(id, dto, actor);
  }

  @Post(':id/reintentar')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(...TODOS)
  reintentar(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: ActorSolicitud,
  ) {
    return this.solicitudes.reintentar(id, actor);
  }
}
