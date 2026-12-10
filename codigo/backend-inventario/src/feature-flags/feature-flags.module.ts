import { Global, Module } from '@nestjs/common';
import { FeatureFlagsController } from './feature-flags.controller';
import { FeatureFlagsService } from './feature-flags.service';
import { FeatureGuard } from './feature.guard';

// sc-118 · Global: cualquier módulo puede usar @Feature(...) sin importarlo.
@Global()
@Module({
  controllers: [FeatureFlagsController],
  providers: [
    {
      provide: FeatureFlagsService,
      useFactory: () => new FeatureFlagsService(),
    },
    FeatureGuard,
  ],
  exports: [FeatureFlagsService, FeatureGuard],
})
export class FeatureFlagsModule {}
