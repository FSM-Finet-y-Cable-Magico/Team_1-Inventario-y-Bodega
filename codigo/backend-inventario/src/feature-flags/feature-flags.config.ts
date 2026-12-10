// sc-118 · Feature flags por empresa (configuración)
//
// Valores por empresa de los módulos que se pueden activar/desactivar.
// Las claves numéricas son los id de la constante EMPRESAS
// (src/companies/companies.service.ts): 1 = Finet, 2 = Cable Mágico.
//
// Cada valor se puede sobrescribir con una variable de entorno sin tocar el código:
//   FEATURE_<FLAG>_EMPRESA_<ID>=true|false
//   p. ej. FEATURE_USUARIOS_EMPRESA_1=true activa el panel de usuarios para Finet.
// Una variable vacía o con otro valor se ignora y rige lo de este archivo.

// Flags conocidos. Para sumar uno nuevo: agregarlo aquí, darle valor en
// FLAGS_POR_EMPRESA (y en FLAGS_POR_DEFECTO) y usar @Feature('<flag>') en los endpoints.
// Metadata que deja @Feature(...) en el endpoint
export const FEATURE_KEY = 'feature';

export const FEATURES = ['usuarios', 'jornada', 'trabajadores'] as const;

export type FeatureName = (typeof FEATURES)[number];

export type FeatureFlags = Record<FeatureName, boolean>;

// Descripción legible para los mensajes de error y la documentación
export const NOMBRE_FEATURE: Record<FeatureName, string> = {
  usuarios: 'Gestión de usuarios',
  jornada: 'Mi jornada (técnico de terreno)',
  // sc-119: trabajadores de la empresa y asignación de equipos/consumibles
  trabajadores: 'Trabajadores de la empresa',
};

// Valores de cada empresa. Hoy ambas tienen la misma configuración, pero cada
// una puede tener la suya.
// sc-119: 'trabajadores' parte apagado; al activarlo aparece el estado de unidad
// 'Asignado a trabajador' (avisar antes a Terreno y CRM).
export const FLAGS_POR_EMPRESA: Record<number, FeatureFlags> = {
  // Finet
  1: { usuarios: false, jornada: false, trabajadores: false },
  // Cable Mágico
  2: { usuarios: false, jornada: false, trabajadores: false },
};

// Empresa sin entrada en FLAGS_POR_EMPRESA (p. ej. una empresa nueva aún no configurada)
export const FLAGS_POR_DEFECTO: FeatureFlags = {
  usuarios: false,
  jornada: false,
  trabajadores: false,
};

export function nombreVariableEntorno(
  flag: FeatureName,
  idEmpresa: number,
): string {
  return `FEATURE_${flag.toUpperCase()}_EMPRESA_${idEmpresa}`;
}
