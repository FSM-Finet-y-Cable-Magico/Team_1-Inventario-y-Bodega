// Fecha de hoy en Chile (YYYY-MM-DD). toISOString() da la fecha UTC, que desde las
// 20:00 o 21:00 ya es la de mañana y el backend la rechaza por futura.
export function hoyEnChile(): string {
	return fechaEnChile(new Date());
}

export function fechaEnChile(fecha: Date): string {
	return fecha.toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
}
