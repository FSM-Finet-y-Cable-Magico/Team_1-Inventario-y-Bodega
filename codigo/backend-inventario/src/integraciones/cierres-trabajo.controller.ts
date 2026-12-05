import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { CierresTrabajoService } from './cierres-trabajo.service';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Feature } from '../feature-flags/feature.decorator';

interface Actor {
  id_usuario: number;
  id_empresa: number;
  roles?: string[];
}

// Integraciones con G3 y G8 · CierresTrabajoController (controlador)
// CU-70 · Seleccionando tipo de trabajo codificado para cierre
@Controller()
@UseGuards(AuthGuard('jwt'), RolesGuard)
export class CierresTrabajoController {
  constructor(private readonly cierresTrabajoService: CierresTrabajoService) {}

  // CU-70 · Seleccionando tipo de trabajo codificado para cierre
  @Get('tipos-trabajo')
  @Roles('TECNICO_TERRENO', 'ADMIN', 'SUPERUSUARIO', 'ADMIN_BODEGA')
  listarTiposTrabajo(@Query('tipo_ot') tipoOt: string) {
    return this.cierresTrabajoService.listarTiposTrabajo(tipoOt);
  }

  // CU-70 · Seleccionando tipo de trabajo codificado para cierre
  @Get('cierres-trabajo/borradores/:idOt')
  @Roles('TECNICO_TERRENO', 'ADMIN', 'SUPERUSUARIO', 'ADMIN_BODEGA')
  // sc-118: el borrador de cierre solo lo usa la pantalla /jornada
  @Feature('jornada')
  obtenerBorrador(@Param('idOt') idOt: string, @CurrentUser() actor: Actor) {
    return this.cierresTrabajoService.obtenerBorrador(
      parseInt(idOt, 10),
      actor,
    );
  }

  // CU-70 · Seleccionando tipo de trabajo codificado para cierre
  @Patch('cierres-trabajo/borradores/:idOt')
  @Roles('TECNICO_TERRENO', 'ADMIN', 'SUPERUSUARIO')
  // sc-118: el borrador de cierre solo lo usa la pantalla /jornada
  @Feature('jornada')
  guardarBorrador(
    @Param('idOt') idOt: string,
    @Body() datos: Record<string, unknown>,
    @CurrentUser() actor: Actor,
  ) {
    return this.cierresTrabajoService.guardarBorrador(
      parseInt(idOt, 10),
      datos,
      actor,
    );
  }
}
