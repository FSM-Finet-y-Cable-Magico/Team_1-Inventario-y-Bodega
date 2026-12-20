import { abrirSesionEscaneo, cerrarSesionEscaneo, getLecturasEscaneo } from '$lib/api/index';
import type { LecturaEscaneo } from '$lib/api/index';

// Abre una sesión de escaneo mientras un formulario del escritorio está abierto
// y entrega cada lectura que llega desde el celular con la misma cuenta.
export interface SesionEscritorio {
	cerrar: () => void;
}

export function iniciarSesionEscritorio(
	opciones: {
		contexto: 'unidad' | 'recepcion';
		etiqueta: string;
		campos?: ('serie' | 'mac')[];
	},
	alLeer: (lectura: LecturaEscaneo) => void,
	alCambiarEstado?: (estado: 'activa' | 'sin-conexion' | 'cerrada') => void
): SesionEscritorio {
	let id: string | null = null;
	let ultima = 0;
	let cerrada = false;
	let timer: ReturnType<typeof setTimeout> | null = null;

	const programar = (ms: number) => {
		if (!cerrada) timer = setTimeout(consultar, ms);
	};

	async function abrir() {
		try {
			const s = await abrirSesionEscaneo(opciones);
			if (cerrada) {
				cerrarSesionEscaneo(s.id_sesion).catch(() => {});
				return;
			}
			id = s.id_sesion;
			ultima = 0;
			alCambiarEstado?.('activa');
			programar(1500);
		} catch {
			alCambiarEstado?.('sin-conexion');
			programar(5000);
		}
	}

	async function consultar() {
		if (cerrada) return;
		if (!id) return abrir();
		try {
			const r = await getLecturasEscaneo(id, ultima);
			for (const l of r.nuevas) {
				ultima = Math.max(ultima, l.n);
				alLeer(l);
			}
			if (r.nuevas.length && typeof window !== 'undefined') {
				// Escanear desde el celular cuenta como actividad (CU-11)
				window.dispatchEvent(new Event('actividad-usuario'));
			}
			alCambiarEstado?.('activa');
			programar(document.hidden ? 4000 : 1500);
		} catch (e) {
			// 404: la sesión venció; se abre otra
			if ((e as { status?: number })?.status === 404) id = null;
			alCambiarEstado?.('sin-conexion');
			programar(4000);
		}
	}

	abrir();
	return {
		cerrar: () => {
			cerrada = true;
			if (timer) clearTimeout(timer);
			if (id) cerrarSesionEscaneo(id).catch(() => {});
			alCambiarEstado?.('cerrada');
		}
	};
}
