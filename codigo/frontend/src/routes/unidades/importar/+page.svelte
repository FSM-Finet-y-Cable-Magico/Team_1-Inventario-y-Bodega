<script lang="ts">
	import { goto } from '$app/navigation';
	import { userRoles } from '$lib/stores/auth';
	import {
		descargarPlantillaImportacion,
		analizarImportacion,
		validarImportacion,
		confirmarImportacion
	} from '$lib/api/index';
	import type {
		AnalisisImportacion,
		CampoImportacion,
		ItemImportado,
		MapeoImportacion,
		OpcionesImportacion,
		ResolucionesImportacion,
		ValidacionImportacion,
		ValorAResolverImportacion
	} from '$lib/types';
	import Button from '$lib/components/Button.svelte';
	import Badge from '$lib/components/Badge.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import SearchInput from '$lib/components/SearchInput.svelte';
	import Pagination from '$lib/components/Pagination.svelte';
	import { ArrowLeft, Download, Upload } from '@lucide/svelte';

	// sc-120: importación masiva de inventario desde planilla (Excel/CSV).
	// Pasos: 1) subir archivo  2) revisar emparejamiento de columnas  3) vista previa  4) confirmar.
	const puedeImportar = $derived($userRoles.some((r) => ['ADMIN', 'ADMIN_BODEGA'].includes(r)));

	let archivo = $state<File | null>(null);
	let analisis = $state<AnalisisImportacion | null>(null);
	let mapeo = $state<MapeoImportacion>({});
	let opciones = $state<OpcionesImportacion>({ serie_mayusculas: false, serie_rellenar_ceros: false, mac_unificar: false });
	let validacion = $state<ValidacionImportacion | null>(null);
	// sc-158: lo que el usuario eligió para tipos/bodegas que no calzan exacto
	let resoluciones = $state<ResolucionesImportacion>({ tipos: {}, bodegas: {} });
	let resolucionesSinAplicar = $state(false);
	const CATEGORIAS_TIPO = [
		'ONT/ONU',
		'Decodificador',
		'Splitter',
		'Herramienta',
		'Consumible fibra óptica',
		'Consumible conector',
		'Consumible otro',
		'Otro'
	];
	const pendientes = $derived(validacion?.valores_a_resolver.filter((x) => x.error).length ?? 0);

	// sc-158: bodegas que no calzan exacto se confirman de a una en un modal:
	// "No encontramos la bodega X. ¿Se refiere a Y?" → asignar o dejar sin importar.
	// Las que no se parecen a ninguna solo se avisan (esas filas no se importan).
	let colaBodegas = $state<ValorAResolverImportacion[]>([]);
	let bodegasAvisadas = new Set<string>();
	let decisionesEnCola = false;
	const bodegaEnModal = $derived(colaBodegas[0] ?? null);

	function abrirModalBodegas(r: ValidacionImportacion) {
		colaBodegas = r.valores_a_resolver.filter(
			(v) =>
				v.campo === 'bodega' &&
				(v.origen === 'pendiente' || (v.candidatos.length === 0 && !bodegasAvisadas.has(v.valor)))
		);
		for (const v of colaBodegas) if (v.candidatos.length === 0) bodegasAvisadas.add(v.valor);
		decisionesEnCola = false;
	}

	function decidirBodega(v: ValorAResolverImportacion, decision: { accion: 'existente'; id: number } | { accion: 'omitir' } | null) {
		if (decision) {
			resoluciones = { ...resoluciones, bodegas: { ...resoluciones.bodegas, [v.valor]: decision } };
			decisionesEnCola = true;
		}
		colaBodegas = colaBodegas.slice(1);
		// al terminar la cola se vuelve a validar con lo decidido
		if (colaBodegas.length === 0 && decisionesEnCola) validar();
	}
	let soloErrores = $state(false);
	let cargando = $state(false);
	let error = $state('');
	let exito = $state('');
	let mostrarConfirmar = $state(false);

	const filasVisibles = $derived(
		validacion ? validacion.filas.filter((f) => !soloErrores || f.errores.length > 0) : []
	);

	// sc-156: vista del inventario que entró con la importación. Se pagina en el
	// navegador (hasta 2.000 filas) y la tabla vive en un contenedor con scroll
	// propio y encabezado fijo, así no rompe la pantalla con importaciones grandes.
	const POR_PAGINA = 25;
	let importados = $state<ItemImportado[]>([]);
	let buscarImportado = $state('');
	let filtroTipo = $state('');
	let filtroBodega = $state('');
	let paginaImportados = $state(1);

	const tiposImportados = $derived([...new Set(importados.map((i) => i.tipo_equipo))].sort());
	const bodegasImportadas = $derived([...new Set(importados.map((i) => i.bodega))].sort());
	const totalesImportados = $derived({
		unidades: importados.filter((i) => i.clase === 'unidad').length,
		consumibles: importados.filter((i) => i.clase === 'consumible').length,
		cantidad: importados.filter((i) => i.clase === 'consumible').reduce((s, i) => s + i.cantidad, 0)
	});
	const importadosFiltrados = $derived.by(() => {
		const q = buscarImportado.trim().toLowerCase();
		return importados.filter(
			(i) =>
				(!filtroTipo || i.tipo_equipo === filtroTipo) &&
				(!filtroBodega || i.bodega === filtroBodega) &&
				(!q ||
					[i.numero_serie, i.tipo_equipo, i.modelo, i.bodega, i.mac_address]
						.some((v) => v?.toLowerCase().includes(q)))
		);
	});
	const importadosPagina = $derived(
		importadosFiltrados.slice((paginaImportados - 1) * POR_PAGINA, paginaImportados * POR_PAGINA)
	);

	function filtrarImportados(cambio: () => void) {
		cambio();
		paginaImportados = 1;
	}

	function elegirArchivo(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		archivo = input.files?.[0] ?? null;
		analisis = null;
		validacion = null;
		resoluciones = { tipos: {}, bodegas: {} };
		resolucionesSinAplicar = false;
		bodegasAvisadas = new Set();
		colaBodegas = [];
		error = '';
		exito = '';
		importados = [];
	}

	async function descargar(formato: 'csv' | 'xlsx') {
		error = '';
		try {
			await descargarPlantillaImportacion(formato);
		} catch (err) {
			error = err instanceof Error ? err.message : 'No se pudo descargar la plantilla';
		}
	}

	async function analizar() {
		if (!archivo) return;
		cargando = true;
		error = '';
		validacion = null;
		try {
			analisis = await analizarImportacion(archivo);
			mapeo = { ...analisis.mapeo };
			opciones = { ...analisis.opciones };
		} catch (err) {
			error = err instanceof Error ? err.message : 'No se pudo leer la planilla';
		} finally {
			cargando = false;
		}
	}

	// Cualquier cambio en el emparejamiento invalida la vista previa
	function cambiarMapeo(campo: CampoImportacion, columna: string) {
		mapeo = { ...mapeo, [campo]: columna || null };
		validacion = null;
	}

	function cambiarOpciones(cambio: Partial<OpcionesImportacion>) {
		opciones = { ...opciones, ...cambio };
		validacion = null;
	}

	// sc-158: valor del select de un valor a resolver ("e:<id>", "crear" o "")
	function eleccionDe(v: ValorAResolverImportacion): string {
		if (!v.resolucion || v.resolucion.accion === 'omitir') return '';
		return v.resolucion.accion === 'crear' ? 'crear' : `e:${v.resolucion.id}`;
	}

	function elegir(v: ValorAResolverImportacion, eleccion: string) {
		const grupo = v.campo === 'tipo_equipo' ? 'tipos' : 'bodegas';
		const copia = { ...resoluciones[grupo] } as Record<string, unknown>;
		if (eleccion.startsWith('e:')) {
			copia[v.valor] = { accion: 'existente', id: Number(eleccion.slice(2)) };
		} else if (eleccion === 'crear') {
			copia[v.valor] = {
				accion: 'crear',
				nombre: v.resolucion?.accion === 'crear' ? v.resolucion.nombre : v.valor,
				categoria: v.resolucion?.accion === 'crear' ? v.resolucion.categoria : undefined,
				marca: v.resolucion?.accion === 'crear' ? v.resolucion.marca : undefined,
				modelo: v.resolucion?.accion === 'crear' ? v.resolucion.modelo : undefined
			};
		} else {
			delete copia[v.valor];
		}
		resoluciones = { ...resoluciones, [grupo]: copia } as ResolucionesImportacion;
		// refleja la elección en pantalla hasta volver a validar
		const candidato = v.candidatos.find((c) => `e:${c.id}` === eleccion);
		v.resolucion = candidato
			? { accion: 'existente', id: candidato.id, nombre: candidato.nombre }
			: eleccion === 'crear'
				? {
						accion: 'crear',
						nombre: v.valor,
						categoria: '',
						marca: 'Por definir',
						modelo: 'Por definir',
						requiereSerialNumber: null,
						...(v.resolucion?.accion === 'crear' ? v.resolucion : {})
					}
				: null;
		v.origen = 'usuario';
		resolucionesSinAplicar = true;
	}

	function editarTipoNuevo(v: ValorAResolverImportacion, campo: 'nombre' | 'categoria' | 'marca' | 'modelo', valor: string) {
		if (v.resolucion?.accion !== 'crear') return;
		v.resolucion = { ...v.resolucion, [campo]: valor };
		resoluciones = {
			...resoluciones,
			tipos: {
				...resoluciones.tipos,
				[v.valor]: {
					accion: 'crear',
					nombre: v.resolucion.nombre,
					categoria: v.resolucion.categoria || undefined,
					marca: v.resolucion.marca,
					modelo: v.resolucion.modelo
				}
			}
		};
		resolucionesSinAplicar = true;
	}

	function columnaUsadaPorOtro(campo: CampoImportacion, columna: string) {
		return Object.entries(mapeo).some(([c, col]) => c !== campo && col === columna);
	}

	function muestraDe(campo: CampoImportacion): string {
		const columna = mapeo[campo];
		if (!analisis || !columna) return '';
		const i = analisis.columnas.indexOf(columna);
		return analisis.muestra
			.map((f) => f[i])
			.filter((v) => v)
			.slice(0, 2)
			.join(' · ');
	}

	async function validar() {
		if (!archivo) return;
		cargando = true;
		error = '';
		try {
			const r = await validarImportacion(archivo, mapeo, opciones, resoluciones);
			validacion = r.data;
			resolucionesSinAplicar = false;
			abrirModalBodegas(r.data);
			soloErrores = r.data.resumen.con_error > 0;
		} catch (err) {
			validacion = null;
			error = err instanceof Error ? err.message : 'No se pudo validar la planilla';
		} finally {
			cargando = false;
		}
	}

	async function confirmar() {
		mostrarConfirmar = false;
		if (!archivo) return;
		cargando = true;
		error = '';
		try {
			const r = await confirmarImportacion(archivo, mapeo, opciones, resoluciones);
			exito = r.message;
			importados = r.data.importados ?? [];
			buscarImportado = '';
			filtroTipo = '';
			filtroBodega = '';
			paginaImportados = 1;
			analisis = null;
			validacion = null;
			archivo = null;
			resoluciones = { tipos: {}, bodegas: {} };
		} catch (err) {
			error = err instanceof Error ? err.message : 'No se pudo completar la importación';
		} finally {
			cargando = false;
		}
	}
</script>

<div class="max-w-7xl mx-auto">
	<div class="flex flex-wrap items-center justify-between gap-3 mb-6">
		<div class="flex flex-wrap items-center gap-2 sm:gap-3">
			<Button variant="ghost" size="sm" onclick={() => goto('/unidades')}>
				<ArrowLeft class="h-4 w-4" />
			</Button>
			<h1 class="text-xl font-bold text-foreground">Importar inventario desde planilla</h1>
		</div>
		<div class="flex flex-wrap items-center gap-2 sm:gap-3">
			<Button variant="secondary" onclick={() => descargar('xlsx')}>
				<Download class="h-4 w-4" />
				Plantilla Excel
			</Button>
			<Button variant="secondary" onclick={() => descargar('csv')}>
				<Download class="h-4 w-4" />
				Plantilla CSV
			</Button>
		</div>
	</div>

	{#if !puedeImportar}
		<div class="bg-red-50 border border-red-200 text-destructive rounded-md p-4 text-sm mb-4">
			No tiene permisos para importar inventario.
		</div>
	{:else}
		{#if error}
			<div class="bg-red-50 border border-red-200 text-destructive rounded-md p-4 text-sm mb-4">{error}</div>
		{/if}
		{#if exito}
			<div class="bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-md p-4 text-sm mb-4">
				{exito}
				<button class="ml-2 font-medium underline" onclick={() => goto('/unidades')}>Ver unidades</button>
			</div>
		{/if}

		<!-- sc-156: inventario importado -->
		{#if importados.length > 0}
			<div class="bg-white rounded-lg border border-border p-4 mb-4">
				<h2 class="text-base font-semibold text-foreground mb-3">Inventario importado</h2>
				<div class="flex flex-wrap gap-3 text-sm mb-3">
					<Badge>{importados.length} registro(s)</Badge>
					<Badge variant="success">{totalesImportados.unidades} unidad(es) con serie</Badge>
					<Badge variant="info">
						{totalesImportados.consumibles} consumible(s) (+{totalesImportados.cantidad})
					</Badge>
				</div>
				<div class="flex flex-wrap items-center gap-3 mb-3">
					<div class="w-full sm:w-72">
						<SearchInput
							value={buscarImportado}
							placeholder="Buscar serie, modelo, MAC..."
							onsearch={(v: string) => filtrarImportados(() => (buscarImportado = v))}
						/>
					</div>
					<select
						value={filtroTipo}
						onchange={(e) => filtrarImportados(() => (filtroTipo = (e.currentTarget as HTMLSelectElement).value))}
						class="px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white"
					>
						<option value="">Todos los tipos</option>
						{#each tiposImportados as t}<option value={t}>{t}</option>{/each}
					</select>
					<select
						value={filtroBodega}
						onchange={(e) => filtrarImportados(() => (filtroBodega = (e.currentTarget as HTMLSelectElement).value))}
						class="px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white"
					>
						<option value="">Todas las bodegas</option>
						{#each bodegasImportadas as b}<option value={b}>{b}</option>{/each}
					</select>
					{#if importadosFiltrados.length !== importados.length}
						<span class="text-sm text-muted">{importadosFiltrados.length} coincidencia(s)</span>
					{/if}
				</div>

				<div class="overflow-auto max-h-[60vh] border border-border rounded-md">
					<table class="w-full text-sm">
						<thead class="sticky top-0 z-10 bg-surface">
							<tr class="border-b border-border">
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Fila</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Serie / cantidad</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Tipo</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Modelo</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Bodega</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Estado / stock</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Adquisición</th>
								<th class="px-4 py-3"></th>
							</tr>
						</thead>
						<tbody>
							{#each importadosPagina as item, i (item.fila)}
								<tr class="border-b border-border {i % 2 === 0 ? 'bg-white' : 'bg-surface/30'}">
									<td class="px-4 py-3 text-muted">{item.fila}</td>
									<td class="px-4 py-3 font-mono whitespace-nowrap">
										{#if item.clase === 'unidad'}
											{item.numero_serie}
											{#if item.mac_address}<div class="text-xs text-muted">{item.mac_address}</div>{/if}
										{:else}
											+{item.cantidad} {item.unidad_medida ?? ''}
										{/if}
									</td>
									<td class="px-4 py-3 text-foreground whitespace-nowrap">
										{item.tipo_equipo}
										{#if item.tipo_nuevo}<Badge variant="warning">Nuevo en catálogo</Badge>{/if}
									</td>
									<td class="px-4 py-3 text-foreground whitespace-nowrap">{item.modelo ?? '-'}</td>
									<td class="px-4 py-3 text-foreground whitespace-nowrap">{item.bodega}</td>
									<td class="px-4 py-3 whitespace-nowrap">
										{#if item.clase === 'unidad'}
											<Badge variant="success">{item.estado}</Badge>
										{:else}
											<span class="text-foreground">{item.stock_anterior} → {item.stock_resultante}</span>
										{/if}
									</td>
									<td class="px-4 py-3 text-foreground whitespace-nowrap">{item.fecha_adquisicion ?? '-'}</td>
									<td class="px-4 py-3 text-right">
										{#if item.id_unidad}
											<Button variant="ghost" size="sm" onclick={() => goto(`/unidades/${item.id_unidad}`)}>Ver ficha</Button>
										{/if}
									</td>
								</tr>
							{:else}
								<tr><td colspan="8" class="px-4 py-6 text-center text-muted">Sin coincidencias.</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
				<Pagination
					page={paginaImportados}
					total={importadosFiltrados.length}
					limit={POR_PAGINA}
					onpagechange={(p: number) => (paginaImportados = p)}
				/>
			</div>
		{/if}

		<!-- Paso 1: archivo -->
		<div class="bg-white rounded-lg border border-border p-4 mb-4">
			<h2 class="text-base font-semibold text-foreground mb-1">1. Archivo</h2>
			<p class="text-sm text-muted mb-3">
				Excel (.xlsx) o CSV, hasta 2.000 filas y 5 MB. Cada fila es un equipo con número de serie (ingresa
				"En bodega") o un consumible con su <strong>stock total</strong> en la bodega: se suma solo la
				diferencia con el stock actual. Las series que ya existen se omiten, así puede volver a subir la
				planilla actualizada.
			</p>
			<div class="flex flex-wrap items-center gap-3">
				<input
					type="file"
					accept=".xlsx,.csv"
					onchange={elegirArchivo}
					class="w-full sm:w-auto text-sm file:mr-3 file:px-3 file:py-1.5 file:rounded-md file:border file:border-border file:bg-white file:text-sm file:text-foreground"
				/>
				<Button onclick={analizar} disabled={!archivo} loading={cargando && !analisis}>
					<Upload class="h-4 w-4" />
					Leer planilla
				</Button>
			</div>
		</div>

		<!-- Paso 2: emparejamiento de columnas -->
		{#if analisis}
			<div class="bg-white rounded-lg border border-border p-4 mb-4">
				<h2 class="text-base font-semibold text-foreground mb-1">2. Columnas</h2>
				<p class="text-sm text-muted mb-3">
					{analisis.archivo}: {analisis.total_filas} fila(s). Revise a qué columna de su planilla corresponde cada
					dato. Las sugerencias no modifican los valores de la planilla.
				</p>
				{#if analisis.sugerencia.aviso}
					<div class="bg-amber-50 border border-amber-200 text-amber-700 rounded-md p-3 text-sm mb-3">
						{analisis.sugerencia.aviso}
					</div>
				{/if}

				<div class="overflow-x-auto">
					<table class="w-full text-sm">
						<thead>
							<tr class="border-b border-border bg-surface/50">
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Dato del sistema</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Columna de la planilla</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Ejemplo</th>
							</tr>
						</thead>
						<tbody>
							{#each analisis.campos as c, i}
								<tr class="border-b border-border {i % 2 === 0 ? 'bg-white' : 'bg-surface/30'}">
									<td class="px-4 py-3 align-top">
										<div class="font-medium text-foreground">
											{c.etiqueta}{#if c.obligatorio}<span class="text-destructive"> *</span>{/if}
										</div>
										<div class="text-xs text-muted max-w-sm">{c.descripcion}</div>
									</td>
									<td class="px-4 py-3 align-top">
										<div class="flex items-center gap-2">
											<select
												value={mapeo[c.campo] ?? ''}
												onchange={(e) => cambiarMapeo(c.campo, (e.currentTarget as HTMLSelectElement).value)}
												class="px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white"
											>
												<option value="">— Sin asignar —</option>
												{#each analisis.columnas as col}
													<option value={col} disabled={columnaUsadaPorOtro(c.campo, col)}>{col}</option>
												{/each}
											</select>
											{#if mapeo[c.campo] && mapeo[c.campo] === analisis.mapeo[c.campo]}
												{#if analisis.origen_mapeo[c.campo] === 'sugerido'}
													<Badge variant="info">Sugerida</Badge>
												{:else if analisis.origen_mapeo[c.campo] === 'automatico'}
													<Badge>Automática</Badge>
												{/if}
											{/if}
										</div>
									</td>
									<td class="px-4 py-3 align-top text-xs text-muted font-mono">{muestraDe(c.campo)}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>

				<p class="text-sm text-muted mt-4">
					Las fechas se reconocen solas (AAAA-MM-DD, DD/MM/AAAA, DD-MM-AAAA, años de 2 dígitos o fechas de Excel;
					siempre día antes que mes). Marque los ajustes que quiere aplicar a su planilla:
				</p>
				<div class="flex flex-wrap items-center gap-6 mt-2 text-sm">
					<label class="flex items-center gap-2">
						<input
							type="checkbox"
							checked={opciones.serie_mayusculas}
							onchange={(e) => cambiarOpciones({ serie_mayusculas: (e.currentTarget as HTMLInputElement).checked })}
						/>
						<span>Pasar números de serie a mayúsculas</span>
					</label>
					<label class="flex items-center gap-2">
						<input
							type="checkbox"
							checked={opciones.serie_rellenar_ceros}
							onchange={(e) => cambiarOpciones({ serie_rellenar_ceros: (e.currentTarget as HTMLInputElement).checked })}
						/>
						<span>Rellenar series cortas con ceros a la izquierda (X1 → 00X1)</span>
					</label>
					<label class="flex items-center gap-2">
						<input
							type="checkbox"
							checked={opciones.mac_unificar}
							onchange={(e) => cambiarOpciones({ mac_unificar: (e.currentTarget as HTMLInputElement).checked })}
						/>
						<span>Unificar MAC a XX:XX:XX:XX:XX:XX</span>
					</label>
				</div>

				<div class="flex justify-end mt-4">
					<Button onclick={validar} loading={cargando && !!analisis && !validacion}>Validar filas</Button>
				</div>
			</div>
		{/if}

		<!-- Paso 3: vista previa -->
		{#if validacion}
			<div class="bg-white rounded-lg border border-border p-4 mb-4">
				<div class="flex items-center justify-between mb-3">
					<h2 class="text-base font-semibold text-foreground">3. Vista previa</h2>
					<label class="flex items-center gap-2 text-sm">
						<input type="checkbox" bind:checked={soloErrores} />
						<span>Solo filas con errores</span>
					</label>
				</div>
				<div class="flex flex-wrap gap-3 text-sm mb-3">
					<Badge>{validacion.resumen.total} fila(s)</Badge>
					<Badge variant="success">{validacion.resumen.validas} válida(s)</Badge>
					{#if validacion.resumen.con_error > 0}
						<Badge variant="danger">{validacion.resumen.con_error} con errores</Badge>
					{/if}
					{#if validacion.resumen.omitidas > 0}
						<Badge variant="warning">{validacion.resumen.omitidas} se omiten (ya existen, sin cambios o sin bodega)</Badge>
					{/if}
					<Badge variant="info">{validacion.resumen.unidades} unidad(es) con serie</Badge>
					{#if validacion.tipos_nuevos.length > 0}
						<Badge variant="warning">{validacion.tipos_nuevos.length} tipo(s) nuevo(s) en el catálogo</Badge>
					{/if}
					<Badge variant="info">
						{validacion.resumen.consumibles} consumible(s) a sumar (+{validacion.resumen.cantidad_consumibles})
					</Badge>
				</div>
				{#if validacion.resumen.con_error === 0 && !validacion.puede_confirmar}
					<div class="bg-amber-50 border border-amber-200 text-amber-700 rounded-md p-3 text-sm mb-3">
						No hay cambios que importar: las series ya existen y los consumibles no requieren sumar stock.
					</div>
				{/if}
				{#if validacion.resumen.con_error > 0}
					<div class="bg-red-50 border border-red-200 text-destructive rounded-md p-3 text-sm mb-3">
						Corrija las filas con errores (en "Resolver valores" o en su planilla) y vuelva a validar. No se importa nada mientras haya errores.
					</div>
				{/if}

				<!-- sc-158: valores de tipo/bodega que no calzan exacto -->
				{#if validacion.valores_a_resolver.length > 0}
					<div class="border border-border rounded-md p-3 mb-3">
						<div class="flex items-center justify-between mb-1">
							<h3 class="text-sm font-semibold text-foreground">Resolver valores</h3>
							{#if pendientes > 0}
								<Badge variant="danger">{pendientes} por resolver</Badge>
							{/if}
						</div>
						<p class="text-xs text-muted mb-3">
							Estos tipos de equipo y bodegas no calzan exacto con el sistema. Revise a qué corresponde cada uno (se
							aplica a todas sus filas). Las bodegas no se crean desde aquí: si no existen, esas filas no se importan.
						</p>
						<div class="overflow-auto max-h-[50vh]">
							<table class="w-full text-sm">
								<thead class="sticky top-0 z-10 bg-surface">
									<tr class="border-b border-border">
										<th class="text-left px-3 py-2 font-medium text-muted text-xs uppercase tracking-wider">Dato</th>
										<th class="text-left px-3 py-2 font-medium text-muted text-xs uppercase tracking-wider">En la planilla</th>
										<th class="text-left px-3 py-2 font-medium text-muted text-xs uppercase tracking-wider">Corresponde a</th>
									</tr>
								</thead>
								<tbody>
									{#each validacion.valores_a_resolver as v (v.campo + '|' + v.valor)}
										<tr class="border-b border-border align-top">
											<td class="px-3 py-2 text-muted whitespace-nowrap">
												{v.campo === 'tipo_equipo' ? 'Tipo de equipo' : 'Bodega'}
											</td>
											<td class="px-3 py-2">
												<div class="font-mono text-foreground">"{v.valor}"</div>
												<div class="text-xs text-muted">{v.filas} fila(s)</div>
											</td>
											<td class="px-3 py-2">
												{#if v.campo === 'bodega'}
													<div class="flex flex-wrap items-center gap-2">
														{#if v.resolucion?.accion === 'omitir'}
															<span class="text-foreground">No se importan</span>
															<Badge variant="warning">{v.candidatos.length === 0 ? 'No existe' : 'Decidido'}</Badge>
														{:else if v.origen === 'usuario' && v.resolucion?.accion === 'existente'}
															<span class="text-foreground">{v.resolucion.nombre}</span>
															<Badge>Confirmada</Badge>
														{:else}
															<span class="text-muted">Sin confirmar</span>
														{/if}
														{#if v.candidatos.length > 0}
															<Button variant="ghost" size="sm" onclick={() => (colaBodegas = [v])}>
																{v.origen === 'pendiente' ? 'Confirmar' : 'Cambiar'}
															</Button>
														{/if}
													</div>
												{:else}
												<div class="flex flex-wrap items-center gap-2">
													<select
														value={eleccionDe(v)}
														onchange={(e) => elegir(v, (e.currentTarget as HTMLSelectElement).value)}
														class="px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white max-w-xs"
													>
														<option value="">— Elegir —</option>
														{#each v.candidatos as c}
															<option value={`e:${c.id}`}>{c.nombre} ({c.puntaje}% parecido)</option>
														{/each}
														<option value="crear">+ Crear tipo nuevo en el catálogo</option>
													</select>
													{#if v.origen === 'automatica' && v.resolucion}
														<Badge variant="info">Sugerida</Badge>
													{:else if v.origen === 'usuario'}
														<Badge>Elegida</Badge>
													{/if}
												</div>
												{#if v.resolucion?.accion === 'crear'}
													<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2 max-w-xl">
														<label class="text-xs text-muted">
															Nombre
															<input
																value={v.resolucion.nombre}
																onchange={(e) => editarTipoNuevo(v, 'nombre', (e.currentTarget as HTMLInputElement).value)}
																class="w-full px-2 py-1.5 border border-border rounded-md text-sm text-foreground"
															/>
														</label>
														<label class="text-xs text-muted">
															Categoría
															<select
																value={v.resolucion.categoria}
																onchange={(e) => editarTipoNuevo(v, 'categoria', (e.currentTarget as HTMLSelectElement).value)}
																class="w-full px-2 py-1.5 border border-border rounded-md text-sm text-foreground bg-white"
															>
																{#each CATEGORIAS_TIPO as cat}<option value={cat}>{cat}</option>{/each}
															</select>
														</label>
														<label class="text-xs text-muted">
															Marca
															<input
																value={v.resolucion.marca}
																onchange={(e) => editarTipoNuevo(v, 'marca', (e.currentTarget as HTMLInputElement).value)}
																class="w-full px-2 py-1.5 border border-border rounded-md text-sm text-foreground"
															/>
														</label>
														<label class="text-xs text-muted">
															Modelo
															<input
																value={v.resolucion.modelo}
																onchange={(e) => editarTipoNuevo(v, 'modelo', (e.currentTarget as HTMLInputElement).value)}
																class="w-full px-2 py-1.5 border border-border rounded-md text-sm text-foreground"
															/>
														</label>
													</div>
													{#if v.resolucion.requiereSerialNumber !== null}
														<div class="text-xs text-muted mt-1">
															{v.resolucion.requiereSerialNumber
																? 'Con número de serie (las filas traen serie).'
																: 'Consumible por unidad (las filas traen stock, sin serie).'}
														</div>
													{/if}
												{/if}
												{/if}
												{#if v.error}
													<div class="text-xs text-destructive mt-1">{v.error}</div>
												{:else if v.campo === 'bodega' && v.resolucion?.accion === 'omitir' && v.candidatos.length === 0}
													<div class="text-xs text-amber-700 mt-1">
														No existe en su empresa: créela primero en Bodegas o corrija la planilla.
													</div>
												{/if}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
						<div class="flex items-center justify-end gap-3 mt-3">
							{#if resolucionesSinAplicar}
								<span class="text-xs text-amber-700">Hay cambios sin aplicar.</span>
							{/if}
							<Button variant="secondary" onclick={validar} loading={cargando} disabled={!resolucionesSinAplicar}>
								Aplicar y volver a validar
							</Button>
						</div>
					</div>
				{/if}

				<!-- sc-156: alto acotado y encabezado fijo para planillas grandes -->
				<div class="overflow-auto max-h-[60vh] border border-border rounded-md">
					<table class="w-full text-sm">
						<thead class="sticky top-0 z-10 bg-surface">
							<tr class="border-b border-border">
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Fila</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Tipo</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Serie / cantidad</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Bodega</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Resultado</th>
							</tr>
						</thead>
						<tbody>
							{#each filasVisibles as f, i}
								<tr class="border-b border-border {i % 2 === 0 ? 'bg-white' : 'bg-surface/30'}">
									<td class="px-4 py-3 text-muted align-top">{f.fila}</td>
									<td class="px-4 py-3 text-foreground align-top">{f.datos?.tipo_equipo ?? f.valores.tipo_equipo ?? '-'}</td>
									<td class="px-4 py-3 font-mono text-sm align-top">
										{#if f.datos?.clase === 'consumible'}
											+{f.datos.cantidad} {f.datos.unidad_medida ?? ''}
											<div class="text-xs text-muted font-sans">
												{f.datos.stock_actual} → {f.datos.stock_total}
											</div>
										{:else}
											{f.datos?.numero_serie ?? f.valores.numero_serie ?? '-'}
										{/if}
									</td>
									<td class="px-4 py-3 text-foreground align-top">{f.datos?.bodega ?? f.valores.bodega ?? '-'}</td>
									<td class="px-4 py-3 align-top">
										{#if f.omitida}
											<Badge variant="warning">Se omite</Badge>
										{:else if f.errores.length === 0}
											<Badge variant="success">Nuevo</Badge>
										{:else}
											<ul class="text-xs text-destructive list-disc pl-4 space-y-0.5">
												{#each f.errores as e}<li>{e}</li>{/each}
											</ul>
										{/if}
										{#each f.advertencias as a}
											<div class="text-xs text-amber-700 mt-1">{a}</div>
										{/each}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>

				<div class="flex justify-end mt-4">
					<Button
						onclick={() => (mostrarConfirmar = true)}
						disabled={!validacion.puede_confirmar || resolucionesSinAplicar}
						loading={cargando}
					>
						Confirmar importación
					</Button>
				</div>
			</div>
		{/if}
	{/if}
</div>

<ConfirmDialog
	open={mostrarConfirmar}
	title="Confirmar importación"
	message={validacion
		? `Se registrarán ${validacion.resumen.unidades} unidad(es) y ${validacion.resumen.consumibles} línea(s) de consumibles${validacion.tipos_nuevos.length > 0 ? `, y se crearán ${validacion.tipos_nuevos.length} tipo(s) de equipo nuevo(s) en el catálogo (${validacion.tipos_nuevos.map((t) => t.nombre).join(', ')})` : ''}${validacion.resumen.omitidas > 0 ? ` (${validacion.resumen.omitidas} fila(s) no se importan: ya existen, sin cambios o sin bodega)` : ''}. Se guarda todo o nada. ¿Continuar?`
		: ''}
	confirmlabel="Importar"
	cancellabel="Cancelar"
	variant="primary"
	onconfirm={confirmar}
	oncancel={() => (mostrarConfirmar = false)}
/>

<!-- sc-158: confirmación de bodegas que no calzan exacto -->
<Modal title="Bodega no encontrada" open={!!bodegaEnModal} onclose={() => decidirBodega(bodegaEnModal!, null)}>
	{#if bodegaEnModal}
		<p class="text-sm text-foreground mb-1">
			No encontramos la bodega <strong>"{bodegaEnModal.valor}"</strong>
			({bodegaEnModal.filas} fila{bodegaEnModal.filas === 1 ? '' : 's'}).
		</p>
		{#if bodegaEnModal.candidatos.length === 0}
			<p class="text-sm text-muted mb-4">
				No hay ninguna bodega parecida en su empresa, así que esas filas <strong>no se importarán</strong>. Créela
				primero en Bodegas o corrija la planilla; el resto de la planilla sí se puede importar.
			</p>
			<div class="flex justify-end">
				<Button onclick={() => decidirBodega(bodegaEnModal!, null)}>Entendido</Button>
			</div>
		{:else}
			<p class="text-sm text-muted mb-4">
				{bodegaEnModal.candidatos.length === 1 ? '¿Se refiere a esta bodega?' : '¿Se refiere a alguna de estas bodegas?'}
			</p>
			<div class="flex flex-col gap-2 mb-4">
				{#each bodegaEnModal.candidatos as c}
					<Button
						variant="secondary"
						onclick={() => decidirBodega(bodegaEnModal!, { accion: 'existente', id: c.id })}
					>
						Sí, asignar a "{c.nombre}" ({c.puntaje}% parecido)
					</Button>
				{/each}
			</div>
			<div class="flex justify-end">
				<Button variant="ghost" onclick={() => decidirBodega(bodegaEnModal!, { accion: 'omitir' })}>
					No, dejar esas filas sin importar
				</Button>
			</div>
		{/if}
	{/if}
</Modal>
