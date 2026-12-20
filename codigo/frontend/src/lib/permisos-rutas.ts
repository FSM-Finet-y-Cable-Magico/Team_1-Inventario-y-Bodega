import type { RolNombre } from '$lib/types';

// Perfiles que pueden entrar a cada sección. Lo usan el menú lateral y el
// layout, que muestra un aviso si se entra por URL a una sección sin permiso.
// El backend valida igual cada endpoint; esto solo evita pantallas vacías con 403.
export const ROLES_POR_RUTA: Record<string, RolNombre[]> = {
	'/dashboard': ['ADMIN'],
	'/jornada': ['TECNICO_TERRENO'],
	'/usuarios': ['ADMIN'],
	'/catalogo': ['ADMIN', 'ADMIN_BODEGA'],
	'/unidades/en-revision': ['ADMIN', 'ADMIN_BODEGA'],
	'/unidades/importar': ['ADMIN', 'ADMIN_BODEGA'],
	'/unidades': ['ADMIN', 'ADMIN_BODEGA', 'TECNICO_TERRENO'],
	'/bodegas': ['ADMIN', 'ADMIN_BODEGA'],
	'/tomas-inventario': ['ADMIN', 'ADMIN_BODEGA'],
	'/salidas': ['ADMIN', 'ADMIN_BODEGA'],
	'/trabajadores': ['ADMIN', 'ADMIN_BODEGA'],
	'/transferencias': ['ADMIN'],
	'/bajas': ['ADMIN', 'ADMIN_BODEGA', 'TECNICO_TERRENO'],
	'/prestamos': ['ADMIN', 'ADMIN_BODEGA'],
	'/proveedores': ['ADMIN', 'ADMIN_BODEGA'],
	'/ordenes-ingreso': ['ADMIN', 'ADMIN_BODEGA'],
	'/auditoria': ['ADMIN'],
	'/reportes': ['ADMIN', 'ADMIN_BODEGA'],
	'/escanear': ['ADMIN', 'ADMIN_BODEGA'],
	'/solicitudes': ['ADMIN', 'ADMIN_BODEGA', 'TECNICO_TERRENO']
};

// Perfiles de la ruta (el prefijo más largo que calce); null = ruta sin restricción
export function rolesDeRuta(pathname: string): RolNombre[] | null {
	const prefijo = Object.keys(ROLES_POR_RUTA)
		.filter((p) => pathname === p || pathname.startsWith(p + '/'))
		.sort((a, b) => b.length - a.length)[0];
	return prefijo ? ROLES_POR_RUTA[prefijo] : null;
}

export function puedeEntrar(pathname: string, roles: RolNombre[]): boolean {
	const permitidos = rolesDeRuta(pathname);
	return !permitidos || permitidos.some((r) => roles.includes(r));
}
