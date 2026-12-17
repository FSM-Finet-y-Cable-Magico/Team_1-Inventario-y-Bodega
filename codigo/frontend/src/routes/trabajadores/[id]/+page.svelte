<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/stores';
	import {
		getTrabajador, getUnits, getWarehouses, getCatalog, getWarehouseStock,
		asignarEquiposTrabajador, devolverEquipoTrabajador,
		asignarConsumibleTrabajador, devolverConsumibleTrabajador
	} from '$lib/api/index';
	import type { TrabajadorDetalle, Bodega, TipoEquipo } from '$lib/types';
	import Button from '$lib/components/Button.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import FormField from '$lib/components/FormField.svelte';
	import Badge from '$lib/components/Badge.svelte';
	import SearchInput from '$lib/components/SearchInput.svelte';
	import { ArrowLeft, Plus, PackageCheck, Undo2 } from '@lucide/svelte';

	// sc-119: asignaciones de un trabajador de la empresa.
	// Equipos: En bodega ⇄ Asignado a trabajador. Consumibles: por cantidad,
	// descuentan / reponen el stock de la bodega elegida.
	let trabajador = $state<TrabajadorDetalle | null>(null);
	let warehouses = $state<Bodega[]>([]);
	let catalogo = $state<TipoEquipo[]>([]);
	let loading = $state(true);
	let error = $state('');
	let success = $state('');

	const idTrabajador = $derived(Number($page.params.id));
	const consumiblesCatalogo = $derived(catalogo.filter((t) => t.requiereSerialNumber === false));

	function fmtFecha(fecha: string | null | undefined): string {
		if (!fecha) return '-';
		// Fecha sin hora (YYYY-MM-DD): se formatea tal cual. Con new Date() se leía como UTC
		// y en Chile mostraba el día anterior (QA 2026-12).
		const soloFecha = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
		if (soloFecha) return `${soloFecha[3]}/${soloFecha[2]}/${soloFecha[1]}`;
		return new Date(fecha).toLocaleDateString('en-GB', {
			day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Santiago'
		});
	}

	async function load() {
		loading = true;
		error = '';
		try {
			const [t, wh, cat] = await Promise.all([
				getTrabajador(idTrabajador),
				getWarehouses({ activa: true }),
				getCatalog({ activo: true }).catch(() => [])
			]);
			trabajador = t;
			warehouses = wh;
			catalogo = cat as TipoEquipo[];
		} catch (err: unknown) {
			error = err instanceof Error ? err.message : 'Error al cargar el trabajador';
		} finally {
			loading = false;
		}
	}

	onMount(load);

	// ------------------------------------------------------- asignar equipos
	let showAsignar = $state(false);
	let unidadesEnBodega = $state<{ id_unidad: number; numero_serie: string; tipo: string | null; bodega: number | null }[]>([]);
	let busquedaUnidad = $state('');
	let seleccion = $state<number[]>([]);
	let asignarObs = $state('');
	let asignarError = $state('');
	let asignando = $state(false);

	const unidadesFiltradas = $derived(
		unidadesEnBodega.filter((u) => {
			const q = busquedaUnidad.trim().toLowerCase();
			return !q || u.numero_serie.toLowerCase().includes(q) || (u.tipo ?? '').toLowerCase().includes(q);
		}).slice(0, 100)
	);

	async function abrirAsignar() {
		seleccion = [];
		asignarObs = '';
		asignarError = '';
		busquedaUnidad = '';
		showAsignar = true;
		try {
			const unidades = await getUnits({ estado: 'En bodega' });
			unidadesEnBodega = unidades
				.filter((u: any) => !u.es_consumible)
				.map((u: any) => ({
					id_unidad: u.id_unidad,
					numero_serie: u.numero_serie,
					tipo: u.tipo_equipo?.nombre ?? null,
					bodega: u.id_bodega_actual ?? null
				}));
		} catch (err: unknown) {
			asignarError = err instanceof Error ? err.message : 'No se pudieron cargar los equipos en bodega';
		}
	}

	function toggleUnidad(id: number) {
		seleccion = seleccion.includes(id) ? seleccion.filter((x) => x !== id) : [...seleccion, id];
	}

	async function asignarEquipos() {
		asignarError = '';
		asignando = true;
		try {
			const r = await asignarEquiposTrabajador(idTrabajador, {
				ids_unidades: seleccion,
				observacion: asignarObs.trim() || undefined
			});
			showAsignar = false;
			success = r.message;
			await load();
		} catch (err: unknown) {
			asignarError = err instanceof Error ? err.message : 'Error al asignar equipos';
		} finally {
			asignando = false;
		}
	}

	// ------------------------------------------------- recibir equipo en bodega
	let devolverTarget = $state<{ id_unidad: number; numero_serie: string } | null>(null);
	let devolverForm = $state({ id_bodega_destino: 0, ubicacion_fisica: '', observacion: '' });
	let devolverError = $state('');
	let devolviendo = $state(false);

	function abrirDevolver(e: { id_unidad: number; numero_serie: string }) {
		devolverTarget = e;
		devolverForm = { id_bodega_destino: 0, ubicacion_fisica: '', observacion: '' };
		devolverError = '';
	}

	async function devolverEquipo() {
		if (!devolverTarget) return;
		devolverError = '';
		devolviendo = true;
		try {
			const r = await devolverEquipoTrabajador(devolverTarget.id_unidad, {
				id_bodega_destino: devolverForm.id_bodega_destino,
				ubicacion_fisica: devolverForm.ubicacion_fisica.trim() || undefined,
				observacion: devolverForm.observacion.trim() || undefined
			});
			devolverTarget = null;
			success = r.message;
			await load();
		} catch (err: unknown) {
			devolverError = err instanceof Error ? err.message : 'Error al recibir el equipo';
		} finally {
			devolviendo = false;
		}
	}

	// --------------------------------------------- consumibles (entregar / devolver)
	let consumibleModo = $state<'entregar' | 'devolver' | null>(null);
	let consumibleForm = $state({ id_bodega: 0, id_tipo_equipo: 0, cantidad: '' as number | '', observacion: '' });
	let saldosBodega = $state<Record<number, { saldo: number; unidad: string | null }>>({});
	let consumibleError = $state('');
	let guardandoConsumible = $state(false);

	function abrirConsumible(modo: 'entregar' | 'devolver', idTipo = 0) {
		consumibleModo = modo;
		consumibleForm = { id_bodega: 0, id_tipo_equipo: idTipo, cantidad: '', observacion: '' };
		saldosBodega = {};
		consumibleError = '';
	}

	async function cambiarBodegaConsumible() {
		saldosBodega = {};
		if (!consumibleForm.id_bodega) return;
		try {
			const stock = await getWarehouseStock(consumibleForm.id_bodega);
			const mapa: Record<number, { saldo: number; unidad: string | null }> = {};
			for (const s of stock as any[]) {
				mapa[s.id_tipo_equipo] = { saldo: Number(s.cantidad_disponible ?? 0), unidad: s.unidad_medida ?? null };
			}
			saldosBodega = mapa;
		} catch {
			saldosBodega = {};
		}
	}

	const saldoTrabajador = $derived(
		trabajador?.consumibles.find((c) => c.id_tipo_equipo === consumibleForm.id_tipo_equipo) ?? null
	);

	async function guardarConsumible() {
		if (!consumibleModo) return;
		consumibleError = '';
		guardandoConsumible = true;
		try {
			const datos = {
				id_bodega: consumibleForm.id_bodega,
				id_tipo_equipo: consumibleForm.id_tipo_equipo,
				cantidad: Number(consumibleForm.cantidad),
				observacion: consumibleForm.observacion.trim() || undefined
			};
			const r = consumibleModo === 'entregar'
				? await asignarConsumibleTrabajador(idTrabajador, datos)
				: await devolverConsumibleTrabajador(idTrabajador, datos);
			consumibleModo = null;
			success = r.message;
			await load();
		} catch (err: unknown) {
			consumibleError = err instanceof Error ? err.message : 'Error al registrar el consumible';
		} finally {
			guardandoConsumible = false;
		}
	}
</script>

<div class="max-w-6xl mx-auto">
	<a href="/trabajadores" class="inline-flex items-center gap-1 text-sm text-muted hover:text-foreground mb-4">
		<ArrowLeft class="h-4 w-4" />
		Volver a trabajadores
	</a>

	{#if error}
		<div class="bg-red-50 border border-red-200 text-destructive rounded-md p-4 text-sm mb-4">{error}</div>
	{/if}
	{#if success}
		<div class="bg-green-50 border border-green-200 text-green-800 rounded-md p-4 text-sm mb-4">{success}</div>
	{/if}

	{#if loading && !trabajador}
		<div class="p-8 text-center text-sm text-muted">Cargando...</div>
	{:else if trabajador}
		<div class="bg-white rounded-lg border border-border p-4 sm:p-6 mb-6">
			<div class="flex items-start justify-between gap-4 mb-4">
				<div>
					<h1 class="text-xl font-bold text-foreground">{trabajador.nombre_completo}</h1>
					<p class="text-sm text-muted font-mono">{trabajador.rut}</p>
				</div>
				<div class="flex gap-2">
					<Badge variant="info">{trabajador.tipo}</Badge>
					<Badge variant={trabajador.activo ? 'success' : 'danger'}>{trabajador.activo ? 'Activo' : 'Inactivo'}</Badge>
				</div>
			</div>
			<div class="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
				<div>
					<span class="text-muted">Dirección:</span>
					<p class="text-foreground">{trabajador.direccion}{trabajador.comuna ? `, ${trabajador.comuna}` : ''}</p>
				</div>
				<div>
					<span class="text-muted">Teléfono:</span>
					<p class="text-foreground">{trabajador.telefono}</p>
				</div>
				<div>
					<span class="text-muted">Correo:</span>
					<p class="text-foreground">{trabajador.email || '-'}</p>
				</div>
			</div>
		</div>

		<!-- Equipos -->
		<div class="bg-white rounded-lg border border-border mb-6">
			<div class="flex items-center justify-between px-6 py-4 border-b border-border">
				<h2 class="font-semibold text-foreground">Equipos asignados ({trabajador.equipos.length})</h2>
				{#if trabajador.activo}
					<Button onclick={abrirAsignar}>
						<Plus class="h-4 w-4" />
						Asignar equipos
					</Button>
				{/if}
			</div>
			{#if trabajador.equipos.length === 0}
				<p class="px-6 py-6 text-sm text-muted">El trabajador no tiene equipos asignados.</p>
			{:else}
				<div class="overflow-x-auto">
					<table class="w-full text-sm">
						<thead>
							<tr class="border-b border-border bg-surface/50">
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">N° de serie</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Tipo</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Modelo</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Asignado el</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Acciones</th>
							</tr>
						</thead>
						<tbody>
							{#each trabajador.equipos as e, i}
								<tr class="border-b border-border {i % 2 === 0 ? 'bg-white' : 'bg-surface/30'}">
									<td class="px-4 py-3 font-mono">
										<a href={`/unidades/${e.id_unidad}`} class="text-primary hover:underline">{e.numero_serie}</a>
									</td>
									<td class="px-4 py-3 text-muted">{e.tipo_equipo ?? '-'}</td>
									<td class="px-4 py-3 text-muted">{e.modelo ?? '-'}</td>
									<td class="px-4 py-3 text-muted">{fmtFecha(e.fecha_asignacion)}</td>
									<td class="px-4 py-3">
										<Button size="sm" variant="secondary" onclick={() => abrirDevolver(e)}>
											<PackageCheck class="h-4 w-4" />
											Recibir en bodega
										</Button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>

		<!-- Consumibles -->
		<div class="bg-white rounded-lg border border-border">
			<div class="flex items-center justify-between px-6 py-4 border-b border-border">
				<h2 class="font-semibold text-foreground">Consumibles en su poder</h2>
				{#if trabajador.activo}
					<Button onclick={() => abrirConsumible('entregar')}>
						<Plus class="h-4 w-4" />
						Entregar consumible
					</Button>
				{/if}
			</div>
			{#if trabajador.consumibles.length === 0}
				<p class="px-6 py-6 text-sm text-muted">El trabajador no tiene consumibles asignados.</p>
			{:else}
				<div class="overflow-x-auto">
					<table class="w-full text-sm">
						<thead>
							<tr class="border-b border-border bg-surface/50">
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Consumible</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Cantidad</th>
								<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Acciones</th>
							</tr>
						</thead>
						<tbody>
							{#each trabajador.consumibles as c, i}
								<tr class="border-b border-border {i % 2 === 0 ? 'bg-white' : 'bg-surface/30'}">
									<td class="px-4 py-3 text-foreground">{c.tipo_equipo}</td>
									<td class="px-4 py-3 text-foreground">{c.cantidad} {c.unidad_medida ?? ''}</td>
									<td class="px-4 py-3">
										<Button size="sm" variant="secondary" onclick={() => abrirConsumible('devolver', c.id_tipo_equipo)}>
											<Undo2 class="h-4 w-4" />
											Devolver a bodega
										</Button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>
	{/if}
</div>

<!-- Asignar equipos (En bodega → Asignado a trabajador) -->
<Modal title="Asignar equipos al trabajador" open={showAsignar} onclose={() => (showAsignar = false)}>
	<div class="space-y-4">
		{#if asignarError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{asignarError}</div>
		{/if}
		<p class="text-sm text-muted">Solo se listan equipos "En bodega". Quedarán en estado "Asignado a trabajador".</p>
		<SearchInput bind:value={busquedaUnidad} placeholder="Buscar por N° de serie o tipo..." />
		<div class="border border-border rounded-md max-h-64 overflow-y-auto divide-y divide-border">
			{#each unidadesFiltradas as u}
				<label class="flex items-center gap-3 px-3 py-2 text-sm cursor-pointer hover:bg-surface-alt/50">
					<input type="checkbox" checked={seleccion.includes(u.id_unidad)} onchange={() => toggleUnidad(u.id_unidad)} />
					<span class="font-mono">{u.numero_serie}</span>
					<span class="text-muted">{u.tipo ?? ''}</span>
					{#if u.bodega}
						<span class="ml-auto text-xs text-muted">{warehouses.find((w) => w.id_bodega === u.bodega)?.nombre ?? ''}</span>
					{/if}
				</label>
			{:else}
				<p class="px-3 py-4 text-sm text-muted">No hay equipos en bodega que coincidan.</p>
			{/each}
		</div>
		<FormField label="Observación" name="asig_obs" helper="Opcional, máximo 300 caracteres">
			<textarea id="asig_obs" bind:value={asignarObs} maxlength={300} rows={2}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
		</FormField>
		<div class="flex justify-end gap-2">
			<Button variant="secondary" onclick={() => (showAsignar = false)}>Cancelar</Button>
			<Button onclick={asignarEquipos} disabled={seleccion.length === 0 || asignando}>
				{asignando ? 'Asignando...' : `Asignar ${seleccion.length} equipo(s)`}
			</Button>
		</div>
	</div>
</Modal>

<!-- Recibir equipo (Asignado a trabajador → En bodega) -->
<Modal title="Recibir equipo en bodega" open={devolverTarget !== null} onclose={() => (devolverTarget = null)}>
	{#if devolverTarget}
		<form onsubmit={(e: Event) => { e.preventDefault(); devolverEquipo(); }} class="space-y-4">
			{#if devolverError}
				<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{devolverError}</div>
			{/if}
			<p class="text-sm text-foreground">Equipo <strong class="font-mono">{devolverTarget.numero_serie}</strong> vuelve a "En bodega".</p>
			<FormField label="Bodega de destino" name="dev_bodega" required>
				<select id="dev_bodega" bind:value={devolverForm.id_bodega_destino} required
					class="w-full h-10 px-3 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
					<option value={0} disabled>Seleccionar...</option>
					{#each warehouses as w}
						<option value={w.id_bodega}>{w.nombre}</option>
					{/each}
				</select>
			</FormField>
			<FormField label="Ubicación física" name="dev_ubic" helper="Opcional, máximo 60 caracteres">
				<input id="dev_ubic" type="text" maxlength={60} bind:value={devolverForm.ubicacion_fisica}
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
			</FormField>
			<FormField label="Observación" name="dev_obs" helper="Opcional, máximo 300 caracteres">
				<textarea id="dev_obs" bind:value={devolverForm.observacion} maxlength={300} rows={2}
					class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
			</FormField>
			<div class="flex justify-end gap-2">
				<Button variant="secondary" onclick={() => (devolverTarget = null)}>Cancelar</Button>
				<Button type="submit" disabled={!devolverForm.id_bodega_destino || devolviendo}>
					{devolviendo ? 'Guardando...' : 'Recibir en bodega'}
				</Button>
			</div>
		</form>
	{/if}
</Modal>

<!-- Entregar / devolver consumible -->
<Modal
	title={consumibleModo === 'devolver' ? 'Devolver consumible a bodega' : 'Entregar consumible'}
	open={consumibleModo !== null}
	onclose={() => (consumibleModo = null)}
>
	<form onsubmit={(e: Event) => { e.preventDefault(); guardarConsumible(); }} class="space-y-4">
		{#if consumibleError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{consumibleError}</div>
		{/if}
		<FormField label={consumibleModo === 'devolver' ? 'Bodega que recibe' : 'Bodega de origen'} name="cons_bodega" required>
			<select id="cons_bodega" bind:value={consumibleForm.id_bodega} onchange={cambiarBodegaConsumible} required
				class="w-full h-10 px-3 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
				<option value={0} disabled>Seleccionar...</option>
				{#each warehouses as w}
					<option value={w.id_bodega}>{w.nombre}</option>
				{/each}
			</select>
		</FormField>
		<FormField
			label="Consumible" name="cons_tipo" required
			helper={consumibleModo === 'devolver'
				? (saldoTrabajador ? `En poder del trabajador: ${saldoTrabajador.cantidad} ${saldoTrabajador.unidad_medida ?? ''}` : 'El trabajador no tiene este consumible')
				: (consumibleForm.id_bodega && consumibleForm.id_tipo_equipo
					? `Disponible en bodega: ${saldosBodega[consumibleForm.id_tipo_equipo]?.saldo ?? 0} ${saldosBodega[consumibleForm.id_tipo_equipo]?.unidad ?? ''}`
					: 'Saldo según bodega seleccionada')}
		>
			<select id="cons_tipo" bind:value={consumibleForm.id_tipo_equipo} required
				class="w-full h-10 px-3 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary bg-white">
				<option value={0} disabled>Seleccionar...</option>
				{#if consumibleModo === 'devolver'}
					{#each trabajador?.consumibles ?? [] as c}
						<option value={c.id_tipo_equipo}>{c.tipo_equipo}{c.unidad_medida ? ` (${c.unidad_medida})` : ''}</option>
					{/each}
				{:else}
					{#each consumiblesCatalogo as t}
						<option value={t.id_tipo_equipo}>{t.nombre}{t.unidadMedida ? ` (${t.unidadMedida})` : ''}</option>
					{/each}
				{/if}
			</select>
		</FormField>
		<FormField label="Cantidad" name="cons_cant" required helper="Mayor a cero, hasta 2 decimales">
			<input id="cons_cant" type="number" min="0.01" step="0.01" required bind:value={consumibleForm.cantidad}
				class="w-full h-10 px-3 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
		</FormField>
		<FormField label="Observación" name="cons_obs" helper="Opcional, máximo 300 caracteres">
			<textarea id="cons_obs" bind:value={consumibleForm.observacion} maxlength={300} rows={2}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
		</FormField>
		<div class="flex justify-end gap-2">
			<Button variant="secondary" onclick={() => (consumibleModo = null)}>Cancelar</Button>
			<Button type="submit" disabled={guardandoConsumible || !consumibleForm.id_bodega || !consumibleForm.id_tipo_equipo}>
				{guardandoConsumible ? 'Guardando...' : consumibleModo === 'devolver' ? 'Devolver' : 'Entregar'}
			</Button>
		</div>
	</form>
</Modal>
