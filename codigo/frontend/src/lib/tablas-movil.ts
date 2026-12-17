// En celular cada fila de una tabla se muestra como tarjeta (estilos en app.css).
// Esta acción copia el título de cada columna a sus celdas para usarlo de etiqueta,
// así las páginas siguen escribiendo tablas normales.
export function tablasMovil(nodo: HTMLElement) {
	let pendiente = 0;

	function etiquetar() {
		pendiente = 0;
		for (const tabla of nodo.querySelectorAll('table')) {
			const cabecera = tabla.tHead?.rows[tabla.tHead.rows.length - 1];
			if (!cabecera) continue;
			const titulos = [...cabecera.cells].map((c) => c.textContent?.trim() ?? '');
			for (const cuerpo of [...tabla.tBodies, ...(tabla.tFoot ? [tabla.tFoot] : [])]) {
				for (const fila of cuerpo.rows) {
					let columna = 0;
					for (const celda of fila.cells) {
						celda.dataset.etiqueta = celda.colSpan > 1 ? '' : (titulos[columna] ?? '');
						columna += celda.colSpan;
					}
				}
			}
		}
	}

	const observador = new MutationObserver(() => {
		pendiente ||= requestAnimationFrame(etiquetar);
	});
	observador.observe(nodo, { childList: true, subtree: true });
	etiquetar();

	return {
		destroy() {
			observador.disconnect();
			cancelAnimationFrame(pendiente);
		}
	};
}
