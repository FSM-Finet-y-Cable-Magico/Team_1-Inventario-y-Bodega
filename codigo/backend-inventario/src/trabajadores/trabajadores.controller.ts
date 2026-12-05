import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CompanyIsolationGuard } from '../auth/guards/company-isolation.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Feature } from '../feature-flags/feature.decorator';
import { TrabajadoresService } from './trabajadores.service';
import type { ActorTrabajadores } from './trabajadores.service';

// sc-119 · Trabajadores de la empresa · TrabajadoresController (controlador)
// Todo el módulo queda detrás del flag 'trabajadores' (sc-118).
// RolesGuard solo lee @Roles del método, por eso va en cada endpoint.
// @Feature va ARRIBA de @UseGuards para que el FeatureGuard corra después del JWT.
const ROLES = ['ADMIN', 'SUPERUSUARIO', 'ADMIN_BODEGA'];

@Feature('trabajadores')
@Controller('trabajadores')
@UseGuards(AuthGuard('jwt'), CompanyIsolationGuard, RolesGuard)
export class TrabajadoresController {
  constructor(private readonly service: TrabajadoresService) {}

  @Get()
  @Roles(...ROLES)
  listar(
    @CurrentUser() actor: ActorTrabajadores,
    @Query('buscar') buscar?: string,
    @Query('incluir_inactivos') incluirInactivos?: string,
  ) {
    return this.service.listar(actor, {
      buscar,
      incluir_inactivos: incluirInactivos === 'true',
    });
  }

  @Get(':id')
  @Roles(...ROLES)
  detalle(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() actor: ActorTrabajadores,
  ) {
    return this.service.detalle(id, actor);
  }

  @Post()
  @Roles(...ROLES)
  crear(
    @Body() body: Record<string, unknown>,
    @CurrentUser() actor: ActorTrabajadores,
  ) {
    return this.service.crear(body ?? {}, actor);
  }

  @Patch(':id')
  @Roles(...ROLES)
  editar(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown>,
    @CurrentUser() actor: ActorTrabajadores,
  ) {
    return this.service.editar(id, body ?? {}, actor);
  }

  // En bodega → Asignado a trabajador
  @Post(':id/equipos')
  @Roles(...ROLES)
  asignarEquipos(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown>,
    @CurrentUser() actor: ActorTrabajadores,
  ) {
    return this.service.asignarEquipos(id, body ?? {}, actor);
  }

  // Asignado a trabajador → En bodega
  @Post('equipos/:idUnidad/devolver')
  @Roles(...ROLES)
  devolverEquipo(
    @Param('idUnidad', ParseIntPipe) idUnidad: number,
    @Body() body: Record<string, unknown>,
    @CurrentUser() actor: ActorTrabajadores,
  ) {
    return this.service.devolverEquipo(idUnidad, body ?? {}, actor);
  }

  @Post(':id/consumibles')
  @Roles(...ROLES)
  asignarConsumible(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown>,
    @CurrentUser() actor: ActorTrabajadores,
  ) {
    return this.service.asignarConsumible(id, body ?? {}, actor);
  }

  @Post(':id/consumibles/devolver')
  @Roles(...ROLES)
  devolverConsumible(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Record<string, unknown>,
    @CurrentUser() actor: ActorTrabajadores,
  ) {
    return this.service.devolverConsumible(id, body ?? {}, actor);
  }
}
