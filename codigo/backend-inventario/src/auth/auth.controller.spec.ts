import { Test, TestingModule } from '@nestjs/testing';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController', () => {
  let controller: AuthController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: {} },
        { provide: AuditoriaService, useValue: { create: jest.fn() } },
        // sc-118: FeatureGuard (@Feature) depende de FeatureFlagsService
        { provide: FeatureFlagsService, useValue: new FeatureFlagsService({}) },
      ],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
