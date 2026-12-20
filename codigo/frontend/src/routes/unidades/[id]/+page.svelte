<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import {
		getUnit, changeUnitState, getUnitHistory, getWarehouses, updateUnit,
		registrarBaja, registrarDonacion, validarDatosDonacion,
		registrarResultadoRevision, reacondicionarUnidad, enviarAReparacionExterna, registrarRetornoReparacion,
		getCierresReparacion, esAvisoGarantia,
		getTrabajadores, asignarEquiposTrabajador, devolverEquipoTrabajador
	} from '$lib/api/index';
	import { featureFlags } from '$lib/stores/feature-flags';
	import { userRoles, currentUser } from '$lib/stores/auth';
	import type { UnidadEquipo, HistorialEstado, EstadoUnidad, Bodega, CierreReparacion, Trabajador } from '$lib/types';
	import { MOTIVOS_BAJA } from '$lib/types';
	import Button from '$lib/components/Button.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import FormField from '$lib/components/FormField.svelte';
	import Badge from '$lib/components/Badge.svelte';
	import { ArrowLeft, RotateCw, Pencil, Ban, ClipboardCheck, PackageCheck, Wrench, PackageOpen, Contact, Warehouse } from '@lucide/svelte';

	let unit = $state<UnidadEquipo | null>(null);
	let history = $state<HistorialEstado[]>([]);
	// CU-69: cierres de reparación en los que participó esta unidad (retiro o reemplazo)
	let cierresReparacion = $state<CierreReparacion[]>([]);
	let warehouses = $state<Bodega[]>([]);
	let loading = $state(true);
	let error = $state('');
	let success = $state('');

	let showChangeState = $state(false);
	// CU-36: observación opcional (máx. 300) en todo cambio de estado;
	// motivoPayload es la descripción obligatoria del diagnóstico "Otro" (CU-40);
	// ubicacion_fisica es la ubicación opcional al ingresar/reingresar a bodega (CU-47)
	let changeForm = $state({ estado_nuevo: '' as EstadoUnidad | '', diagnostico: '', motivoPayload: '', observacion: '', ubicacion_fisica: '', id_bodega: 0, simularErrorHistorial: false });
	const isDev = import.meta.env.DEV;
	const roles = $derived($userRoles);
	const puedeEditarUnidad = $derived(roles.some((r) => ['ADMIN', 'ADMIN_BODEGA'].includes(r)));

	// CU-48 (E1): etiquetas legibles de los campos sin registrar de la ubicación externa
	const ETIQUETAS_CAMPO_UBICACION: Record<string, string> = {
		nombre_completo: 'nombre del técnico',
		rut: 'RUT',
		nombre: 'nombre del cliente',
		direccion: 'dirección de instalación',
		nombre_receptor: 'receptor',
		numero_prestamo: 'N° de préstamo',
		motivo: 'motivo'
	};
	const etiquetasFaltantes = (campos: string[], tipo?: string) =>
		campos
			.map((c) =>
				// sc-119: en el trabajador el nombre no es "del técnico"
				tipo === 'TRABAJADOR' && c === 'nombre_completo' ? 'nombre del trabajador' : (ETIQUETAS_CAMPO_UBICACION[c] ?? c)
			)
			.join(', ');

	// sc-119: asignación a trabajador de la empresa (flag 'trabajadores')
	const ESTADO_TRABAJADOR = 'Asignado a trabajador';
	const moduloTrabajadores = $derived($featureFlags?.trabajadores === true);
	let showAsignarTrabajador = $state(false);
	let trabajadoresActivos = $state<Trabajador[]>([]);
	let asignarTrabajadorForm = $state({ id_trabajador: 0, observacion: '' });
	let asignarTrabajadorError = $state('');
	let asignandoTrabajador = $state(false);
	let showRecibirTrabajador = $state(false);
	let recibirTrabajadorForm = $state({ id_bodega_destino: 0, ubicacion_fisica: '', observacion: '' });
	let recibirTrabajadorError = $state('');
	let recibiendoTrabajador = $state(false);

	async function abrirAsignarTrabajador() {
		asignarTrabajadorForm = { id_trabajador: 0, observacion: '' };
		asignarTrabajadorError = '';
		showAsignarTrabajador = true;
		try {
			trabajadoresActivos = await getTrabajadores();
		} catch (err: unknown) {
			asignarTrabajadorError = err instanceof Error ? err.message : 'No se pudieron cargar los trabajadores';
		}
	}

	async function handleAsignarTrabajador() {
		if (!unit) return;
		asignarTrabajadorError = '';
		asignandoTrabajador = true;
		try {
			const r = await asignarEquiposTrabajador(asignarTrabajadorForm.id_trabajador, {
				ids_unidades: [unit.id_unidad],
				observacion: asignarTrabajadorForm.observacion.trim() || undefined
			});
			showAsignarTrabajador = false;
			success = r.message;
			await load();
		} catch (err: unknown) {
			asignarTrabajadorError = err instanceof Error ? err.message : 'Error al asignar el equipo';
		} finally {
			asignandoTrabajador = false;
		}
	}

	async function handleRecibirTrabajador() {
		if (!unit) return;
		recibirTrabajadorError = '';
		recibiendoTrabajador = true;
		try {
			const r = await devolverEquipoTrabajador(unit.id_unidad, {
				id_bodega_destino: recibirTrabajadorForm.id_bodega_destino,
				ubicacion_fisica: recibirTrabajadorForm.ubicacion_fisica.trim() || undefined,
				observacion: recibirTrabajadorForm.observacion.trim() || undefined
			});
			showRecibirTrabajador = false;
			success = r.message;
			await load();
		} catch (err: unknown) {
			recibirTrabajadorError = err instanceof Error ? err.message : 'Error al recibir el equipo';
		} finally {
			recibiendoTrabajador = false;
		}
	}
	let changeError = $state('');
	let changing = $state(false);

	// CU-78: baja definitiva (el técnico de terreno genera una solicitud;
	// ADMIN/ADMIN_BODEGA la aplican directamente)
	let showBaja = $state(false);
	let bajaForm = $state({ motivo: '', descripcion_otro: '' });
	let bajaError = $state('');
	let registrandoBaja = $state(false);
	let showConfirmBaja = $state(false);
	const motivosBaja = MOTIVOS_BAJA;

	// CU-80: cuando el motivo es la donación, la baja continúa con el formulario
	// de la donación en el mismo flujo (paso 2 del modal)
	const MOTIVO_DONACION = 'Donación a institución';
	let pasoDonacion = $state(false);
	let donacionForm = $state({
		nombre_institucion: '',
		rut_institucion: '',
		fecha_donacion: '',
		numero_resolucion: ''
	});
	const hoyISO = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
	// El técnico de terreno solo genera una solicitud: la unidad todavía no queda
	// dada de baja, así que la donación no puede registrarse en ese momento
	const aplicaBajaDirecta = $derived(roles.some((r) => ['ADMIN', 'ADMIN_BODEGA'].includes(r)));
	const requiereDatosDonacion = $derived(bajaForm.motivo === MOTIVO_DONACION && aplicaBajaDirecta);

	// CU-72: registrar resultado de revisión (Operativo / Reparación externa / Baja)
	let showResultado = $state(false);
	let resultadoForm = $state({
		resultado: '' as 'OPERATIVO' | 'REPARACION_EXTERNA' | 'BAJA' | '',
		id_bodega_actual: 0,
		ubicacion_fisica: '',
		nombre_receptor: '',
		fecha_retorno_estimada: '',
		descripcion_falla: '',
		motivo: ''
	});
	let resultadoError = $state('');
	let resultadoGuardando = $state(false);
	// CU-95: aviso de garantía vigente (lo devuelve el backend con 409) al registrar
	// 'Dado de baja' o 'En revisión'; "Continuar sin garantía" reenvía con confirmación
	// explícita y "Cancelar" no envía nada más (Excepción 1)
	let avisoGarantia = $state<{ mensaje: string; continuar: () => void } | null>(null);

	// CU-74: reacondicionar equipo "En revisión" directo a "En bodega" (atajo del resultado Operativo de CU-72)
	let showReacondicionar = $state(false);
	let reacondicionarForm = $state({ id_bodega_destino: 0, ubicacion_fisica: '', observacion: '' });
	let reacondicionarError = $state('');
	let reacondicionando = $state(false);

	// CU-75: enviar equipo "En revisión" a reparación externa (atajo del mismo resultado de CU-72)
	let showReparacionExterna = $state(false);
	let reparacionExternaForm = $state({ nombre_receptor: '', rut_receptor: '', fecha_retorno_estimada: '', descripcion_falla: '' });
	let reparacionExternaError = $state('');
	let enviandoReparacion = $state(false);

	// CU-76: registrar retorno de reparación externa (equipo → "En revisión")
	let showRetorno = $state(false);
	let retornoForm = $state({ resultado: '' as 'REPARADO' | 'NO_REPARADO' | '', observacion: '' });
	let retornoError = $state('');
	let registrandoRetorno = $state(false);

	// CU-18: edición de los datos de la unidad
	let showEdit = $state(false);
	// CU-34: editables: observaciones, ubicación física (solo En bodega) y complementarios
	let editForm = $state({ modelo: '', id_bodega_actual: 0, numero_poste: '', observaciones: '', ubicacion_fisica: '' });
	let editError = $state('');
	let savingEdit = $state(false);

	// Las claves deben coincidir exactamente (tildes incluidas) con el backend
	const estadoBadge: Record<string, string> = {
		'En bodega': 'default', 'Asignado a técnico': 'info', 'Instalado en cliente': 'success',
		'En revisión': 'warning', 'En préstamo externo': 'info', 'Dado de baja': 'danger',
		// sc-119
		'Asignado a trabajador': 'info'
	};

	// CU-33: formato de fechas DD/MM/YYYY
	function fmtFecha(fecha: string | null | undefined): string {
		if (!fecha) return '-';
		// Fecha sin hora (YYYY-MM-DD): se formatea tal cual para no correrla un día por zona horaria.
		const soloFecha = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
		if (soloFecha) return `${soloFecha[3]}/${soloFecha[2]}/${soloFecha[1]}`;
		return new Date(fecha).toLocaleDateString('en-GB', {
			day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Santiago'
		});
	}

	// CU-36/CU-37: fecha y hora DD/MM/YYYY HH:MM:SS, zona America/Santiago
	function fmtFechaHora(fecha: string | null | undefined): string {
		if (!fecha) return '-';
		return new Date(fecha).toLocaleString('en-GB', {
			day: '2-digit', month: '2-digit', year: 'numeric',
			hour: '2-digit', minute: '2-digit', second: '2-digit',
			hour12: false, timeZone: 'America/Santiago'
		}).replace(',', '');
	}

	const diagnosticos = [
		'No enciende', 'Se reinicia continuamente', 'Sin señal óptica',
		'Copla o puerto dañado', 'Falla de configuración', 'Daño físico visible',
		'Causa desconocida', 'Otro'
	];

	type TransitionMap = Record<string, string[]>;
	const transiciones: TransitionMap = {
		'En bodega': ['Asignado a técnico', 'En préstamo externo', 'Dado de baja', 'Asignado a trabajador'],
		'Asignado a técnico': ['Instalado en cliente', 'En bodega', 'En revisión'],
		// sc-119: la asignación se hace con "Asignar a trabajador" (exige el trabajador)
		'Asignado a trabajador': ['En bodega', 'En revisión'],
		'Instalado en cliente': ['En revisión'],
		'En revisión': ['En bodega', 'En préstamo externo', 'Dado de baja'],
		// CU-82: transición ampliada (retorno de préstamo externo a revisión)

		// CU-76: ratificado por el jefe de grupo — retorno de reparación externa
		'En préstamo externo': ['En bodega', 'En revisión'],
		'Dado de baja': []
	};

	// QA 2026-12: el modal ofrece solo las transiciones permitidas desde el estado
	// actual. La baja va por "Registrar baja definitiva", la asignación a técnico por
	// Salidas y la asignación a trabajador por su propio botón.
	const FUERA_DE_CAMBIO_ESTADO = ['Dado de baja', 'Asignado a técnico', 'Asignado a trabajador'];
	const estadosDisponibles = $derived(
		(transiciones[unit?.estado ?? ''] ?? []).filter((e) => !FUERA_DE_CAMBIO_ESTADO.includes(e))
	);
	// El técnico solo cambia el estado de los equipos que tiene asignados (lo valida también el backend)
	const puedeCambiarEstado = $derived(
		puedeEditarUnidad ||
			(unit?.estado === 'Asignado a técnico' && unit?.id_tecnico_asignado === $currentUser?.id_usuario)
	);

	async function load() {
		loading = true;
		error = '';
		const id = Number($page.params.id);
		try {
			const unitData = await getUnit(id);
			unit = unitData;
			const [histData, whData, cierresData] = await Promise.all([
				unitData.numero_serie ? getUnitHistory(unitData.numero_serie).catch(() => null) : null,
				getWarehouses({ activa: true }),
				// CU-69: la vista es informativa; si falla, la ficha se muestra igual
				unitData.numero_serie
					? getCierresReparacion({ numero_serie: unitData.numero_serie }).catch(() => [])
					: []
			]);
			// CU-37: el backend responde { historial_transiciones: [...] }
			const transiciones_hist = (histData as any)?.historial_transiciones ?? [];
			history = transiciones_hist.map((h: any) => ({
				id_historial: h.id_historial,
				estado_anterior: h.estado_anterior,
				estado_nuevo: h.estado_nuevo,
				motivo: h.observacion_motivo,
				fecha_hora: h.fecha_movimiento,
				usuario: h.usuario,
				empresa: h.empresa
			}));
			warehouses = whData;
			cierresReparacion = cierresData;
		} catch (err: unknown) {
			error = err instanceof Error ? err.message : 'Error al cargar unidad';
		} finally {
			loading = false;
		}
	}

	onMount(load);

	function abrirEdicion() {
		if (!unit) return;
		editForm = {
			modelo: unit.modelo ?? '',
			id_bodega_actual: unit.id_bodega_actual ?? 0,
			numero_poste: unit.numero_poste ?? '',
			observaciones: unit.observaciones ?? '',
			ubicacion_fisica: unit.ubicacion_fisica ?? ''
		};
		editError = '';
		showEdit = true;
	}

	async function handleEdit() {
		if (!unit) return;
		editError = '';
		savingEdit = true;
		try {
			const payload: Record<string, unknown> = {};
			if (editForm.modelo.trim()) payload.modelo = editForm.modelo.trim();
			if (editForm.id_bodega_actual) payload.id_bodega_actual = editForm.id_bodega_actual;
			if (editForm.numero_poste.trim()) payload.numero_poste = editForm.numero_poste.trim();
			payload.observaciones = editForm.observaciones.trim();
			// CU-34: la ubicación física solo aplica con la unidad en bodega
			if (unit.estado === 'En bodega') payload.ubicacion_fisica = editForm.ubicacion_fisica.trim();
			await updateUnit(unit.id_unidad, payload);
			showEdit = false;
			success = 'Unidad actualizada correctamente';
			await load();
		} catch (err: unknown) {
			editError = err instanceof Error ? err.message : 'Error al actualizar unidad';
		} finally {
			savingEdit = false;
		}
	}

	// La baja solo se aplica a equipos en bodega o en revisión. Si el equipo está en otro
	// lugar (p. ej. con un técnico), primero se registra su vuelta y luego sigue la baja.
	const ESTADOS_PARA_BAJA = ['En bodega', 'En revisión'];
	let showVueltaAntesDeBaja = $state(false);
	let continuarConBaja = $state(false);

	function iniciarBaja() {
		if (unit && !ESTADOS_PARA_BAJA.includes(unit.estado)) {
			showVueltaAntesDeBaja = true;
			return;
		}
		abrirBaja();
	}

	function volverYSeguirConBaja(estado: EstadoUnidad) {
		showVueltaAntesDeBaja = false;
		continuarConBaja = true;
		changeError = '';
		changeForm = { estado_nuevo: estado, diagnostico: '', motivoPayload: '', observacion: '', ubicacion_fisica: '', id_bodega: 0, simularErrorHistorial: false };
		showChangeState = true;
	}

	function cerrarCambioEstado() {
		showChangeState = false;
		continuarConBaja = false;
	}

	function abrirBaja() {
		bajaForm = { motivo: '', descripcion_otro: '' };
		donacionForm = { nombre_institucion: '', rut_institucion: '', fecha_donacion: hoyISO, numero_resolucion: '' };
		pasoDonacion = false;
		bajaError = '';
		showBaja = true;
	}

	// CU-78 Excepción 3: la descripción es obligatoria (5-200) cuando el motivo es 'Otro'.
	// CU-78 Excepción 2: si el equipo tiene garantía vigente, la confirmación avisa
	// y permite continuar de todas formas o cancelar.
	async function solicitarConfirmacionBaja() {
		bajaError = '';
		if (!bajaForm.motivo) {
			bajaError = 'Debe seleccionar un motivo de baja.';
			return;
		}
		const descripcion = bajaForm.descripcion_otro.trim();
		if (bajaForm.motivo === 'Otro' && (descripcion.length < 5 || descripcion.length > 200)) {
			bajaError = 'Debe ingresar una descripción cuando selecciona Otro.';
			return;
		}

		// CU-80: con motivo de donación, "Continuar" despliega el formulario de la
		// donación; la confirmación llega después de completarlo
		if (requiereDatosDonacion && !pasoDonacion) {
			pasoDonacion = true;
			return;
		}

		// CU-80: la baja es irreversible, así que los datos de la donación se validan
		// contra el backend ANTES de ejecutarla (el dígito verificador del RUT y el
		// resto de reglas solo las conoce el servidor)
		if (pasoDonacion) {
			registrandoBaja = true;
			try {
				await validarDatosDonacion({
					nombre_institucion: donacionForm.nombre_institucion.trim(),
					rut_institucion: donacionForm.rut_institucion.trim(),
					fecha_donacion: donacionForm.fecha_donacion,
					numero_resolucion: donacionForm.numero_resolucion.trim() || undefined
				});
			} catch (err: unknown) {
				bajaError = err instanceof Error ? err.message : 'Los datos de la donación no son válidos.';
				return;
			} finally {
				registrandoBaja = false;
			}
		}

		showConfirmBaja = true;
	}

	async function handleBaja(forzarAvisoGarantia = false) {
		if (!unit) return;
		showConfirmBaja = false;
		registrandoBaja = true;
		try {
			const resultado = await registrarBaja({
				id_unidad: unit.id_unidad,
				motivo: bajaForm.motivo,
				descripcion_otro: bajaForm.motivo === 'Otro' ? bajaForm.descripcion_otro.trim() : undefined,
				// CU-95: el actor eligió "Continuar sin garantía"
				...(forzarAvisoGarantia ? { forzar_aviso_garantia: true } : {})
			});
			// CU-80: con el motivo de donación, la baja continúa registrando la
			// donación del equipo recién dado de baja (el backend exige que ya lo esté)
			let mensajeDonacion = '';
			if (pasoDonacion && resultado?.requiere_aprobacion === false) {
				const donacion = await registrarDonacion({
					nombre_institucion: donacionForm.nombre_institucion.trim(),
					rut_institucion: donacionForm.rut_institucion.trim(),
					fecha_donacion: donacionForm.fecha_donacion,
					numero_resolucion: donacionForm.numero_resolucion.trim() || undefined,
					ids_unidades: [unit.id_unidad]
				});
				mensajeDonacion = ` ${donacion?.message ?? 'Donación registrada.'}`;
			}

			showBaja = false;
			pasoDonacion = false;
			// CU-78: el mensaje distingue la baja aplicada de la solicitud pendiente
			success = (resultado?.message ?? 'Baja definitiva registrada correctamente') + mensajeDonacion;
			await load();
		} catch (err: unknown) {
			// CU-78 Excepción 2 / CU-95: aviso de garantía vigente antes de ejecutar la baja
			if (esAvisoGarantia(err)) {
				avisoGarantia = { mensaje: err.message, continuar: () => handleBaja(true) };
				return;
			}
			const mensaje = err instanceof Error ? err.message : 'Error al registrar la baja definitiva';
			// La baja es irreversible: si falló el registro de la donación hay que
			// avisar que el equipo ya quedó dado de baja
			bajaError = pasoDonacion
				? `${mensaje} Si el equipo ya quedó dado de baja, registre la donación desde Bajas → Donaciones.`
				: mensaje;
			await load();
		} finally {
			registrandoBaja = false;
		}
	}

	async function handleChangeState(forzarAvisoGarantia = false) {
		if (!unit) return;
		changeError = '';
		changing = true;
		try {
			// El backend espera nuevoEstado/diagnostico/descripcionOtro/observacion (CU-35/CU-36/CU-40)
			const payload: Record<string, unknown> = {
				nuevoEstado: changeForm.estado_nuevo
			};
			// QA 2026-12: al volver a bodega se indica a cuál (si no, el equipo quedaba sin bodega)
			if (changeForm.estado_nuevo === 'En bodega') {
				if (!changeForm.id_bodega) {
					changeError = 'Debe seleccionar una bodega de destino para continuar.';
					return;
				}
				payload.id_bodega = Number(changeForm.id_bodega);
			}
			// CU-36: observación opcional registrada en el historial
			if (changeForm.observacion.trim()) payload.observacion = changeForm.observacion.trim();
			// CU-47: ubicación física opcional al ingresar/reingresar a bodega
			if (changeForm.estado_nuevo === 'En bodega') {
				payload.ubicacion_fisica = changeForm.ubicacion_fisica.trim();
			}
			if (changeForm.estado_nuevo === 'En revisión') {
				payload.diagnostico = changeForm.diagnostico;
				if (changeForm.diagnostico === 'Otro') {
					payload.descripcionOtro = changeForm.motivoPayload;
				}
			}
			if (isDev && changeForm.simularErrorHistorial) {
				payload.simularErrorHistorial = true;
			}
			// CU-95: el actor eligió "Continuar sin garantía"
			if (forzarAvisoGarantia) payload.forzar_aviso_garantia = true;
			await changeUnitState(unit.id_unidad, payload);
			showChangeState = false;
			success = 'Estado actualizado correctamente';
			changeForm = { estado_nuevo: '', diagnostico: '', motivoPayload: '', observacion: '', ubicacion_fisica: '', id_bodega: 0, simularErrorHistorial: false };
			const seguirConBaja = continuarConBaja;
			continuarConBaja = false;
			await load();
			if (seguirConBaja) abrirBaja();
		} catch (err: unknown) {
			if (esAvisoGarantia(err)) {
				avisoGarantia = { mensaje: err.message, continuar: () => handleChangeState(true) };
				return;
			}
			changeError = err instanceof Error ? err.message : 'Error al cambiar estado';
		} finally {
			changing = false;
		}
	}

	async function enviarResultadoRevision(forzarAvisoGarantia = false) {
		if (!unit || !resultadoForm.resultado) return;
		resultadoError = '';
		resultadoGuardando = true;
		try {
			const payload: Record<string, unknown> = { resultado: resultadoForm.resultado };
			if (resultadoForm.resultado === 'OPERATIVO') {
				payload.id_bodega_actual = resultadoForm.id_bodega_actual;
				payload.ubicacion_fisica = resultadoForm.ubicacion_fisica.trim();
			} else if (resultadoForm.resultado === 'REPARACION_EXTERNA') {
				payload.nombre_receptor = resultadoForm.nombre_receptor.trim();
				payload.fecha_retorno_estimada = resultadoForm.fecha_retorno_estimada;
				payload.descripcion_falla = resultadoForm.descripcion_falla.trim();
			} else if (resultadoForm.resultado === 'BAJA') {
				payload.motivo = resultadoForm.motivo.trim();
				// CU-72 Excepción 1 / CU-95: el actor eligió "Continuar sin garantía"
				if (forzarAvisoGarantia) payload.forzar_aviso_garantia = true;
			}
			await registrarResultadoRevision(unit.id_unidad, payload);
			showResultado = false;
			success = 'Resultado de revisión registrado correctamente';
			resultadoForm = { resultado: '', id_bodega_actual: 0, ubicacion_fisica: '', nombre_receptor: '', fecha_retorno_estimada: '', descripcion_falla: '', motivo: '' };
			await load();
		} catch (err: unknown) {
			if (esAvisoGarantia(err)) {
				avisoGarantia = { mensaje: err.message, continuar: () => enviarResultadoRevision(true) };
				return;
			}
			resultadoError = err instanceof Error ? err.message : 'Error al registrar el resultado';
		} finally {
			resultadoGuardando = false;
	}
}

function handleSubmitResultado() {
	// E1: si es Baja y el equipo tiene garantía vigente, el backend responde el
	// aviso de CU-95 y se pide confirmación antes de reenviar
	enviarResultadoRevision(false);
}

// CU-74: reacondicionar equipo operativo desde revisión a bodega
async function handleReacondicionar() {
	if (!unit) return;
	// E1: mismo mensaje exacto que el backend, para no dejar avanzar sin bodega
	if (!reacondicionarForm.id_bodega_destino) {
		reacondicionarError = 'Debe seleccionar una bodega de destino para continuar.';
		return;
	}
	reacondicionarError = '';
	reacondicionando = true;
	try {
		const payload: Record<string, unknown> = {
			id_bodega_destino: reacondicionarForm.id_bodega_destino
		};
		if (reacondicionarForm.ubicacion_fisica.trim()) payload.ubicacion_fisica = reacondicionarForm.ubicacion_fisica.trim();
		if (reacondicionarForm.observacion.trim()) payload.observacion = reacondicionarForm.observacion.trim();
		await reacondicionarUnidad(unit.id_unidad, payload);
		showReacondicionar = false;
		success = 'Equipo reacondicionado y enviado a bodega correctamente';
		reacondicionarForm = { id_bodega_destino: 0, ubicacion_fisica: '', observacion: '' };
		await load();
	} catch (err: unknown) {
		reacondicionarError = err instanceof Error ? err.message : 'Error al reacondicionar el equipo';
	} finally {
		reacondicionando = false;
	}
}

// CU-75: enviar equipo "En revisión" a reparación externa
async function handleEnviarReparacionExterna() {
	if (!unit) return;
	reparacionExternaError = '';
	enviandoReparacion = true;
	try {
		const payload: Record<string, unknown> = {
			nombre_receptor: reparacionExternaForm.nombre_receptor.trim(),
			fecha_retorno_estimada: reparacionExternaForm.fecha_retorno_estimada,
			descripcion_falla: reparacionExternaForm.descripcion_falla.trim()
		};
		if (reparacionExternaForm.rut_receptor.trim()) payload.rut_receptor = reparacionExternaForm.rut_receptor.trim();
		await enviarAReparacionExterna(unit.id_unidad, payload);
		showReparacionExterna = false;
		success = 'Equipo enviado a reparación externa correctamente';
		reparacionExternaForm = { nombre_receptor: '', rut_receptor: '', fecha_retorno_estimada: '', descripcion_falla: '' };
		await load();
	} catch (err: unknown) {
		reparacionExternaError = err instanceof Error ? err.message : 'Error al enviar a reparación externa';
	} finally {
		enviandoReparacion = false;
	}
}

// CU-76: registrar retorno de reparación externa
async function handleRegistrarRetorno(forzarAvisoGarantia = false) {
	if (!unit) return;
	// E1: mensaje exacto del CU, no permite confirmar con observación corta
	if (retornoForm.observacion.trim().length < 5) {
		retornoError = 'La observación debe tener al menos 5 caracteres.';
		return;
	}
	retornoError = '';
	registrandoRetorno = true;
	try {
		await registrarRetornoReparacion(unit.id_unidad, {
			resultado: retornoForm.resultado,
			observacion: retornoForm.observacion.trim(),
			// CU-95: el actor eligió "Continuar sin garantía"
			...(forzarAvisoGarantia ? { forzar_aviso_garantia: true } : {})
		});
		showRetorno = false;
		success = 'Retorno de reparación externa registrado correctamente';
		retornoForm = { resultado: '', observacion: '' };
		await load();
	} catch (err: unknown) {
		if (esAvisoGarantia(err)) {
			avisoGarantia = { mensaje: err.message, continuar: () => handleRegistrarRetorno(true) };
			return;
		}
		retornoError = err instanceof Error ? err.message : 'Error al registrar el retorno';
	} finally {
		registrandoRetorno = false;
	}
}

</script>

<div class="max-w-6xl mx-auto">
	<button onclick={() => goto('/unidades')}
		class="flex items-center gap-1.5 text-sm text-muted hover:text-foreground transition-colors mb-4">
		<ArrowLeft class="h-4 w-4" />
		Volver a unidades
	</button>

	{#if loading}
		<div class="bg-white rounded-lg border border-border p-4 sm:p-6 animate-pulse space-y-4">
			<div class="h-6 w-48 bg-surface-alt rounded"></div>
			<div class="h-4 w-full bg-surface-alt rounded"></div>
		</div>
	{:else if !unit}
		<div class="bg-red-50 border border-red-200 text-destructive rounded-md p-4 text-sm">Unidad no encontrada</div>
	{:else}
		{#if error}
			<div class="bg-red-50 border border-red-200 text-destructive rounded-md p-4 text-sm mb-4">{error}</div>
		{/if}
		{#if success}
			<div class="bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-md p-4 text-sm mb-4">{success}</div>
		{/if}

		<div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
			<div class="lg:col-span-2 space-y-6">
				<div class="bg-white rounded-lg border border-border p-4 sm:p-6">
					<div class="flex items-center justify-between mb-4">
						<div>
							<h1 class="text-lg font-semibold text-foreground">{unit.numero_serie}</h1>
							<p class="text-sm text-muted">{unit.tipo_equipo?.nombre} {unit.modelo ? `- ${unit.modelo}` : ''}</p>
						</div>
						<Badge variant={estadoBadge[unit.estado] as 'default' | 'info' | 'success' | 'warning' | 'danger'}>
							{unit.estado}
						</Badge>
					</div>

					<!-- CU-33: ficha de detalle completa de la unidad -->
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
						<div>
							<span class="text-muted">Tipo de equipo:</span>
							<p class="text-foreground font-medium">{unit.tipo_equipo?.nombre || '-'}</p>
						</div>
						<div>
							<span class="text-muted">Dirección MAC:</span>
							<p class="text-foreground font-mono">{unit.mac_address || '-'}</p>
						</div>
						<div>
							<span class="text-muted">Marca:</span>
							<p class="text-foreground">{unit.marca || unit.tipo_equipo?.marca || '-'}</p>
						</div>
						<div>
							<span class="text-muted">Modelo:</span>
							<p class="text-foreground font-medium">{unit.modelo || '-'}</p>
						</div>
						<div>
							<span class="text-muted">Empresa propietaria:</span>
							<p class="text-foreground">{unit.empresa || '-'}</p>
						</div>
						<div>
							<span class="text-muted">Proveedor:</span>
							<p class="text-foreground">{unit.proveedor || '-'}</p>
						</div>
						<div>
							<span class="text-muted">Fecha de adquisición:</span>
							<p class="text-foreground">{fmtFecha(unit.fecha_adquisicion)}</p>
						</div>
						<div>
							<span class="text-muted">Vencimiento de garantía:</span>
							<p class="text-foreground">
								<!-- CU-38 Excepción 1: garantía no calculable -->
								{#if unit.garantia?.no_calculable}
									Garantía no calculable
								{:else}
									{unit.fecha_venc_garantia ? fmtFecha(unit.fecha_venc_garantia) : 'Sin garantía'}
								{/if}
								{#if unit.garantia?.garantia_vigente}
									<!-- CU-39: indicador visual de garantía vigente -->
									<span class="inline-flex items-center gap-1 ml-1 px-2 py-0.5 rounded text-xs font-medium bg-amber-100 text-amber-800">⚠ En garantía</span>
								{/if}
							</p>
						</div>
						{#if unit.estado === 'En bodega'}
							<div>
								<span class="text-muted">Bodega actual:</span>
								<p class="text-foreground">{unit.bodega || (unit.id_bodega_actual ? `ID: ${unit.id_bodega_actual}` : '-')}</p>
							</div>
							<div>
								<span class="text-muted">Ubicación física en bodega:</span>
								<p class="text-foreground">{unit.ubicacion_fisica || '-'}</p>
							</div>
						{:else}
							<!-- CU-33/CU-48: fuera de bodega se indica la ubicación externa según el estado -->
							<div class="col-span-2">
								<span class="text-muted">Ubicación externa:</span>
								{#if unit.ubicacion_externa}
									<div class="text-foreground mt-1 space-y-1">
										{#if unit.ubicacion_externa.tipo === 'TECNICO'}
											<p>
												Técnico: {unit.ubicacion_externa.datos.nombre_completo || 'Sin registrar'}
												· RUT: {unit.ubicacion_externa.datos.rut || 'Sin registrar'}
											</p>
										{:else if unit.ubicacion_externa.tipo === 'TRABAJADOR'}
											<!-- sc-119: trabajador de la empresa que tiene el equipo -->
											<p>
												Trabajador de la empresa:
												{#if unit.ubicacion_externa.datos.id_trabajador && moduloTrabajadores}
													<a href={`/trabajadores/${unit.ubicacion_externa.datos.id_trabajador}`} class="text-primary hover:underline">{unit.ubicacion_externa.datos.nombre_completo || 'Sin registrar'}</a>
												{:else}
													{unit.ubicacion_externa.datos.nombre_completo || 'Sin registrar'}
												{/if}
												· RUT: {unit.ubicacion_externa.datos.rut || 'Sin registrar'}
											</p>
											<p>
												Teléfono: {unit.ubicacion_externa.datos.telefono || 'Sin registrar'}{unit.ubicacion_externa.datos.email ? ` · ${unit.ubicacion_externa.datos.email}` : ''}
											</p>
											{#if unit.ubicacion_externa.datos.direccion}
												<p>Dirección: {unit.ubicacion_externa.datos.direccion}{unit.ubicacion_externa.datos.comuna ? `, ${unit.ubicacion_externa.datos.comuna}` : ''}</p>
											{/if}
										{:else if unit.ubicacion_externa.tipo === 'CLIENTE'}
											<p>
												Cliente: {unit.ubicacion_externa.datos.nombre || 'Sin registrar'}
												{unit.ubicacion_externa.datos.rut ? `(${unit.ubicacion_externa.datos.rut})` : '· RUT: Sin registrar'}
											</p>
											<p>
												Dirección: {unit.ubicacion_externa.datos.direccion || 'Sin registrar'}{unit.ubicacion_externa.datos.comuna ? `, ${unit.ubicacion_externa.datos.comuna}` : ''}
											</p>
											{#if unit.srv}
												<p>Servicio: {unit.srv}</p>
											{/if}
										{:else}
											<p>
												Receptor: {unit.ubicacion_externa.datos.nombre_receptor || 'Sin registrar'}
												{unit.ubicacion_externa.datos.rut_receptor ? `(${unit.ubicacion_externa.datos.rut_receptor})` : ''}
											</p>
											<p>
												Préstamo: {unit.ubicacion_externa.datos.numero_prestamo || 'Sin N° registrado'}
												· Motivo: {unit.ubicacion_externa.datos.motivo || 'Sin registrar'}
											</p>
										{/if}
										<!-- CU-48 Excepción 1: campos del responsable externo sin registrar -->
										{#if unit.ubicacion_externa.campos_faltantes.length > 0}
											<p class="text-xs text-amber-700">
												Campos sin registrar: {etiquetasFaltantes(unit.ubicacion_externa.campos_faltantes, unit.ubicacion_externa.tipo)}
											</p>
										{/if}
									</div>
								{:else}
									<p class="text-foreground">{unit.estado}{unit.estado === 'Instalado en cliente' && unit.id_cliente_instalado ? ` (cliente #${unit.id_cliente_instalado})` : ''}</p>
								{/if}
							</div>
						{/if}
						{#if unit.estado === 'Dado de baja' && unit.motivo_baja}
							<!-- CU-78/CU-79: el motivo de la baja queda visible en la ficha -->
							<div class="col-span-2">
								<span class="text-muted">Motivo de la baja definitiva:</span>
								<p class="text-foreground">{unit.motivo_baja}{unit.motivo_baja_detalle ? `: ${unit.motivo_baja_detalle}` : ''}</p>
							</div>
						{/if}
						<div class="col-span-2">
							<span class="text-muted">Observaciones:</span>
							<p class="text-foreground">{unit.observaciones || '-'}</p>
						</div>
					</div>

					<div class="mt-6 pt-4 border-t border-border flex flex-wrap items-center gap-3">
						<!-- CU-35: disponible si hay transiciones que se hagan desde aquí -->
						{#if puedeCambiarEstado && estadosDisponibles.length}
						<Button onclick={() => {
							changeForm.estado_nuevo = '';
							showChangeState = true;
						}}>
							<RotateCw class="h-4 w-4" />
							Cambiar estado
						</Button>
						{/if}
					<!-- CU-78: baja definitiva; el sistema valida el estado (Excepción 1).
					     Disponible también para el técnico de terreno, que genera una solicitud -->
					{#if unit.estado !== 'Dado de baja'}
						<Button variant="destructive" onclick={iniciarBaja}>
							<Ban class="h-4 w-4" />
							Registrar baja definitiva
						</Button>
					{/if}

						<!-- CU-72: solo disponible cuando la unidad está en revisión -->
						{#if unit.estado === 'En revisión'}
							<Button onclick={() => {
								resultadoForm = { resultado: '', id_bodega_actual: 0, ubicacion_fisica: '', nombre_receptor: '', fecha_retorno_estimada: '', descripcion_falla: '', motivo: '' };
								resultadoError = '';
								showResultado = true;
							}}>
								<ClipboardCheck class="h-4 w-4" />
								Registrar resultado
							</Button>
							<!-- CU-74: atajo directo para el caso Operativo (misma transición que CU-72) -->
							<Button variant="secondary" onclick={() => {
								reacondicionarForm = { id_bodega_destino: 0, ubicacion_fisica: '', observacion: '' };
								reacondicionarError = '';
								showReacondicionar = true;
							}}>
								<PackageCheck class="h-4 w-4" />
								Operativo - enviar a bodega
							</Button>
							<!-- CU-75: atajo directo para el caso Reparación externa (misma transición que CU-72) -->
							<Button variant="secondary" onclick={() => {
								reparacionExternaForm = { nombre_receptor: '', rut_receptor: '', fecha_retorno_estimada: '', descripcion_falla: '' };
								reparacionExternaError = '';
								showReparacionExterna = true;
							}}>
								<Wrench class="h-4 w-4" />
								Enviar a reparación externa
							</Button>
						{/if}
						<!-- sc-119: asignación a trabajador de la empresa (solo con el módulo activo) -->
						{#if moduloTrabajadores && puedeEditarUnidad && unit.estado === 'En bodega'}
							<Button variant="secondary" onclick={abrirAsignarTrabajador}>
								<Contact class="h-4 w-4" />
								Asignar a trabajador
							</Button>
						{/if}
						{#if moduloTrabajadores && puedeEditarUnidad && unit.estado === ESTADO_TRABAJADOR}
							<Button variant="secondary" onclick={() => {
								recibirTrabajadorForm = { id_bodega_destino: 0, ubicacion_fisica: '', observacion: '' };
								recibirTrabajadorError = '';
								showRecibirTrabajador = true;
							}}>
								<PackageCheck class="h-4 w-4" />
								Recibir en bodega
							</Button>
						{/if}
						<!-- CU-76: solo disponible cuando la unidad está en préstamo externo -->
						{#if unit.estado === 'En préstamo externo'}
							<Button variant="secondary" onclick={() => {
								retornoForm = { resultado: '', observacion: '' };
								retornoError = '';
								showRetorno = true;
							}}>
								<PackageOpen class="h-4 w-4" />
								Registrar retorno
							</Button>
						{/if}
					<!-- CU-18: edición de los datos de la unidad -->
					{#if puedeEditarUnidad}
						<Button variant="secondary" onclick={abrirEdicion}>
							<Pencil class="h-4 w-4" />
							Editar datos
						</Button>
					{/if}
					</div>
				</div>

				<div class="bg-white rounded-lg border border-border p-4 sm:p-6">
					<h2 class="text-base font-semibold text-foreground mb-4">Historial de estados</h2>
					{#if history.length === 0}
						<p class="text-sm text-muted">Sin cambios de estado registrados</p>
					{:else}
						<div class="space-y-3">
							{#each history as h}
								<div class="flex items-start gap-3 text-sm pb-3 border-b border-border last:border-0">
									<div class="w-2 h-2 rounded-full mt-1.5 bg-accent shrink-0"></div>
									<div class="flex-1">
										<div class="flex items-center gap-2">
											<Badge variant="default">{h.estado_anterior || '-'}</Badge>
											<span class="text-muted">→</span>
											<Badge variant={estadoBadge[h.estado_nuevo ?? ''] as 'default' | 'info' | 'success' | 'warning' | 'danger' || 'default'}>
												{h.estado_nuevo}
											</Badge>
										</div>
										{#if h.motivo}
											<p class="text-muted mt-1">{h.motivo}</p>
										{/if}
										<!-- CU-36/CU-37: fecha DD/MM/YYYY HH:MM:SS, usuario responsable y empresa -->
										<p class="text-xs text-muted mt-1">
											{fmtFechaHora(h.fecha_hora)}
											{#if h.usuario}· {h.usuario}{/if}
											{#if h.empresa}· {h.empresa}{/if}
										</p>
									</div>
								</div>
							{/each}
						</div>
					{/if}
				</div>
				<!-- CU-69: cierres de trabajo de reparación en los que participó esta unidad -->
				{#if cierresReparacion.length > 0}
					<div class="bg-white rounded-lg border border-border p-4 sm:p-6">
						<h2 class="text-base font-semibold text-foreground mb-4">Cierres de reparación</h2>
						<div class="space-y-4">
							{#each cierresReparacion as cierre}
								<div class="pb-4 border-b border-border last:border-0 last:pb-0">
									<div class="flex items-center gap-2 flex-wrap">
										<Badge variant={cierre.resultado === 'Resuelto' ? 'success' : cierre.resultado === 'Resuelto parcialmente' ? 'warning' : 'danger'}>
											{cierre.resultado}
										</Badge>
										<span class="text-sm text-muted">OT #{cierre.id_ot}</span>
										{#if cierre.codigoTrabajo}
											<!-- CU-70: tipo de trabajo codificado con el que se preparó el cierre -->
											<span class="text-sm text-muted">· {cierre.codigoTrabajo}</span>
										{/if}
										{#if cierre.resueltoRemotamente}
											<Badge variant="info">Resuelta en remoto</Badge>
										{/if}
									</div>
									<dl class="mt-2 space-y-1 text-sm">
										<div>
											<dt class="text-muted inline">Falla reportada:</dt>
											<dd class="inline text-foreground">{cierre.fallaReportada}</dd>
										</div>
										<div>
											<dt class="text-muted inline">Solución aplicada:</dt>
											<dd class="inline text-foreground">{cierre.solucionAplicada}</dd>
										</div>
										{#if cierre.categoriaFalla}
											<div>
												<dt class="text-muted inline">Categoría de falla:</dt>
												<dd class="inline text-foreground">{cierre.categoriaFalla}</dd>
											</div>
										{/if}
									</dl>
									{#each cierre.equiposRetirados ?? [] as equipo}
										<p class="text-xs text-muted mt-1">
											Retirado {equipo.numero_serie} ({equipo.estado_anterior} → {equipo.estado_nuevo})
										</p>
									{/each}
									{#each cierre.equiposInstalados ?? [] as equipo}
										<p class="text-xs text-muted mt-1">
											Instalado en reemplazo {equipo.numero_serie} ({equipo.estado_anterior} → {equipo.estado_nuevo})
										</p>
									{/each}
									{#if (cierre.consumibles ?? []).length > 0}
										<ul class="text-xs text-muted mt-2 space-y-0.5">
											{#each cierre.consumibles ?? [] as consumible}
												<li>
													{consumible.tipo_equipo ?? `Tipo ${consumible.id_tipo_equipo}`}: {consumible.cantidad}
													{consumible.unidad_medida ?? ''}
													{#if consumible.descontado}
														· descontado del inventario del técnico
													{:else}
														· {consumible.detalle ?? 'no descontado'}
													{/if}
												</li>
											{/each}
										</ul>
									{/if}
									<p class="text-xs text-muted mt-2">{fmtFechaHora(cierre.fechaCierre ?? cierre.fechaRegistro)}</p>
								</div>
							{/each}
						</div>
					</div>
				{/if}
			</div>

			<div class="bg-white rounded-lg border border-border p-4 sm:p-6 h-fit">
				<h2 class="text-sm font-semibold text-foreground mb-3">Información adicional</h2>
				<dl class="space-y-2 text-sm">
					<div class="flex justify-between">
						<dt class="text-muted">ID Unidad</dt>
						<dd class="text-foreground font-mono">{unit.id_unidad}</dd>
					</div>
					<div class="flex justify-between">
						<dt class="text-muted">Cliente</dt>
						<dd class="text-foreground">{unit.id_cliente_instalado || '-'}</dd>
					</div>
					<div class="flex justify-between">
						<dt class="text-muted">Caja NAP</dt>
						<dd class="text-foreground">{unit.id_caja_nap || '-'}</dd>
					</div>
				</dl>
			</div>
		</div>
	{/if}
</div>

<!-- CU-78: registro de la baja definitiva del equipo -->
<Modal title={pasoDonacion ? 'Datos de la donación' : 'Registrar baja definitiva'} open={showBaja} onclose={() => (showBaja = false)}>
	<form onsubmit={(e: Event) => { e.preventDefault(); solicitarConfirmacionBaja(); }} class="space-y-4">
		{#if bajaError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{bajaError}</div>
		{/if}
		{#if unit}
			<p class="text-sm text-muted">
				Equipo <strong>{unit.numero_serie}</strong> · Estado actual: <strong>{unit.estado}</strong>
			</p>

			<!-- CU-78: la baja es irreversible -->
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">
				La baja definitiva es irreversible: el equipo quedará en estado [Dado de baja] y no podrá volver a ningún otro estado.
			</div>

			<!-- CU-78 Excepción 2: aviso de garantía vigente -->
			{#if unit.garantia?.garantia_vigente}
				<div class="bg-amber-50 border border-amber-200 text-amber-800 text-sm rounded-md px-3 py-2">
					AVISO: Este equipo tiene garantía vigente hasta {fmtFecha(unit.fecha_venc_garantia)}.
					Considere su devolución al proveedor antes de darlo de baja.
				</div>
			{/if}

			<!-- CU-78: solo el técnico de terreno genera una solicitud de aprobación -->
			{#if !roles.some((r) => ['ADMIN', 'ADMIN_BODEGA'].includes(r))}
				<div class="bg-sky-50 border border-sky-200 text-sky-800 text-sm rounded-md px-3 py-2">
					Su solicitud quedará pendiente de aprobación de un Administrador.
				</div>
			{/if}

			{#if !pasoDonacion}
			<FormField label="Motivo de la baja" name="motivo_baja" required>
				<select id="motivo_baja" required bind:value={bajaForm.motivo}
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
					<option value="">Seleccionar motivo...</option>
					{#each motivosBaja as m}
						<option value={m}>{m}</option>
					{/each}
				</select>
			</FormField>

			<!-- CU-78 Excepción 3: descripción obligatoria (5-200) cuando el motivo es 'Otro' -->
			{#if bajaForm.motivo === 'Otro'}
				<FormField label="Descripción del motivo" name="baja_otro" required
					helper="5-200 caracteres ({bajaForm.descripcion_otro.length}/200)">
					<textarea id="baja_otro" bind:value={bajaForm.descripcion_otro} rows="3" maxlength={200}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
				</FormField>
			{/if}

			{#if requiereDatosDonacion}
				<p class="text-xs text-muted">
					Al continuar se pedirán los datos de la institución receptora para registrar la donación.
				</p>
			{/if}
			{:else}
				<!-- CU-80: datos de la donación del equipo que se está dando de baja -->
				<div class="bg-sky-50 border border-sky-200 text-sky-800 text-sm rounded-md px-3 py-2">
					El equipo {unit.numero_serie} quedará dado de baja con motivo "{MOTIVO_DONACION}" y se
					registrará la donación a la institución indicada.
				</div>

				<FormField label="Institución receptora" name="don_inst" required helper="Entre 3 y 100 caracteres">
					<input id="don_inst" type="text" required bind:value={donacionForm.nombre_institucion} maxlength={100}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
						placeholder="Ej: Fundación Educación Técnica" />
				</FormField>

				<FormField label="RUT de la institución" name="don_rut" required helper="Formato XXXXXXXX-X">
					<input id="don_rut" type="text" required bind:value={donacionForm.rut_institucion} maxlength={12}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
						placeholder="76543210-3" />
				</FormField>

				<!-- CU-80: la fecha de donación no puede ser futura -->
				<FormField label="Fecha de donación" name="don_fecha" required>
					<input id="don_fecha" type="date" required bind:value={donacionForm.fecha_donacion} max={hoyISO}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
				</FormField>

				<FormField label="Número de resolución" name="don_res" helper="Opcional, hasta 30 caracteres alfanuméricos">
					<input id="don_res" type="text" bind:value={donacionForm.numero_resolucion} maxlength={30}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
						placeholder="RES-2026-014" />
				</FormField>
			{/if}
		{/if}

		<div class="flex justify-end gap-3 pt-2">
			{#if pasoDonacion}
				<Button variant="secondary" onclick={() => { pasoDonacion = false; bajaError = ''; }} type="button">Volver</Button>
			{:else}
				<Button variant="secondary" onclick={() => (showBaja = false)} type="button">Cancelar</Button>
			{/if}
			<Button type="submit" loading={registrandoBaja}>
				{pasoDonacion ? 'Registrar baja y donación' : 'Continuar'}
			</Button>
		</div>
	</form>
</Modal>

<!-- CU-78: confirmación fuerte de una operación irreversible; con garantía vigente
     (Excepción 2) el backend responde el aviso unificado de CU-95 -->
<ConfirmDialog
	open={showConfirmBaja}
	title="Confirmar baja definitiva"
	message={pasoDonacion
		? `El equipo ${unit?.numero_serie} quedará dado de baja de forma irreversible y se registrará su donación a ${donacionForm.nombre_institucion.trim()}. ¿Confirma la operación?`
		: `El equipo ${unit?.numero_serie} quedará dado de baja de forma irreversible. ¿Confirma la operación?`}
	confirmlabel={pasoDonacion ? 'Registrar baja y donación' : 'Registrar baja'}
	cancellabel="Cancelar"
	onconfirm={() => handleBaja()}
	oncancel={() => (showConfirmBaja = false)}
/>

<!-- CU-18: edición de datos de la unidad -->
<Modal title="Editar unidad" open={showEdit} onclose={() => (showEdit = false)}>
	<form onsubmit={(e: Event) => { e.preventDefault(); handleEdit(); }} class="space-y-4">
		{#if editError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{editError}</div>
		{/if}

		<FormField label="Modelo" name="ed_mod">
			<input id="ed_mod" type="text" bind:value={editForm.modelo} maxlength={80}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
		</FormField>

		<FormField label="Bodega" name="ed_bod">
			<select id="ed_bod" bind:value={editForm.id_bodega_actual}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
				<option value={0} disabled>Seleccionar...</option>
				{#each warehouses as wh}
					<option value={wh.id_bodega}>{wh.nombre}</option>
				{/each}
			</select>
		</FormField>

		<FormField label="Número de poste" name="ed_poste">
			<input id="ed_poste" type="text" bind:value={editForm.numero_poste} maxlength={30}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
		</FormField>

		<!-- CU-34: ubicación física en bodega (máx. 60, solo en estado En bodega).
		     El límite lo valida el sistema para mostrar el error específico (Excepción 1) -->
		{#if unit?.estado === 'En bodega'}
			<FormField label="Ubicación física en bodega" name="ed_ubi" helper="Máximo 60 caracteres ({editForm.ubicacion_fisica.length}/60)">
				<input id="ed_ubi" type="text" bind:value={editForm.ubicacion_fisica} maxlength={60}
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
					placeholder="Ej: Estante B, fila 3" />
			</FormField>
		{/if}

		<FormField label="Observaciones" name="ed_obs" helper="Máximo 300 caracteres ({editForm.observaciones.length}/300)">
			<textarea id="ed_obs" bind:value={editForm.observaciones} rows="2"
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
		</FormField>

		<div class="flex justify-end gap-3 pt-2">
			<Button variant="secondary" onclick={() => (showEdit = false)} type="button">Cancelar</Button>
			<Button type="submit" loading={savingEdit}>Guardar cambios</Button>
		</div>
	</form>
</Modal>

<!-- Baja de un equipo que no está en bodega ni en revisión: primero se registra su vuelta -->
<Modal title="Primero hay que recuperar el equipo" open={showVueltaAntesDeBaja} onclose={() => (showVueltaAntesDeBaja = false)}>
	{#if unit}
		<div class="space-y-4">
			<p class="text-sm text-foreground">
				El equipo está <strong>{unit.estado}</strong>. Para darlo de baja primero debe volver a bodega o pasar a revisión.
			</p>
			{#if unit.estado === 'En préstamo externo'}
				<p class="text-sm text-muted">Registre el retorno del préstamo o de la reparación y después registre la baja.</p>
				<div class="flex flex-col gap-2">
					<Button onclick={() => goto('/prestamos')}>Ir a Préstamos</Button>
				</div>
			{:else if unit.estado === 'Instalado en cliente'}
				<p class="text-sm text-muted">Registre la devolución desde el cliente: el equipo queda En revisión y ahí se puede dar de baja.</p>
				<div class="flex flex-col gap-2">
					<Button onclick={() => goto('/unidades/devolucion')}>Registrar devolución desde cliente</Button>
				</div>
			{:else if puedeCambiarEstado}
				<p class="text-sm text-muted">Elija qué pasó con el equipo. Al guardar se abre la baja para continuar.</p>
				<div class="flex flex-col gap-2">
					<Button onclick={() => volverYSeguirConBaja('En bodega')}>
						<Warehouse class="h-4 w-4" />
						Devolver a bodega
					</Button>
					<Button variant="secondary" onclick={() => volverYSeguirConBaja('En revisión')}>
						<ClipboardCheck class="h-4 w-4" />
						Enviar a revisión
					</Button>
				</div>
			{:else}
				<p class="text-sm text-muted">Esto lo registra el técnico que tiene el equipo asignado o el encargado de bodega.</p>
			{/if}
		</div>
	{/if}
</Modal>

<Modal title={continuarConBaja ? 'Paso 1 de 2: recuperar el equipo' : 'Cambiar estado'} open={showChangeState} onclose={cerrarCambioEstado}>
	<form onsubmit={(e: Event) => { e.preventDefault(); handleChangeState(); }} class="space-y-4">
		{#if changeError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{changeError}</div>
		{/if}
		{#if unit}
			<p class="text-sm text-muted">Estado actual: <strong>{unit.estado}</strong></p>

			<!-- CU-39: aviso si el equipo tiene garantía vigente -->
			{#if (changeForm.estado_nuevo === 'Dado de baja' || changeForm.estado_nuevo === 'En revisión') && unit.garantia?.garantia_vigente}
				<div class="bg-amber-50 border border-amber-200 text-amber-800 text-sm rounded-md px-3 py-2">
					AVISO: Este equipo tiene garantía vigente hasta {fmtFecha(unit.fecha_venc_garantia)}.
					Considere su devolución al proveedor antes de proceder.
				</div>
			{/if}

			<!-- CU-35: solo las transiciones permitidas desde el estado actual -->
			<FormField label="Nuevo estado" name="nuevo_est" required
				helper={estadosDisponibles.length ? 'La baja se registra con "Registrar baja definitiva" y la asignación a técnico desde Salidas.' : 'Desde este estado no hay cambios disponibles aquí.'}>
				<select id="nuevo_est" required bind:value={changeForm.estado_nuevo}
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
					<option value="">Seleccionar...</option>
					{#each estadosDisponibles as est}
						<option value={est}>{est}</option>
					{/each}
				</select>
			</FormField>

			<!-- CU-47: ubicación física opcional al ingresar/reingresar la unidad a bodega -->
			{#if changeForm.estado_nuevo === 'En bodega'}
				<FormField label="Bodega de destino" name="bod_cambio" required>
					<select id="bod_cambio" required bind:value={changeForm.id_bodega}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
						<option value={0} disabled>Seleccionar...</option>
						{#each warehouses as wh}
							<option value={wh.id_bodega}>{wh.nombre}</option>
						{/each}
					</select>
				</FormField>
				<FormField label="Ubicación física en bodega" name="ubi_cambio"
					helper="Opcional, máximo 60 caracteres ({changeForm.ubicacion_fisica.length}/60)">
					<input id="ubi_cambio" type="text" bind:value={changeForm.ubicacion_fisica} maxlength={60}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
						placeholder="Ej: Estante B, Fila 3" />
				</FormField>
				{#if !changeForm.ubicacion_fisica.trim()}
					<!-- CU-47 Excepción 1: el sistema permite continuar sin ubicación,
					     pero muestra el aviso de trazabilidad sin bloquear -->
					<div class="bg-amber-50 border border-amber-200 text-amber-800 text-sm rounded-md px-3 py-2">
						Se recomienda registrar la ubicación física para facilitar la trazabilidad del equipo.
					</div>
				{/if}
			{/if}

			{#if changeForm.estado_nuevo === 'En revisión'}
				<FormField label="Diagnóstico" name="diag" required>
					<select id="diag" bind:value={changeForm.diagnostico}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
						<option value="">Seleccionar diagnóstico...</option>
						{#each diagnosticos as d}
							<option value={d}>{d}</option>
						{/each}
					</select>
				</FormField>

				{#if changeForm.diagnostico === 'Otro'}
					<!-- CU-40 Excepción 1: la obligatoriedad y el rango (5-200) los valida
					     el sistema para mostrar el mensaje exacto del caso de uso -->
					<FormField label="Descripción del diagnóstico" name="otro_diag" required
						helper="5-200 caracteres ({changeForm.motivoPayload.length}/200)">
						<textarea id="otro_diag" bind:value={changeForm.motivoPayload}
							class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
							rows="3"></textarea>
					</FormField>
				{/if}
			{/if}

			<!-- CU-36: observación opcional registrada en el historial inmutable -->
			<FormField label="Observación" name="obs_cambio" helper="Opcional, máximo 300 caracteres ({changeForm.observacion.length}/300)">
				<textarea id="obs_cambio" bind:value={changeForm.observacion} rows="2"
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
			</FormField>

			{#if isDev}
				<!-- Solo visible en desarrollo para facilitar la prueba de CU-36 Excepción 1 -->
				<label class="flex items-center gap-2 text-sm text-amber-700 cursor-pointer">
					<input type="checkbox" bind:checked={changeForm.simularErrorHistorial} class="text-accent" />
					Simular error al guardar historial (QA)
				</label>
			{/if}
		{/if}

		<div class="flex justify-end gap-3 pt-2">
			<Button variant="secondary" onclick={cerrarCambioEstado} type="button">Cancelar</Button>
			<Button type="submit" loading={changing}>{continuarConBaja ? 'Guardar y seguir con la baja' : 'Cambiar estado'}</Button>
		</div>
	</form>
</Modal>

<!-- CU-72: registrar resultado de la revisión de un equipo en 'En revisión' -->
<Modal title="Registrar resultado de revisión" open={showResultado} onclose={() => (showResultado = false)}>
	<form onsubmit={(e: Event) => { e.preventDefault(); handleSubmitResultado(); }} class="space-y-4">
		{#if resultadoError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{resultadoError}</div>
		{/if}
		{#if unit}
			<p class="text-sm text-muted">
				Diagnóstico registrado en el ingreso a revisión: <strong>{unit.diagnostico_tecnico || 'No registrado'}</strong>
			</p>

			<FormField label="Resultado" name="resultado" required>
				<select id="resultado" required bind:value={resultadoForm.resultado}
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
					<option value="">Seleccionar...</option>
					<option value="OPERATIVO">Operativo</option>
					<option value="REPARACION_EXTERNA">Requiere reparación externa</option>
					<option value="BAJA">Dado de baja</option>
				</select>
			</FormField>

			{#if resultadoForm.resultado === 'OPERATIVO'}
				<FormField label="Bodega de destino" name="res_bod" required>
					<select id="res_bod" required bind:value={resultadoForm.id_bodega_actual}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
						<option value={0} disabled>Seleccionar...</option>
						{#each warehouses as wh}
							<option value={wh.id_bodega}>{wh.nombre}</option>
						{/each}
					</select>
				</FormField>
				<FormField label="Ubicación física en bodega" name="res_ubi"
					helper="Opcional, máximo 60 caracteres ({resultadoForm.ubicacion_fisica.length}/60)">
					<input id="res_ubi" type="text" bind:value={resultadoForm.ubicacion_fisica} maxlength={60}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
				</FormField>
			{/if}

			{#if resultadoForm.resultado === 'REPARACION_EXTERNA'}
				<FormField label="Nombre del receptor" name="res_recep" required
					helper="3-80 caracteres ({resultadoForm.nombre_receptor.length}/80)">
					<input id="res_recep" type="text" required bind:value={resultadoForm.nombre_receptor} maxlength={80}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
				</FormField>
				<FormField label="Fecha estimada de retorno" name="res_fecha" required>
					<input id="res_fecha" type="date" required bind:value={resultadoForm.fecha_retorno_estimada}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
				</FormField>
				<FormField label="Descripción de la falla" name="res_falla" required
					helper="5-300 caracteres ({resultadoForm.descripcion_falla.length}/300)">
					<textarea id="res_falla" required bind:value={resultadoForm.descripcion_falla} rows="3"
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
				</FormField>
			{/if}

			{#if resultadoForm.resultado === 'BAJA'}
				<FormField label="Motivo de baja" name="res_motivo" required
					helper="Máximo 200 caracteres ({resultadoForm.motivo.length}/200)">
					<textarea id="res_motivo" required bind:value={resultadoForm.motivo} maxlength={200} rows="3"
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
				</FormField>
				{#if unit.garantia?.garantia_vigente}
					<div class="bg-amber-50 border border-amber-200 text-amber-800 text-sm rounded-md px-3 py-2">
						Este equipo tiene garantía vigente. Al confirmar, el sistema pedirá una segunda confirmación.
					</div>
				{/if}
			{/if}
		{/if}

		<div class="flex justify-end gap-3 pt-2">
			<Button variant="secondary" onclick={() => (showResultado = false)} type="button">Cancelar</Button>
			<Button type="submit" loading={resultadoGuardando} disabled={!resultadoForm.resultado}>Confirmar</Button>
		</div>
	</form>
</Modal>

<!-- sc-119: asignar a trabajador de la empresa (En bodega → Asignado a trabajador) -->
<Modal title="Asignar a trabajador" open={showAsignarTrabajador} onclose={() => (showAsignarTrabajador = false)}>
	<form onsubmit={(e: Event) => { e.preventDefault(); handleAsignarTrabajador(); }} class="space-y-4">
		{#if asignarTrabajadorError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{asignarTrabajadorError}</div>
		{/if}
		<FormField label="Trabajador" name="asig_trab" required helper="Trabajadores activos de su empresa">
			<select id="asig_trab" bind:value={asignarTrabajadorForm.id_trabajador} required
				class="w-full h-10 px-3 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
				<option value={0} disabled>Seleccionar...</option>
				{#each trabajadoresActivos as t}
					<option value={t.id_trabajador}>{t.nombre_completo} ({t.rut})</option>
				{/each}
			</select>
		</FormField>
		<FormField label="Observación" name="asig_trab_obs" helper="Opcional, máximo 300 caracteres">
			<textarea id="asig_trab_obs" bind:value={asignarTrabajadorForm.observacion} maxlength={300} rows={2}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
		</FormField>
		<div class="flex justify-end gap-2">
			<Button variant="secondary" onclick={() => (showAsignarTrabajador = false)}>Cancelar</Button>
			<Button type="submit" disabled={!asignarTrabajadorForm.id_trabajador || asignandoTrabajador}>
				{asignandoTrabajador ? 'Asignando...' : 'Asignar'}
			</Button>
		</div>
	</form>
</Modal>

<!-- sc-119: recibir en bodega el equipo de un trabajador (Asignado a trabajador → En bodega) -->
<Modal title="Recibir en bodega" open={showRecibirTrabajador} onclose={() => (showRecibirTrabajador = false)}>
	<form onsubmit={(e: Event) => { e.preventDefault(); handleRecibirTrabajador(); }} class="space-y-4">
		{#if recibirTrabajadorError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{recibirTrabajadorError}</div>
		{/if}
		<FormField label="Bodega de destino" name="rec_trab_bodega" required>
			<select id="rec_trab_bodega" bind:value={recibirTrabajadorForm.id_bodega_destino} required
				class="w-full h-10 px-3 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
				<option value={0} disabled>Seleccionar...</option>
				{#each warehouses as w}
					<option value={w.id_bodega}>{w.nombre}</option>
				{/each}
			</select>
		</FormField>
		<FormField label="Ubicación física" name="rec_trab_ubic" helper="Opcional, máximo 60 caracteres">
			<input id="rec_trab_ubic" type="text" maxlength={60} bind:value={recibirTrabajadorForm.ubicacion_fisica}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
		</FormField>
		<FormField label="Observación" name="rec_trab_obs" helper="Opcional, máximo 300 caracteres">
			<textarea id="rec_trab_obs" bind:value={recibirTrabajadorForm.observacion} maxlength={300} rows={2}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
		</FormField>
		<div class="flex justify-end gap-2">
			<Button variant="secondary" onclick={() => (showRecibirTrabajador = false)}>Cancelar</Button>
			<Button type="submit" disabled={!recibirTrabajadorForm.id_bodega_destino || recibiendoTrabajador}>
				{recibiendoTrabajador ? 'Guardando...' : 'Recibir en bodega'}
			</Button>
		</div>
	</form>
</Modal>

<!-- CU-74: reacondicionar equipo operativo desde revisión a bodega -->
<Modal title="Operativo - enviar a bodega" open={showReacondicionar} onclose={() => (showReacondicionar = false)}>
	<form onsubmit={(e: Event) => { e.preventDefault(); handleReacondicionar(); }} class="space-y-4">
		{#if reacondicionarError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{reacondicionarError}</div>
		{/if}
		{#if unit}
			<p class="text-sm text-muted">
				El equipo pasará de <strong>{unit.estado}</strong> a <strong>En bodega</strong>.
			</p>

			<!-- E1: bodega de destino activa y obligatoria; sin "required" nativo para que
			     el envío llegue a handleReacondicionar() y muestre el mensaje exacto del CU -->
			<FormField label="Bodega de destino" name="reac_bod" required>
				<select id="reac_bod" bind:value={reacondicionarForm.id_bodega_destino}
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
					<option value={0} disabled>Seleccionar...</option>
					{#each warehouses as wh}
						<option value={wh.id_bodega}>{wh.nombre}</option>
					{/each}
				</select>
			</FormField>

			<FormField label="Ubicación física en bodega" name="reac_ubi"
				helper="Opcional, máximo 60 caracteres ({reacondicionarForm.ubicacion_fisica.length}/60)">
				<input id="reac_ubi" type="text" bind:value={reacondicionarForm.ubicacion_fisica} maxlength={60}
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
					placeholder="Ej: Estante B, Fila 3" />
			</FormField>

			<FormField label="Observación" name="reac_obs"
				helper="Opcional, máximo 300 caracteres ({reacondicionarForm.observacion.length}/300)">
				<textarea id="reac_obs" bind:value={reacondicionarForm.observacion} maxlength={300} rows="2"
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
			</FormField>
		{/if}

		<div class="flex justify-end gap-3 pt-2">
			<Button variant="secondary" onclick={() => (showReacondicionar = false)} type="button">Cancelar</Button>
			<!-- E1: no se deshabilita por falta de bodega, para que el clic dispare el
			     mensaje exacto en handleReacondicionar() en vez de bloquear el botón -->
			<Button type="submit" loading={reacondicionando} disabled={reacondicionando}>Confirmar</Button>
		</div>
	</form>
</Modal>

<!-- CU-75: enviar equipo "En revisión" a reparación externa -->
<Modal title="Enviar a reparación externa" open={showReparacionExterna} onclose={() => (showReparacionExterna = false)}>
	<form onsubmit={(e: Event) => { e.preventDefault(); handleEnviarReparacionExterna(); }} class="space-y-4">
		{#if reparacionExternaError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{reparacionExternaError}</div>
		{/if}
		{#if unit}
			<p class="text-sm text-muted">
				El equipo pasará de <strong>{unit.estado}</strong> a <strong>En préstamo externo</strong>.
			</p>

			<FormField label="Nombre del receptor" name="rep_recep" required
				helper="3-80 caracteres ({reparacionExternaForm.nombre_receptor.length}/80)">
				<input id="rep_recep" type="text" required minlength={3} bind:value={reparacionExternaForm.nombre_receptor} maxlength={80}
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
			</FormField>

			<FormField label="RUT del receptor" name="rep_rut" helper="Opcional, formato XXXXXXXX-X">
				<input id="rep_rut" type="text" bind:value={reparacionExternaForm.rut_receptor} maxlength={10}
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary font-mono"
					placeholder="12345678-9" />
			</FormField>

			<FormField label="Fecha estimada de retorno" name="rep_fecha" required>
				<input id="rep_fecha" type="date" required bind:value={reparacionExternaForm.fecha_retorno_estimada}
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
			</FormField>

			<FormField label="Descripción de la falla" name="rep_falla" required
				helper="5-300 caracteres ({reparacionExternaForm.descripcion_falla.length}/300)">
				<textarea id="rep_falla" required bind:value={reparacionExternaForm.descripcion_falla} maxlength={300} rows="3"
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
			</FormField>
		{/if}

		<div class="flex justify-end gap-3 pt-2">
			<Button variant="secondary" onclick={() => (showReparacionExterna = false)} type="button">Cancelar</Button>
			<Button type="submit" loading={enviandoReparacion}>Confirmar</Button>
		</div>
	</form>
</Modal>

<!-- CU-76: registrar retorno de reparación externa -->
<Modal title="Registrar retorno" open={showRetorno} onclose={() => (showRetorno = false)}>
	<form onsubmit={(e: Event) => { e.preventDefault(); handleRegistrarRetorno(); }} class="space-y-4">
		{#if retornoError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{retornoError}</div>
		{/if}
		{#if unit}
			<p class="text-sm text-muted">
				El equipo pasará de <strong>{unit.estado}</strong> a <strong>En revisión</strong>.
			</p>

			<FormField label="Resultado del servicio" name="ret_resultado" required>
				<div class="flex gap-4">
					<label class="flex items-center gap-2 text-sm cursor-pointer">
						<input type="radio" name="ret_resultado" required bind:group={retornoForm.resultado} value="REPARADO" class="text-accent" />
						Reparado
					</label>
					<label class="flex items-center gap-2 text-sm cursor-pointer">
						<input type="radio" name="ret_resultado" required bind:group={retornoForm.resultado} value="NO_REPARADO" class="text-accent" />
						No reparado
					</label>
				</div>
			</FormField>

			<!-- E1: sin "minlength" nativo para que el envío llegue a
			     handleRegistrarRetorno() y muestre el mensaje exacto del CU -->
			<FormField label="Observación" name="ret_obs" required
				helper="Mínimo 5, máximo 300 caracteres ({retornoForm.observacion.length}/300)">
				<textarea id="ret_obs" required bind:value={retornoForm.observacion} maxlength={300} rows="3"
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
			</FormField>
		{/if}

		<div class="flex justify-end gap-3 pt-2">
			<Button variant="secondary" onclick={() => (showRetorno = false)} type="button">Cancelar</Button>
			<Button type="submit" loading={registrandoRetorno} disabled={registrandoRetorno}>Confirmar</Button>
		</div>
	</form>
</Modal>

<!-- CU-95 (y CU-72 Excepción 1 / CU-78 Excepción 2): aviso de garantía vigente
     al registrar 'Dado de baja' o 'En revisión'. Cancelar no envía nada (Excepción 1) -->
<ConfirmDialog
	open={avisoGarantia !== null}
	title="Garantía vigente"
	message={avisoGarantia?.mensaje ?? ''}
	confirmlabel="Continuar sin garantía"
	cancellabel="Cancelar"
	variant="destructive"
	onconfirm={() => {
		const continuar = avisoGarantia?.continuar;
		avisoGarantia = null;
		continuar?.();
	}}
	oncancel={() => (avisoGarantia = null)}
/>
