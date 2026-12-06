// sc-126 · CU-15 · Dashboard consolidado de ambas empresas (configuración)
//
// Usuarios (por nombre_usuario, sin distinguir mayúsculas) que ven en el dashboard
// los totales de Finet y Cable Mágico juntos. Solo aplica a usuarios con rol ADMIN.
// Es SOLO LECTURA: estar en la lista no da permisos para crear, editar ni aprobar
// nada en la otra empresa; todo lo demás sigue aislado por la empresa del token.
//
// Se puede sobrescribir sin tocar el código con la variable de entorno
//   DASHBOARD_CONSOLIDADO_USUARIOS=usuario1,usuario2
// Vacía o sin definir = rige la lista de este archivo (por defecto, nadie).

export const VARIABLE_DASHBOARD_CONSOLIDADO = 'DASHBOARD_CONSOLIDADO_USUARIOS';

export const USUARIOS_DASHBOARD_CONSOLIDADO: string[] = [];

function normalizar(nombre: string): string {
  return nombre.trim().toLowerCase();
}

// Lista vigente: variable de entorno (si trae algo) > este archivo
export function usuariosDashboardConsolidado(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const valor = env[VARIABLE_DASHBOARD_CONSOLIDADO]?.trim();
  const fuente = valor ? valor.split(',') : USUARIOS_DASHBOARD_CONSOLIDADO;
  return fuente.map(normalizar).filter((n) => n.length > 0);
}

export function puedeVerDashboardConsolidado(
  actor:
    | { nombre_usuario?: string | null; roles?: string[] | null }
    | null
    | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!actor?.nombre_usuario) return false;
  if (!actor.roles?.includes('ADMIN')) return false;
  return usuariosDashboardConsolidado(env).includes(
    normalizar(actor.nombre_usuario),
  );
}
