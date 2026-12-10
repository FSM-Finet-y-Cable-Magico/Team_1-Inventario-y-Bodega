import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { FEATURE_KEY, type FeatureName } from './feature-flags.config';
import { FeatureGuard } from './feature.guard';

// sc-118 · @Feature('<flag>'): bloquea el endpoint (o el controlador completo)
// cuando el flag está desactivado para la empresa del usuario logueado.
// Necesita request.user: con AuthGuard('jwt') a nivel de clase basta; si los guards
// van en el método, poner @Feature ARRIBA de @UseGuards(AuthGuard('jwt'), ...)
// (los decoradores se aplican de abajo hacia arriba y el guard correría antes del JWT).
export const Feature = (flag: FeatureName) =>
  applyDecorators(SetMetadata(FEATURE_KEY, flag), UseGuards(FeatureGuard));
