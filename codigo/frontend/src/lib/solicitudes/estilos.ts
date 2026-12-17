// Colores de estado y tipo de las solicitudes de desarrollo
export type VarianteBadge = 'default' | 'success' | 'warning' | 'danger' | 'info';

export function varianteEstado(estado: string): VarianteBadge {
	switch (estado) {
		case 'Resuelta':
			return 'success';
		case 'En desarrollo':
		case 'En revisión':
			return 'info';
		case 'Planificada':
			return 'warning';
		case 'Pendiente de envío':
			return 'danger';
		default:
			return 'default';
	}
}

export function varianteTipo(tipo: string): VarianteBadge {
	return tipo === 'error' ? 'danger' : tipo === 'regla' ? 'warning' : 'info';
}

export function fmtFechaHora(iso: string): string {
	return new Date(iso).toLocaleString('es-CL', {
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});
}

export const ESTADOS_FLUJO = ['Recibida', 'Planificada', 'En desarrollo', 'En revisión', 'Resuelta'];
