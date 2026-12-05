import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ActorFeatureFlags,
  FeatureFlagsService,
} from './feature-flags.service';

// sc-118 · Feature flags por empresa · FeatureFlagsController (controlador)
// El frontend lee aquí qué módulos tiene activos la empresa del usuario logueado.
@Controller('feature-flags')
@UseGuards(AuthGuard('jwt'))
export class FeatureFlagsController {
  constructor(private readonly featureFlags: FeatureFlagsService) {}

  @Get()
  obtener(@Req() req: { user?: ActorFeatureFlags }) {
    return {
      success: true,
      data: {
        id_empresa: req.user?.id_empresa ?? null,
        flags: this.featureFlags.flagsParaActor(req.user),
      },
      message: 'Feature flags de la empresa del usuario',
    };
  }
}
