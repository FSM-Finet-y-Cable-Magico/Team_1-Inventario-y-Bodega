import { Injectable } from '@nestjs/common';
import { EMPRESAS } from '../companies/companies.service';
import {
  FEATURES,
  FeatureFlags,
  FeatureName,
  FLAGS_POR_DEFECTO,
  FLAGS_POR_EMPRESA,
  nombreVariableEntorno,
} from './feature-flags.config';

export interface ActorFeatureFlags {
  id_empresa?: number | null;
  roles?: string[];
}

// sc-118 · Feature flags por empresa · FeatureFlagsService (servicio)
// Resuelve el valor de cada flag: variable de entorno > feature-flags.config.ts.
@Injectable()
export class FeatureFlagsService {
  constructor(
    private readonly env: Record<string, string | undefined> = process.env,
  ) {}

  // Flags de una empresa concreta
  flagsDeEmpresa(idEmpresa: number | null | undefined): FeatureFlags {
    const base =
      (idEmpresa != null ? FLAGS_POR_EMPRESA[idEmpresa] : undefined) ??
      FLAGS_POR_DEFECTO;
    const flags = { ...FLAGS_POR_DEFECTO, ...base };
    if (idEmpresa == null) return flags;
    for (const flag of FEATURES) {
      const valor = this.leerEntorno(nombreVariableEntorno(flag, idEmpresa));
      if (valor !== undefined) flags[flag] = valor;
    }
    return flags;
  }

  // Flags que rigen para el usuario logueado.
  // SUPERUSUARIO opera sobre todas las empresas: un módulo le queda activo si
  // está activo en al menos una empresa (si está apagado en todas, tampoco lo ve).
  // El resto de los roles usa los flags de la empresa de su token.
  flagsParaActor(actor: ActorFeatureFlags | null | undefined): FeatureFlags {
    if (actor?.roles?.includes('SUPERUSUARIO')) {
      const flags = { ...FLAGS_POR_DEFECTO };
      for (const flag of FEATURES) {
        flags[flag] = EMPRESAS.some((e) => this.flagsDeEmpresa(e.id)[flag]);
      }
      return flags;
    }
    return this.flagsDeEmpresa(actor?.id_empresa);
  }

  estaActivo(
    flag: FeatureName,
    actor: ActorFeatureFlags | null | undefined,
  ): boolean {
    return this.flagsParaActor(actor)[flag];
  }

  private leerEntorno(nombre: string): boolean | undefined {
    const valor = this.env[nombre]?.trim().toLowerCase();
    if (valor === 'true' || valor === '1') return true;
    if (valor === 'false' || valor === '0') return false;
    return undefined;
  }
}
