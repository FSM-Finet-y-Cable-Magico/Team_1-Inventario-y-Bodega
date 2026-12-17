// Formatos comunes (pesos chilenos, números)
export function fmtCLP(valor: number | null | undefined): string {
	if (valor === null || valor === undefined || Number.isNaN(Number(valor))) return '—';
	return new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(Number(valor));
}

export function fmtNumero(valor: number | null | undefined): string {
	if (valor === null || valor === undefined) return '—';
	return new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 }).format(Number(valor));
}
