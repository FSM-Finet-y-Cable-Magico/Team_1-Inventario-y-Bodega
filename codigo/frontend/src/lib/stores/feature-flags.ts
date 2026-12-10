import { writable } from 'svelte/store';
import { getFeatureFlags } from '$lib/api/index';
import type { FeatureFlags, FeatureName } from '$lib/types';

// sc-118: feature flags de la empresa del usuario logueado.
// null = aún no cargados (las rutas/menús con flag no se muestran hasta saberlo).
export const featureFlags = writable<FeatureFlags | null>(null);

// Rutas del frontend que pertenecen a un módulo apagable.
// El backend bloquea además los endpoints del módulo con @Feature(...).
const RUTAS_CON_FEATURE: { prefijo: string; feature: FeatureName }[] = [
	{ prefijo: '/usuarios', feature: 'usuarios' },
	{ prefijo: '/jornada', feature: 'jornada' },
	// sc-119
	{ prefijo: '/trabajadores', feature: 'trabajadores' }
];

export function featureDeRuta(pathname: string): FeatureName | null {
	const ruta = RUTAS_CON_FEATURE.find(
		(r) => pathname === r.prefijo || pathname.startsWith(`${r.prefijo}/`)
	);
	return ruta?.feature ?? null;
}

// Una ruta sin flag siempre está disponible; con flag, solo si está activo.
export function rutaDisponible(pathname: string, flags: FeatureFlags | null): boolean {
	const feature = featureDeRuta(pathname);
	if (!feature) return true;
	return flags?.[feature] === true;
}

export async function cargarFeatureFlags(): Promise<void> {
	try {
		const { flags } = await getFeatureFlags();
		featureFlags.set(flags);
	} catch {
		// Sin respuesta del backend se asume apagado (mismo valor por defecto que el backend)
		featureFlags.set({ usuarios: false, jornada: false, trabajadores: false });
	}
}

export function limpiarFeatureFlags(): void {
	featureFlags.set(null);
}
