import { Test, TestingModule } from '@nestjs/testing';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';
import { UsuariosController } from './usuarios.controller';
import { UsuariosService } from './usuarios.service';

describe('UsuariosController', () => {
  let controller: UsuariosController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsuariosController],
      providers: [
        { provide: UsuariosService, useValue: {} },
        { provide: AuditoriaService, useValue: { create: jest.fn() } },
        // sc-118: FeatureGuard (@Feature) depende de FeatureFlagsService
        { provide: FeatureFlagsService, useValue: new FeatureFlagsService({}) },
      ],
    }).compile();

    controller = module.get<UsuariosController>(UsuariosController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
