import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FeatureFlagsService } from './feature-flags.service';
import { FeatureGuard } from './feature.guard';
import { FEATURE_KEY } from './feature-flags.config';

// sc-118 · Feature flags por empresa
describe('FeatureFlagsService', () => {
  it('por defecto usuarios, jornada y trabajadores están desactivados en ambas empresas', () => {
    const service = new FeatureFlagsService({});
    expect(service.flagsDeEmpresa(1)).toEqual({
      usuarios: false,
      jornada: false,
      trabajadores: false,
    });
    expect(service.flagsDeEmpresa(2)).toEqual({
      usuarios: false,
      jornada: false,
      trabajadores: false,
    });
  });

  it('la variable de entorno sobrescribe el valor de una sola empresa', () => {
    const service = new FeatureFlagsService({
      FEATURE_USUARIOS_EMPRESA_1: 'true',
    });
    expect(service.flagsDeEmpresa(1).usuarios).toBe(true);
    expect(service.flagsDeEmpresa(2).usuarios).toBe(false);
  });

  it('ignora valores de entorno vacíos o inválidos', () => {
    const service = new FeatureFlagsService({
      FEATURE_JORNADA_EMPRESA_2: '',
      FEATURE_USUARIOS_EMPRESA_2: 'quizas',
    });
    expect(service.flagsDeEmpresa(2)).toEqual({
      usuarios: false,
      jornada: false,
      trabajadores: false,
    });
  });

  it('una empresa sin configuración usa los valores por defecto', () => {
    const service = new FeatureFlagsService({});
    expect(service.flagsDeEmpresa(99)).toEqual({
      usuarios: false,
      jornada: false,
      trabajadores: false,
    });
  });

  it('el resto de los roles usa los flags de la empresa de su token', () => {
    const service = new FeatureFlagsService({
      FEATURE_JORNADA_EMPRESA_2: 'true',
    });
    expect(
      service.estaActivo('jornada', { id_empresa: 1, roles: ['ADMIN'] }),
    ).toBe(false);
    expect(
      service.estaActivo('jornada', {
        id_empresa: 2,
        roles: ['TECNICO_TERRENO'],
      }),
    ).toBe(true);
  });

  it('sc-121: cada actor ve solo los flags de su empresa', () => {
    const enCableMagico = new FeatureFlagsService({
      FEATURE_USUARIOS_EMPRESA_2: 'true',
    });
    const adminFinet = { id_empresa: 1, roles: ['ADMIN'] };
    const adminCable = { id_empresa: 2, roles: ['ADMIN'] };
    expect(enCableMagico.estaActivo('usuarios', adminFinet)).toBe(false);
    expect(enCableMagico.estaActivo('usuarios', adminCable)).toBe(true);
  });
});

describe('FeatureGuard', () => {
  function contexto(user: unknown): ExecutionContext {
    return {
      getHandler: () => () => undefined,
      getClass: () => class {},
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    } as unknown as ExecutionContext;
  }

  function guard(flag: string | undefined, env: Record<string, string>) {
    const reflector = {
      getAllAndOverride: jest.fn((key: string) =>
        key === FEATURE_KEY ? flag : undefined,
      ),
    } as unknown as Reflector;
    return new FeatureGuard(reflector, new FeatureFlagsService(env));
  }

  const admin = { id_empresa: 1, roles: ['ADMIN'] };

  it('deja pasar endpoints sin @Feature', () => {
    expect(guard(undefined, {}).canActivate(contexto(admin))).toBe(true);
  });

  it('rechaza con 403 MODULO_DESACTIVADO si el flag está apagado', () => {
    try {
      guard('usuarios', {}).canActivate(contexto(admin));
      fail('debió lanzar ForbiddenException');
    } catch (e) {
      expect(e).toBeInstanceOf(ForbiddenException);
      expect((e as ForbiddenException).getResponse()).toMatchObject({
        success: false,
        codigo: 'MODULO_DESACTIVADO',
        feature: 'usuarios',
      });
    }
  });

  it('deja pasar si el flag está activo para la empresa', () => {
    expect(
      guard('usuarios', { FEATURE_USUARIOS_EMPRESA_1: 'true' }).canActivate(
        contexto(admin),
      ),
    ).toBe(true);
  });
});
