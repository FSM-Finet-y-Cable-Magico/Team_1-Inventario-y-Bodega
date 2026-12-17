import { api } from './client';
// CU-95: detección del 409 de aviso de garantía vigente
export { esAvisoGarantia } from './client';
// CU-97 E3: detección del 409 por movimientos durante el conteo
export { esMovimientosDuranteConteo } from './client';
import type { LoginDto, LoginResponse, Usuario, EquipoEnRevision, EquipoDevolucion, VerificacionSerie, ItemSalida, SalidaResumen, InventarioTecnico, JornadaTecnico, ReporteStock, AlertaActiva, NotificacionesNoLeidas, TomaInventario, TomaInventarioResumen } from '$lib/types';

export async function login(dto: LoginDto): Promise<LoginResponse> {
	return api.post<LoginResponse>('/auth/login', dto);
}

// CU-11/CU-12: el motivo distingue el cierre manual del cierre por inactividad
export async function logout(motivo: 'manual' | 'inactividad' = 'manual'): Promise<void> {
	await api.post<void>('/auth/logout', { motivo });
}

// CU-10: establecer nueva contraseña tras un restablecimiento
export function cambiarPassword(dto: {
	nombre_usuario: string;
	password_actual: string;
	nueva_password: string;
}): Promise<{ message: string }> {
	return api.post<{ message: string }>('/auth/cambiar-password', dto);
}

export async function restablecerPassword(id: number): Promise<{ password_temporal: string }> {
	return api.post<{ password_temporal: string }>(`/auth/restablecer-password/${id}`);
}

export function getUsers(filtros?: { activo?: boolean; buscar?: string; rol?: string }): Promise<Usuario[]> {
	const params = new URLSearchParams();
	if (filtros?.activo !== undefined) params.set('activo', String(filtros.activo));
	if (filtros?.buscar) params.set('buscar', filtros.buscar);
	if (filtros?.rol) params.set('rol', filtros.rol);
	const qs = params.toString();
	return api.get<Usuario[]>(`/usuario${qs ? '?' + qs : ''}`);
}

export function getEmpresas() {
	return api.get<{ id: number; nombre: string }[]>('/empresas');
}

export function getUser(id: number): Promise<Usuario> {
	return api.get<Usuario>(`/usuario/${id}`);
}

export function createUser(data: Record<string, unknown>): Promise<Usuario> {
	return api.post<Usuario>('/usuario', data);
}

export function updateUser(id: number, data: Record<string, unknown>): Promise<Usuario> {
	return api.patch<Usuario>(`/usuario/${id}`, data);
}

export function deleteUser(id: number): Promise<void> {
	return api.delete<void>(`/usuario/${id}`);
}

export function getRoles() {
	return api.get<{ id_rol: number; nombre_rol: string; descripcion: string }[]>('/roles');
}

export function getCatalog(params?: { categoria?: string; activo?: boolean; buscar?: string }) {
	const qs = new URLSearchParams();
	if (params?.categoria) qs.set('categoria', params.categoria);
	if (params?.activo !== undefined) qs.set('activo', String(params.activo));
	if (params?.buscar) qs.set('buscar', params.buscar);
	const query = qs.toString();
	return api.get<any[]>(`/catalogo${query ? '?' + query : ''}`);
}

export function createCatalogItem(data: Record<string, unknown>) {
	return api.post<any>('/catalogo', data);
}

export function updateCatalogItem(id: number, data: Record<string, unknown>) {
	return api.patch<any>(`/catalogo/${id}`, data);
}

export function deleteCatalogItem(id: number) {
	return api.delete<void>(`/catalogo/${id}`);
}

// CU-27: eliminación física (el backend la rechaza si hay unidades registradas)
export function hardDeleteCatalogItem(id: number) {
	return api.delete<any>(`/catalogo/${id}/fisico`);
}

export function uploadFichaTecnica(id: number, file: File) {
	const form = new FormData();
	form.append('file', file);
	return api.post<any>(`/catalogo/${id}/ficha-tecnica`, form);
}

// CU-30: descarga autenticada de la ficha técnica PDF
export function downloadFichaTecnica(id: number, fallbackName = 'ficha-tecnica.pdf') {
	return api.download(`/catalogo/${id}/ficha-tecnica/archivo`, fallbackName);
}

export function getUnits(params?: { estado?: string; buscar?: string }) {
	const qs = new URLSearchParams();
	if (params?.estado) qs.set('estado', params.estado);
	if (params?.buscar) qs.set('buscar', params.buscar);
	const query = qs.toString();
	return api.get<any[]>(`/unidades${query ? '?' + query : ''}`);
}

export function getUnidadesEnRevision() {
	return api.get<EquipoEnRevision[]>('/unidades/en-revision');
}

export function getUnit(id: number) {
	return api.get<any>(`/unidades/${id}/ficha`);
}

export function createUnit(data: Record<string, unknown>) {
	return api.post<any>('/unidades', data);
}

// CU-28/CU-31: ingreso de consumibles por cantidad y unidad de medida
export function ingresarConsumible(data: { id_tipo_equipo: number; id_bodega: number; cantidad: number }) {
	return api.post<any>('/unidades/consumibles', data);
}

// CU-28/CU-31: edición del stock de un consumible (cantidad y umbral)
export function updateConsumible(id_stock: number, data: { cantidad_disponible?: number; umbral_minimo?: number }) {
	return api.patch<any>(`/unidades/consumibles/${id_stock}`, data);
}

export function updateUnit(id: number, data: Record<string, unknown>) {
	return api.patch<any>(`/unidades/${id}`, data);
}

export function changeUnitState(id: number, data: Record<string, unknown>) {
	return api.patch<any>(`/unidades/${id}/cambiar-estado`, data);
}

export function registrarResultadoRevision(id: number, data: Record<string, unknown>) {
	return api.post<any>(`/unidades/${id}/resultado-revision`, data);
}

// CU-74: reacondicionar equipo "En revisión" directo a "En bodega" (Operativo)
export function reacondicionarUnidad(id: number, data: Record<string, unknown>) {
	return api.post<any>(`/unidades/${id}/reacondicionar`, data);
}

// CU-75: enviar equipo "En revisión" a reparación externa
export function enviarAReparacionExterna(id: number, data: Record<string, unknown>) {
	return api.post<any>(`/unidades/${id}/reparacion-externa`, data);
}

// CU-76: registrar retorno de reparación externa (equipo → "En revisión")
export function registrarRetornoReparacion(id: number, data: Record<string, unknown>) {
	return api.post<any>(`/unidades/${id}/retorno-reparacion`, data);
}

// CU-71: buscar equipo por NS para la devolución (valida "Instalado en cliente")
export function getEquipoParaDevolucion(numeroSerie: string) {
	return api.get<EquipoDevolucion>(`/unidades/devolucion/${encodeURIComponent(numeroSerie)}`);
}

// CU-71: registrar devolución de equipo desde cliente (equipo → "En revisión")
export function registrarDevolucion(
	id: number,
	data: { fecha_devolucion: string; estado_visual: string; nombre_tecnico_retiro: string; id_bodega_destino: number; forzar_aviso_garantia?: boolean }
) {
	return api.post<any>(`/unidades/${id}/devolucion`, data);
}

// CU-78: registrar baja definitiva (ADMIN/ADMIN_BODEGA la aplican
// directo; el técnico de terreno genera una solicitud pendiente de aprobación)
export function registrarBaja(data: { id_unidad: number; motivo: string; descripcion_otro?: string; forzar_aviso_garantia?: boolean }) {
	return api.post<any>('/bajas', data);
}

// CU-78: bandeja de solicitudes de baja
export function getBajas(params?: { estado?: string }) {
	const qs = new URLSearchParams();
	if (params?.estado) qs.set('estado', params.estado);
	const query = qs.toString();
	return api.get<import('$lib/types').SolicitudBaja[]>(`/bajas${query ? '?' + query : ''}`);
}

export function approveBaja(id: number) {
	return api.post<any>(`/bajas/${id}/aprobar`);
}

export function rejectBaja(id: number, data: { motivo_rechazo: string }) {
	return api.post<any>(`/bajas/${id}/rechazar`, data);
}

// CU-80: donaciones de equipos dados de baja con motivo 'Donación a institución'
export function getDonaciones() {
	return api.get<import('$lib/types').Donacion[]>('/donaciones');
}

export function getUnidadesDonables() {
	return api.get<import('$lib/types').UnidadDonable[]>('/donaciones/candidatas');
}

export function registrarDonacion(data: {
	nombre_institucion: string;
	rut_institucion: string;
	fecha_donacion: string;
	numero_resolucion?: string;
	ids_unidades: number[];
}) {
	return api.post<any>('/donaciones', data);
}

// CU-80: comprueba los datos de la institución sin registrar nada. El flujo
// encadenado de la baja por donación la usa antes de dar de baja el equipo.
export function validarDatosDonacion(data: {
	nombre_institucion: string;
	rut_institucion: string;
	fecha_donacion: string;
	numero_resolucion?: string;
}) {
	return api.post<{ valido: true }>('/donaciones/validar', data);
}

// CU-80: el PDF viaja autenticado, por eso usa la descarga del cliente (no <a href>)
export function descargarPdfDonacion(id: number) {
	return api.download(`/donaciones/${id}/pdf`, `donacion-${id}.pdf`);
}

// CU-81: préstamos externos de equipos y consumibles
export function getPrestamos(params?: { estado?: string; id_empresa?: string }) {
	const qs = new URLSearchParams();
	if (params?.estado) qs.set('estado', params.estado);
	// CU-83: filtro por empresa (sc-121: el backend siempre usa la empresa del actor)
	if (params?.id_empresa) qs.set('id_empresa', params.id_empresa);
	const query = qs.toString();
	return api.get<import('$lib/types').PrestamoExterno[]>(`/prestamos${query ? '?' + query : ''}`);
}

export function getPrestamoDetalle(id: number) {
	return api.get<import('$lib/types').PrestamoDetalleCompleto>(`/prestamos/${id}`);
}

export function registrarPrestamo(data: {
	nombre_receptor: string;
	rut_receptor?: string;
	fecha_estimada_retorno: string;
	motivo: string;
	id_bodega_origen: number;
	numeros_serie?: string[];
	consumibles?: { id_tipo_equipo: number; cantidad: number }[];
}) {
	return api.post<any>('/prestamos', data);
}

// CU-82: retorno total o parcial de un préstamo externo
export function registrarRetornoPrestamo(
	id: number,
	data: { fecha_retorno: string; observacion?: string; items: { id_detalle?: number; numero_serie?: string; cantidad?: number }[]; forzar_aviso_garantia?: boolean }
) {
	return api.post<any>(`/prestamos/${id}/retorno`, data);
}

export function getUnitHistory(serialNumber: string) {
	return api.get<any[]>(`/unidades/${serialNumber}/historial`);
}

export function getWarehouses(params?: { activa?: boolean; nombre?: string }) {
	const qs = new URLSearchParams();
	if (params?.activa !== undefined) qs.set('activa', String(params.activa));
	if (params?.nombre) qs.set('nombre', params.nombre);
	const query = qs.toString();
	return api.get<any[]>(`/bodegas${query ? '?' + query : ''}`);
}

export function getWarehouse(id: number) {
	return api.get<any>(`/bodegas/${id}`);
}

// CU-20: bodegas activas de la empresa destino de una transferencia
export function getWarehousesByEmpresa(idEmpresa: number) {
	return api.get<any[]>(`/bodegas/empresa/${idEmpresa}`);
}

export function createWarehouse(data: Record<string, unknown>) {
	return api.post<any>('/bodegas', data);
}

export function updateWarehouse(id: number, data: Record<string, unknown>) {
	return api.patch<any>(`/bodegas/${id}`, data);
}

export function deactivateWarehouse(id: number) {
	return api.delete<void>(`/bodegas/${id}/desactivar`);
}

export function getWarehouseStock(id: number) {
	return api.get<any[]>(`/bodegas/${id}/stock`);
}

export function setStockThreshold(id: number, data: { id_tipo_equipo: number; umbral: number }) {
	return api.post<any>(`/bodegas/${id}/umbral`, data);
}

// CU-85: reporte de stock actual con filtros opcionales por empresa, bodega y tipo
export function generarReporteStock(params?: { id_empresa?: string; id_bodega?: string; id_tipo_equipo?: string }) {
	const qs = new URLSearchParams();
	if (params?.id_empresa) qs.set('id_empresa', params.id_empresa);
	if (params?.id_bodega) qs.set('id_bodega', params.id_bodega);
	if (params?.id_tipo_equipo) qs.set('id_tipo_equipo', params.id_tipo_equipo);
	const query = qs.toString();
	return api.get<import('$lib/types').ReporteStockFila[]>(`/reportes/stock${query ? '?' + query : ''}`);
}

// CU-88: reporte de garantías por empresa, tipo y período
export function generarReporteGarantias(params?: { id_empresa?: string; id_tipo_equipo?: string; periodo?: 'VENCIDAS' | '30' | '60' | '90' | 'TODAS' }) {
	const qs = new URLSearchParams();
	if (params?.id_empresa) qs.set('id_empresa', params.id_empresa);
	if (params?.id_tipo_equipo) qs.set('id_tipo_equipo', params.id_tipo_equipo);
	if (params?.periodo) qs.set('periodo', params.periodo);
	const query = qs.toString();
	return api.get<import('$lib/types').ReporteGarantiaFila[]>(`/reportes/garantias${query ? '?' + query : ''}`);
}

// CU-93: exportación a PDF del reporte visible, con sus mismos filtros.
// El navegador descarga el archivo; un 408 es la Excepción 1 (más de 15 s).
export function exportarReportePdf(
	tipo: 'stock' | 'movimientos' | 'garantias' | 'tecnicos-inventario' | 'consumo',
	filtros: Record<string, string | undefined>
) {
	const qs = new URLSearchParams();
	for (const [clave, valor] of Object.entries(filtros)) {
		if (valor) qs.set(clave, valor);
	}
	const query = qs.toString();
	const marca = new Date().toISOString().slice(0, 10).replace(/-/g, '');
	return api.download(
		`/reportes/exportar/${tipo}/pdf${query ? '?' + query : ''}`,
		`reporte-${tipo}-${marca}.pdf`
	);
}

// CU-89: inventario actual de técnicos, por empresa y técnico opcional
export function generarReporteInventarioTecnicos(params?: { id_empresa?: string; id_usuario?: string }) {
	const qs = new URLSearchParams();
	if (params?.id_empresa) qs.set('id_empresa', params.id_empresa);
	if (params?.id_usuario) qs.set('id_usuario', params.id_usuario);
	const query = qs.toString();
	return api.get<import('$lib/types').ReporteInventarioTecnico[]>(`/reportes/tecnicos/inventario${query ? '?' + query : ''}`);
}

// CU-91: consumo de consumibles por empresa, tipo y rango de fechas
export function generarReporteConsumo(params?: { id_empresa?: string; id_tipo_equipo?: string; fecha_desde?: string; fecha_hasta?: string }) {
	const qs = new URLSearchParams();
	if (params?.id_empresa) qs.set('id_empresa', params.id_empresa);
	if (params?.id_tipo_equipo) qs.set('id_tipo_equipo', params.id_tipo_equipo);
	if (params?.fecha_desde) qs.set('fecha_desde', params.fecha_desde);
	if (params?.fecha_hasta) qs.set('fecha_hasta', params.fecha_hasta);
	const query = qs.toString();
	return api.get<import('$lib/types').ReporteConsumoFila[]>(`/reportes/consumo${query ? '?' + query : ''}`);
}

// CU-87: reporte de equipos instalados por cliente
export function generarReporteEquiposInstalados(params?: {
	rut?: string;
	nombre?: string;
	numero_serie?: string;
	id_empresa?: string;
}) {
	const qs = new URLSearchParams();
	if (params?.rut) qs.set('rut', params.rut);
	if (params?.nombre) qs.set('nombre', params.nombre);
	if (params?.numero_serie) qs.set('numero_serie', params.numero_serie);
	if (params?.id_empresa) qs.set('id_empresa', params.id_empresa);
	const query = qs.toString();
	return api.get<import('$lib/types').ReporteEquiposInstaladosFila[]>(
		`/reportes/equipos-instalados${query ? '?' + query : ''}`,
	);
}

// CU-90: reporte de productividad de técnicos
export function generarReporteProductividadTecnicos(params?: {
	id_empresa?: string;
	id_tecnico?: string;
	fecha_desde?: string;
	fecha_hasta?: string;
}) {
	const qs = new URLSearchParams();
	if (params?.id_empresa) qs.set('id_empresa', params.id_empresa);
	if (params?.id_tecnico) qs.set('id_tecnico', params.id_tecnico);
	if (params?.fecha_desde) qs.set('fecha_desde', params.fecha_desde);
	if (params?.fecha_hasta) qs.set('fecha_hasta', params.fecha_hasta);
	const query = qs.toString();
	return api.get<import('$lib/types').ReporteProductividadTecnicoFila[]>(
		`/reportes/tecnicos/productividad${query ? '?' + query : ''}`,
	);
}

// CU-92: exportar reporte visible a Excel (.xlsx) compatible con Excel 2016+ y Calc 7.0+
export function exportarReporteExcel(
	tipo: string,
	params?: Record<string, string | number | boolean | undefined | null>,
	timeoutMs: number = 15000,
) {
	const qs = new URLSearchParams();
	qs.set('tipo', tipo);
	if (params) {
		for (const [key, value] of Object.entries(params)) {
			if (value !== undefined && value !== null && value !== '') {
				qs.set(key, String(value));
			}
		}
	}
	const query = qs.toString();
	const fallbackName = `reporte-${tipo}.xlsx`;
	return api.download(`/reportes/exportar/excel?${query}`, fallbackName, timeoutMs);
}

// CU-23: filtros por estado, rango de fechas o empresa
export function getTransfers(params?: { estado?: string; id_empresa?: string; fecha_inicio?: string; fecha_fin?: string }) {
	const qs = new URLSearchParams();
	if (params?.estado) qs.set('estado', params.estado);
	if (params?.id_empresa) qs.set('id_empresa', params.id_empresa);
	if (params?.fecha_inicio) qs.set('fecha_inicio', params.fecha_inicio);
	if (params?.fecha_fin) qs.set('fecha_fin', params.fecha_fin);
	const query = qs.toString();
	return api.get<any[]>(`/transferencias${query ? '?' + query : ''}`);
}

// CU-21: detalle completo de una transferencia (empresas, bodegas, unidades, motivo, solicitante)
export function getTransferDetail(id: number) {
	return api.get<import('$lib/types').TransferenciaDetalle>(`/transferencias/${id}`);
}

export function createTransfer(data: Record<string, unknown>) {
	return api.post<any>('/transferencias', data);
}

export function approveTransfer(id: number) {
	return api.patch<any>(`/transferencias/${id}/aprobar`);
}

export function rejectTransfer(id: number, data: { observaciones: string }) {
	// el backend espera el motivo en el campo 'observaciones'
	return api.patch<any>(`/transferencias/${id}/rechazar`, data);
}

// CU-15 / sc-126: ADMIN; trae ambas empresas solo si el usuario está en
// DASHBOARD_CONSOLIDADO_USUARIOS (si no, solo la suya). Solo lectura.
export function getDashboard() {
	return api.get<{ consolidado: boolean; dashboard_consolidado: any[] }>('/empresas/dashboard');
}

export function getMyDashboard() {
	return api.get<any>('/empresas/mi-dashboard');
}

// CU-94: alertas activas del dashboard (el backend las calcula en cada consulta)
export function getAlertasActivas(): Promise<AlertaActiva[]> {
	return api.get<AlertaActiva[]>('/alertas');
}

// CU-96: campana del sistema (notificaciones persistidas, no leídas + contador).
// Cada GET también dispara la generación con dedupe diario en el backend.
export function getNotificaciones(): Promise<NotificacionesNoLeidas> {
	return api.get<NotificacionesNoLeidas>('/notificaciones');
}

export function marcarNotificacionLeida(id: number) {
	return api.patch<{ success: boolean }>(`/notificaciones/${id}/leer`);
}

export function marcarTodasNotificacionesLeidas() {
	return api.patch<{ success: boolean; cantidad: number }>('/notificaciones/leer-todas');
}

export function getAuditLog(filters?: Record<string, string | number | undefined>) {
	const qs = new URLSearchParams();
	if (filters) {
		for (const [k, v] of Object.entries(filters)) {
			if (v !== undefined) qs.set(k, String(v));
		}
	}
	const query = qs.toString();
	return api.get<any>(`/auditoria${query ? '?' + query : ''}`);
}

// CU-86: reporte de movimientos con filtros por período y responsable
export function generarReporteMovimientos(params?: {
	id_empresa?: string;
	id_bodega?: string;
	id_tipo_equipo?: string;
	fecha_desde?: string;
	fecha_hasta?: string;
	tipo_movimiento?: string;
	id_usuario?: string;
}) {
	const qs = new URLSearchParams();
	if (params?.id_empresa) qs.set('id_empresa', params.id_empresa);
	if (params?.id_bodega) qs.set('id_bodega', params.id_bodega);
	if (params?.id_tipo_equipo) qs.set('id_tipo_equipo', params.id_tipo_equipo);
	if (params?.fecha_desde) qs.set('fecha_desde', params.fecha_desde);
	if (params?.fecha_hasta) qs.set('fecha_hasta', params.fecha_hasta);
	if (params?.tipo_movimiento) qs.set('tipo_movimiento', params.tipo_movimiento);
	if (params?.id_usuario) qs.set('id_usuario', params.id_usuario);
	const query = qs.toString();
	return api.get<import('$lib/types').ReporteMovimientoFila[]>(`/reportes/movimientos${query ? '?' + query : ''}`);
}

// CU-49: proveedores
export function getProveedores(params?: { buscar?: string; activa?: boolean }) {
	const qs = new URLSearchParams();
	if (params?.buscar) qs.set('buscar', params.buscar);
	if (params?.activa !== undefined) qs.set('activa', String(params.activa));
	const query = qs.toString();
	return api.get<any[]>(`/proveedores${query ? '?' + query : ''}`);
}

export function createProveedor(data: Record<string, unknown>) {
	return api.post<any>('/proveedores', data);
}

// CU-50: editar proveedor
export function editProveedor(id: number, data: Record<string, unknown>) {
	return api.patch<any>(`/proveedores/${id}`, data);
}

// CU-98: desactivar o reactivar proveedor
export function desactivarProveedor(id: number) {
	return api.patch<any>(`/proveedores/${id}/desactivar`, {});
}

export function reactivarProveedor(id: number) {
	return api.patch<any>(`/proveedores/${id}/reactivar`, {});
}

// CU-52/CU-53: órdenes de ingreso desde proveedor
export function getOrdenesIngreso(params?: {
	buscar?: string;
	estado?: string;
	proveedor?: string;
	id_proveedor?: number;
	fecha_desde?: string;
	fecha_hasta?: string;
	id_empresa?: number;
}) {
	const qs = new URLSearchParams();
	if (params?.buscar) qs.set('buscar', params.buscar);
	if (params?.estado) qs.set('estado', params.estado);
	if (params?.proveedor) qs.set('proveedor', params.proveedor);
	if (params?.id_proveedor) qs.set('id_proveedor', String(params.id_proveedor));
	if (params?.fecha_desde) qs.set('fecha_desde', params.fecha_desde);
	if (params?.fecha_hasta) qs.set('fecha_hasta', params.fecha_hasta);
	if (params?.id_empresa) qs.set('id_empresa', String(params.id_empresa));
	const query = qs.toString();
	return api.get<any[]>(`/ordenes-ingreso${query ? '?' + query : ''}`);
}

// CU-53: detalle de una orden con sus ítems
export function getOrdenIngreso(id: number) {
	return api.get<any>(`/ordenes-ingreso/${id}`);
}

export function createOrdenIngreso(data: Record<string, unknown>) {
	return api.post<any>('/ordenes-ingreso', data);
}

// CU-54/CU-55/CU-56: registrar la recepción total o parcial de una orden de ingreso.
// `numeros_serie` solo viaja en los ítems individualizables (CU-55) y `fecha_recepcion`
// es la fecha de recepción efectiva, obligatoria (CU-56).
export function registrarRecepcionOrden(
	id: number,
	fechaRecepcion: string,
	items: { id_detalle: number; cantidad_recibida: number; numeros_serie?: string[] }[]
) {
	return api.post<any>(`/ordenes-ingreso/${id}/recepcion`, {
		fecha_recepcion: fechaRecepcion,
		items
	});
}

// CU-59: validación en vivo del NS para la salida de bodega (la validación de
// verdad la re-ejecuta el backend en la transacción de la salida)
export function verificarSerie(numeroSerie: string, idBodega?: number): Promise<VerificacionSerie> {
	const qs = idBodega !== undefined ? `?id_bodega=${idBodega}` : '';
	return api.get<VerificacionSerie>(`/unidades/serie/${encodeURIComponent(numeroSerie)}${qs}`);
}

// CU-57/CU-60: registrar salida de bodega a técnico (transacción atómica)
export function crearSalida(data: { id_tecnico: number; id_bodega_origen: number; items: ItemSalida[] }) {
	return api.post<{ success: boolean; id_salida: number; message: string }>('/salidas', data);
}

export function listarSalidas(): Promise<SalidaResumen[]> {
	return api.get<SalidaResumen[]>('/salidas');
}

// CU-58: inventario personal del técnico (NS asignados + saldos de consumibles)
export function getInventarioTecnico(id: number, empresa?: number): Promise<InventarioTecnico> {
	const qs = empresa !== undefined ? `?empresa=${empresa}` : '';
	return api.get<InventarioTecnico>(`/tecnicos/${id}/inventario${qs}`);
}

// CU-61: jornada del técnico autenticado (trabajos del día de G3 + inventario propio).
// El endpoint responde con el envoltorio {success, data} del módulo de integraciones.
export async function getMiJornada(): Promise<JornadaTecnico> {
	const respuesta = await api.get<{ data: JornadaTecnico } | JornadaTecnico>(
		'/tecnicos/me/jornada'
	);
	return 'data' in respuesta ? respuesta.data : respuesta;
}

// CU-70: catálogo codificado de tipos de trabajo para el cierre (T-01..T-10).
export function getTiposTrabajo(tipoOt?: string) {
	const qs = tipoOt ? `?tipo_ot=${encodeURIComponent(tipoOt)}` : '';
	return api.get<import('$lib/types').TipoTrabajo[]>(`/tipos-trabajo${qs}`);
}

// CU-70: borrador del cierre que el técnico dejó preparado para una OT.
export function getBorradorCierre(idOt: number) {
	return api.get<import('$lib/types').BorradorCierre | null>(
		`/cierres-trabajo/borradores/${idOt}`
	);
}

export function guardarBorradorCierre(
	idOt: number,
	datos: {
		codigo_trabajo?: string | null;
		falla_reportada?: string | null;
		solucion_aplicada?: string | null;
		resultado?: string | null;
		categoria_falla?: string | null;
	}
) {
	return api.patch<import('$lib/types').BorradorCierre>(
		`/cierres-trabajo/borradores/${idOt}`,
		datos
	);
}

// CU-69: cierres de reparación de una unidad (o de una OT).
export function getCierresReparacion(params: { numero_serie?: string; id_ot?: number }) {
	const qs = new URLSearchParams();
	if (params.numero_serie) qs.set('numero_serie', params.numero_serie);
	if (params.id_ot !== undefined) qs.set('id_ot', String(params.id_ot));
	const query = qs.toString();
	return api.get<import('$lib/types').CierreReparacion[]>(
		`/cierres-reparacion${query ? '?' + query : ''}`
	);
}

// CU-97: toma de inventario físico y ajuste de diferencias
export function listarTomasInventario(): Promise<TomaInventarioResumen[]> {
	return api.get<TomaInventarioResumen[]>('/tomas-inventario');
}

export function abrirTomaInventario(id_bodega: number): Promise<TomaInventario> {
	return api.post<TomaInventario>('/tomas-inventario', { id_bodega });
}

export function obtenerTomaInventario(id: number): Promise<TomaInventario> {
	return api.get<TomaInventario>(`/tomas-inventario/${id}`);
}

export function registrarConteoToma(
	id: number,
	data: { consumibles: { id_detalle: number; cantidad_contada: number }[]; series: string[] }
): Promise<TomaInventario> {
	return api.patch<TomaInventario>(`/tomas-inventario/${id}/conteo`, data);
}

export function confirmarTomaInventario(id: number, forzar_movimientos = false): Promise<TomaInventario> {
	return api.post<TomaInventario>(`/tomas-inventario/${id}/confirmar`, { forzar_movimientos });
}

export function cancelarTomaInventario(id: number): Promise<TomaInventario> {
	return api.post<TomaInventario>(`/tomas-inventario/${id}/cancelar`, {});
}

// CU-99: acta PDF de una toma confirmada (descarga autenticada)
export function descargarActaToma(id: number) {
	return api.download(`/tomas-inventario/${id}/acta`, `acta-toma-${id}.pdf`);
}

// sc-120: importación masiva de inventario. Validar y confirmar reenvían el mismo
// archivo: el backend vuelve a leerlo, así se guarda exactamente lo que dice la planilla.
export function descargarPlantillaImportacion(formato: 'csv' | 'xlsx') {
	return api.download(
		`/inventario/importacion/plantilla?formato=${formato}`,
		`plantilla-importacion-inventario.${formato}`
	);
}

function formularioImportacion(
	archivo: File,
	mapeo?: import('$lib/types').MapeoImportacion,
	opciones?: import('$lib/types').OpcionesImportacion,
	resoluciones?: import('$lib/types').ResolucionesImportacion
) {
	const form = new FormData();
	form.append('archivo', archivo);
	if (mapeo) form.append('mapeo', JSON.stringify(mapeo));
	if (opciones) form.append('opciones', JSON.stringify(opciones));
	if (resoluciones) form.append('resoluciones', JSON.stringify(resoluciones));
	return form;
}

export async function analizarImportacion(archivo: File) {
	const r = await api.post<{ data: import('$lib/types').AnalisisImportacion }>(
		'/inventario/importacion/analizar',
		formularioImportacion(archivo)
	);
	return r.data;
}

export async function validarImportacion(
	archivo: File,
	mapeo: import('$lib/types').MapeoImportacion,
	opciones: import('$lib/types').OpcionesImportacion,
	resoluciones?: import('$lib/types').ResolucionesImportacion
) {
	const r = await api.post<{ data: import('$lib/types').ValidacionImportacion; message: string }>(
		'/inventario/importacion/validar',
		formularioImportacion(archivo, mapeo, opciones, resoluciones)
	);
	return r;
}

export async function confirmarImportacion(
	archivo: File,
	mapeo: import('$lib/types').MapeoImportacion,
	opciones: import('$lib/types').OpcionesImportacion,
	resoluciones?: import('$lib/types').ResolucionesImportacion
) {
	return api.post<{
		data: { resumen: import('$lib/types').ResumenImportacion; importados: import('$lib/types').ItemImportado[] };
		message: string;
	}>(
		'/inventario/importacion/confirmar',
		formularioImportacion(archivo, mapeo, opciones, resoluciones)
	);
}

// sc-118: módulos activos para la empresa del usuario logueado.
// Respuesta común { success, data, message }.
export async function getFeatureFlags(): Promise<import('$lib/types').FeatureFlagsEmpresa> {
	const respuesta = await api.get<{ success: boolean; data: import('$lib/types').FeatureFlagsEmpresa; message: string }>(
		'/feature-flags'
	);
	return respuesta.data;
}

// sc-119: trabajadores de la empresa (módulo con flag 'trabajadores').
// Asignación de equipos (estado 'Asignado a trabajador') y de consumibles por cantidad.
export async function getTrabajadores(params: { buscar?: string; incluir_inactivos?: boolean } = {}) {
	const qs = new URLSearchParams();
	if (params.buscar) qs.set('buscar', params.buscar);
	if (params.incluir_inactivos) qs.set('incluir_inactivos', 'true');
	const q = qs.toString();
	return api.get<import('$lib/types').Trabajador[]>(`/trabajadores${q ? `?${q}` : ''}`);
}

export async function getTrabajador(id: number) {
	return api.get<import('$lib/types').TrabajadorDetalle>(`/trabajadores/${id}`);
}

export async function crearTrabajador(data: import('$lib/types').TrabajadorPayload) {
	return api.post<{ success: boolean; data: import('$lib/types').Trabajador; message: string }>('/trabajadores', data);
}

export async function editarTrabajador(id: number, data: Partial<import('$lib/types').TrabajadorPayload>) {
	return api.patch<{ success: boolean; data: import('$lib/types').Trabajador; message: string }>(`/trabajadores/${id}`, data);
}

export async function asignarEquiposTrabajador(id: number, data: { ids_unidades: number[]; observacion?: string }) {
	return api.post<{ success: boolean; asignados: string[]; message: string }>(`/trabajadores/${id}/equipos`, data);
}

export async function devolverEquipoTrabajador(
	idUnidad: number,
	data: { id_bodega_destino: number; ubicacion_fisica?: string; observacion?: string }
) {
	return api.post<{ success: boolean; message: string }>(`/trabajadores/equipos/${idUnidad}/devolver`, data);
}

export async function asignarConsumibleTrabajador(
	id: number,
	data: { id_bodega: number; id_tipo_equipo: number; cantidad: number; observacion?: string }
) {
	return api.post<{ success: boolean; saldo_trabajador: number; stock_bodega: number; message: string }>(
		`/trabajadores/${id}/consumibles`,
		data
	);
}

export async function devolverConsumibleTrabajador(
	id: number,
	data: { id_bodega: number; id_tipo_equipo: number; cantidad: number; observacion?: string }
) {
	return api.post<{ success: boolean; saldo_trabajador: number; stock_bodega: number; message: string }>(
		`/trabajadores/${id}/consumibles/devolver`,
		data
	);
}

// Producción 2026-12 · reportes de gestión (compras y gasto, terreno, bajas, consumo valorizado)
export type TipoReporteGestion = 'compras' | 'terreno' | 'bajas' | 'consumo-valorizado';

function queryGestion(params: Record<string, string | number | undefined>): string {
	const qs = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
	}
	const q = qs.toString();
	return q ? `?${q}` : '';
}

export function getReporteGestion<T = any>(
	tipo: TipoReporteGestion,
	params: Record<string, string | number | undefined> = {}
): Promise<T> {
	return api.get<T>(`/reportes/gestion/${tipo}${queryGestion(params)}`);
}

export function descargarReporteGestion(
	tipo: TipoReporteGestion,
	formato: 'excel' | 'pdf',
	params: Record<string, string | number | undefined> = {}
): Promise<void> {
	const ext = formato === 'excel' ? 'xlsx' : 'pdf';
	return api.download(`/reportes/gestion/${tipo}/${formato}${queryGestion(params)}`, `reporte-${tipo}.${ext}`, 30000);
}

// Escaneo móvil de códigos de barras enlazado al formulario abierto en el escritorio
export interface SesionEscaneo {
	id_sesion: string;
	contexto: 'unidad' | 'recepcion';
	etiqueta: string;
	campos: ('serie' | 'mac')[];
	lecturas: number;
	creada: string;
	vence: string;
}
export interface LecturaEscaneo {
	n: number;
	campo: 'serie' | 'mac';
	valor: string;
	formato: string | null;
	fecha: string;
}

export function abrirSesionEscaneo(data: {
	contexto: 'unidad' | 'recepcion';
	etiqueta: string;
	campos?: ('serie' | 'mac')[];
}) {
	return api.post<SesionEscaneo>('/escaneo/sesiones', data);
}

export function getSesionEscaneoActiva() {
	return api.get<{ sesion: SesionEscaneo | null }>('/escaneo/sesiones/activa');
}

export function getLecturasEscaneo(id: string, desde: number) {
	return api.get<SesionEscaneo & { nuevas: LecturaEscaneo[] }>(
		`/escaneo/sesiones/${id}/lecturas?desde=${desde}`
	);
}

export function enviarLecturaEscaneo(
	id: string,
	data: { valor: string; campo?: 'serie' | 'mac'; formato?: string }
) {
	return api.post<LecturaEscaneo & { etiqueta: string }>(`/escaneo/sesiones/${id}/lecturas`, data);
}

export function cerrarSesionEscaneo(id: string) {
	return api.delete<{ ok: boolean }>(`/escaneo/sesiones/${id}`);
}

// Solicitudes de desarrollo (errores, cambios de reglas y funcionalidades) sincronizadas con Shortcut
export interface CampoSolicitud {
	clave: string;
	etiqueta: string;
	obligatorio: boolean;
}
export interface OpcionesSolicitud {
	tipos: { clave: string; nombre: string; campos: CampoSolicitud[] }[];
	urgencias: string[];
	contacto_whatsapp?: string | null;
}
export interface SolicitudResumen {
	id_solicitud: number;
	tipo: string;
	tipo_nombre: string;
	titulo: string;
	seccion: string | null;
	urgencia: string;
	estado: string;
	autor_nombre: string;
	autor_usuario: string | null;
	shortcut_id: number | null;
	fecha_creacion: string;
	fecha_actualizacion: string;
	comentarios: number;
	es_mia: boolean;
}
export interface SolicitudDetalle {
	id_solicitud: number;
	tipo: string;
	tipo_nombre: string;
	titulo: string;
	seccion: string | null;
	urgencia: string;
	estado: string;
	autor_nombre: string;
	autor_usuario: string | null;
	es_mia: boolean;
	campos: { etiqueta: string; valor: string }[];
	contexto: Record<string, string> | null;
	shortcut_id: number | null;
	error_envio: string | null;
	fecha_creacion: string;
	fecha_actualizacion: string;
	comentarios: { id_comentario: number; autor: string; origen: 'usuario' | 'equipo'; texto: string; fecha: string }[];
}

export function getOpcionesSolicitud() {
	return api.get<OpcionesSolicitud>('/solicitudes-desarrollo/opciones');
}
export function getSolicitudes(mias = false) {
	return api.get<SolicitudResumen[]>(`/solicitudes-desarrollo${mias ? '?mias=true' : ''}`);
}
export function getSolicitud(id: number) {
	return api.get<SolicitudDetalle>(`/solicitudes-desarrollo/${id}`);
}
export function crearSolicitud(data: {
	tipo: string;
	titulo: string;
	seccion?: string;
	urgencia: string;
	detalle: Record<string, string>;
	contexto?: Record<string, string>;
}) {
	return api.post<SolicitudDetalle>('/solicitudes-desarrollo', data);
}
export function comentarSolicitud(id: number, texto: string) {
	return api.post<SolicitudDetalle>(`/solicitudes-desarrollo/${id}/comentarios`, { texto });
}
export function reintentarSolicitud(id: number) {
	return api.post<SolicitudDetalle>(`/solicitudes-desarrollo/${id}/reintentar`, {});
}
