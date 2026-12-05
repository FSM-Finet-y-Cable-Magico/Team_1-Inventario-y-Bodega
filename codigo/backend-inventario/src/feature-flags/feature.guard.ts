import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  FEATURE_KEY,
  FeatureName,
  NOMBRE_FEATURE,
} from './feature-flags.config';
import {
  ActorFeatureFlags,
  FeatureFlagsService,
} from './feature-flags.service';

// sc-118 · Feature flags por empresa · FeatureGuard
// Rechaza con 403 (codigo MODULO_DESACTIVADO) los endpoints marcados con
// @Feature('<flag>') cuando el flag está apagado para la empresa del usuario.
// Va después de AuthGuard('jwt') (necesita request.user).
@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly featureFlags: FeatureFlagsService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const flag = this.reflector.getAllAndOverride<FeatureName | undefined>(
      FEATURE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!flag) return true;

    const request = context
      .switchToHttp()
      .getRequest<{ user?: ActorFeatureFlags }>();
    if (this.featureFlags.estaActivo(flag, request.user)) return true;

    throw new ForbiddenException({
      success: false,
      codigo: 'MODULO_DESACTIVADO',
      feature: flag,
      message: `El módulo "${NOMBRE_FEATURE[flag]}" no está disponible para su empresa.`,
    });
  }
}
