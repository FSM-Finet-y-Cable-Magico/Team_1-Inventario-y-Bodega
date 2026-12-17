<script lang="ts">
	// Producción 2026-12 · reportes de gestión pedidos por la empresa:
	// compras y gasto, enviado a terreno vs instalado, bajas valorizadas y consumo valorizado.
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		getReporteGestion,
		descargarReporteGestion,
		getCatalog,
		getProveedores,
		getUsers,
		type TipoReporteGestion
	} from '$lib/api/index';
	import type { TipoEquipo } from '$lib/types';
	import Button from '$lib/components/Button.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import { fmtCLP, fmtNumero } from '$lib/utils/formato';
	import { ArrowLeft, Filter, FileSpreadsheet, FileDown, RotateCw } from '@lucide/svelte';

	const pestanas: { id: TipoReporteGestion; nombre: string; descripcion: string }[] = [
		{ id: 'compras', nombre: 'Compras y gasto', descripcion: 'Lo recibido por órdenes de ingreso y su valor (CLP neto).' },
		{ id: 'terreno', nombre: 'Enviado vs instalado', descripcion: 'De lo que salió a técnicos: cuánto se instaló o usó, cuánto volvió y cuánto siguen teniendo.' },
		{ id: 'bajas', nombre: 'Bajas valorizadas', descripcion: 'Equipos dados de baja en el período y su valor de compra.' },
		{ id: 'consumo-valorizado', nombre: 'Consumo valorizado', descripcion: 'Consumibles usados en cierres de OT, valorizados al costo promedio de compra.' }
	];
	const MOTIVOS = ['Robo confirmado', 'Falla irreparable', 'Obsolescencia', 'Donación a institución', 'Otro'];

	const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
	const anioActual = Number(hoy.slice(0, 4));
	const anios = Array.from({ length: 6 }, (_, i) => anioActual - i);

	let activa = $state<TipoReporteGestion>('compras');
	let filtros = $state({
		anio: String(anioActual),
		fecha_desde: `${anioActual}-01-01`,
		fecha_hasta: hoy,
		id_tipo_equipo: '',
		id_proveedor: '',
		id_tecnico: '',
		motivo: ''
	});
	let datos = $state<any>(null);
	let cargando = $state(false);
	let error = $state('');
	let exportando = $state<'' | 'excel' | 'pdf'>('');

	let tipos = $state<TipoEquipo[]>([]);
	let proveedores = $state<{ id_proveedor: number; nombre_comercial: string }[]>([]);
	let tecnicos = $state<{ id_usuario: number; nombre_completo: string }[]>([]);

	function parametros(): Record<string, string | undefined> {
		const f = filtros;
		const comunes = { id_tipo_equipo: f.id_tipo_equipo || undefined };
		if (activa === 'compras') return { ...comunes, anio: f.anio, id_proveedor: f.id_proveedor || undefined };
		const rango = { fecha_desde: f.fecha_desde, fecha_hasta: f.fecha_hasta };
		if (activa === 'bajas') return { ...comunes, ...rango, motivo: f.motivo || undefined };
		return { ...comunes, ...rango, id_tecnico: f.id_tecnico || undefined };
	}

	async function cargar() {
		cargando = true;
		error = '';
		try {
			datos = await getReporteGestion(activa, parametros());
		} catch (err: unknown) {
			datos = null;
			error = err instanceof Error ? err.message : 'No se pudo generar el reporte.';
		} finally {
			cargando = false;
		}
	}

	async function exportar(formato: 'excel' | 'pdf') {
		exportando = formato;
		error = '';
		try {
			await descargarReporteGestion(activa, formato, parametros());
		} catch (err: unknown) {
			error = err instanceof Error ? err.message : 'No se pudo exportar el reporte.';
		} finally {
			exportando = '';
		}
	}

	function cambiar(id: TipoReporteGestion) {
		activa = id;
		datos = null;
		cargar();
	}

	onMount(async () => {
		cargar();
		const [t, p, u] = await Promise.allSettled([
			getCatalog(),
			getProveedores(),
			getUsers({ activo: true, rol: 'TECNICO_TERRENO' })
		]);
		if (t.status === 'fulfilled') tipos = t.value;
		if (p.status === 'fulfilled') proveedores = p.value as any;
		if (u.status === 'fulfilled') tecnicos = u.value as any;
	});

	const maxMes = $derived(Math.max(1, ...((datos?.por_mes ?? []) as { total: number }[]).map((m) => m.total)));
	const variacion = $derived.by(() => {
		const r = datos?.resumen;
		if (activa !== 'compras' || !r || !r.total_anio_anterior) return null;
		return Math.round(((r.total - r.total_anio_anterior) / r.total_anio_anterior) * 100);
	});
	const pestana = $derived(pestanas.find((p) => p.id === activa)!);
	const campo = 'w-full px-3 py-2 border border-border rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary';
</script>

<div class="space-y-5">
	<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
		<div class="flex items-center gap-3">
			<button type="button" onclick={() => goto('/reportes')} class="p-2 rounded-md hover:bg-surface-alt text-muted" aria-label="Volver a reportes">
				<ArrowLeft class="h-5 w-5" />
			</button>
			<div>
				<p class="text-sm font-medium text-accent">Reportes</p>
				<h1 class="text-xl font-bold text-foreground">Gestión y costos</h1>
			</div>
		</div>
		<div class="flex flex-wrap gap-2">
			<Button variant="secondary" onclick={cargar} disabled={cargando}><RotateCw class="h-4 w-4" />Actualizar</Button>
			<Button variant="secondary" onclick={() => exportar('excel')} loading={exportando === 'excel'}><FileSpreadsheet class="h-4 w-4" />Excel</Button>
			<Button variant="secondary" onclick={() => exportar('pdf')} loading={exportando === 'pdf'}><FileDown class="h-4 w-4" />PDF</Button>
		</div>
	</div>

	<div class="flex max-w-full overflow-x-auto rounded-lg border border-border bg-white p-1">
		{#each pestanas as p}
			<button type="button" onclick={() => cambiar(p.id)}
				class="px-4 py-2 text-sm font-medium rounded-md whitespace-nowrap shrink-0 transition-colors {activa === p.id ? 'bg-surface-alt text-foreground' : 'text-muted hover:text-foreground'}">
				{p.nombre}
			</button>
		{/each}
	</div>

	<p class="text-sm text-muted">{pestana.descripcion}</p>

	<div class="bg-white rounded-lg border border-border p-4">
		<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
			{#if activa === 'compras'}
				<div>
					<label for="g-anio" class="block text-xs font-medium text-muted mb-1">Año</label>
					<select id="g-anio" bind:value={filtros.anio} class={campo}>
						{#each anios as a}<option value={String(a)}>{a}</option>{/each}
					</select>
				</div>
				<div>
					<label for="g-prov" class="block text-xs font-medium text-muted mb-1">Proveedor</label>
					<select id="g-prov" bind:value={filtros.id_proveedor} class={campo}>
						<option value="">Todos</option>
						{#each proveedores as p}<option value={String(p.id_proveedor)}>{p.nombre_comercial}</option>{/each}
					</select>
				</div>
			{:else}
				<div>
					<label for="g-desde" class="block text-xs font-medium text-muted mb-1">Desde</label>
					<input id="g-desde" type="date" bind:value={filtros.fecha_desde} max={filtros.fecha_hasta} class={campo} />
				</div>
				<div>
					<label for="g-hasta" class="block text-xs font-medium text-muted mb-1">Hasta</label>
					<input id="g-hasta" type="date" bind:value={filtros.fecha_hasta} min={filtros.fecha_desde} max={hoy} class={campo} />
				</div>
			{/if}
			{#if activa === 'terreno' || activa === 'consumo-valorizado'}
				<div>
					<label for="g-tec" class="block text-xs font-medium text-muted mb-1">Técnico</label>
					<select id="g-tec" bind:value={filtros.id_tecnico} class={campo}>
						<option value="">Todos</option>
						{#each tecnicos as t}<option value={String(t.id_usuario)}>{t.nombre_completo}</option>{/each}
					</select>
				</div>
			{/if}
			{#if activa === 'bajas'}
				<div>
					<label for="g-motivo" class="block text-xs font-medium text-muted mb-1">Motivo</label>
					<select id="g-motivo" bind:value={filtros.motivo} class={campo}>
						<option value="">Todos</option>
						{#each MOTIVOS as m}<option value={m}>{m}</option>{/each}
					</select>
				</div>
			{/if}
			<div>
				<label for="g-tipo" class="block text-xs font-medium text-muted mb-1">Tipo de equipo</label>
				<select id="g-tipo" bind:value={filtros.id_tipo_equipo} class={campo}>
					<option value="">Todos</option>
					{#each tipos as t}<option value={String(t.id_tipo_equipo)}>{t.nombre}</option>{/each}
				</select>
			</div>
			<div>
				<Button onclick={cargar} loading={cargando}><Filter class="h-4 w-4" />Generar</Button>
			</div>
		</div>
	</div>

	{#if error}
		<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{error}</div>
	{/if}

	{#if datos}
		<!-- Resumen -->
		<div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
			{#if activa === 'compras'}
				<div class="bg-white rounded-lg border border-border p-4"><p class="text-xs text-muted">Gasto {datos.resumen.anio}</p><p class="text-2xl font-bold text-foreground mt-1">{fmtCLP(datos.resumen.total)}</p></div>
				<div class="bg-white rounded-lg border border-border p-4"><p class="text-xs text-muted">Unidades compradas</p><p class="text-2xl font-bold text-foreground mt-1">{fmtNumero(datos.resumen.cantidad)}</p></div>
				<div class="bg-white rounded-lg border border-border p-4"><p class="text-xs text-muted">Año anterior</p><p class="text-2xl font-bold text-foreground mt-1">{fmtCLP(datos.resumen.total_anio_anterior)}</p>{#if variacion !== null}<p class="text-xs mt-1 {variacion > 0 ? 'text-destructive' : 'text-green-700'}">{variacion > 0 ? '+' : ''}{variacion}% vs año anterior</p>{/if}</div>
				<div class="bg-white rounded-lg border border-border p-4"><p class="text-xs text-muted">Unidades sin valor informado</p><p class="text-2xl font-bold text-foreground mt-1">{fmtNumero(datos.resumen.cantidad_sin_valor)}</p></div>
			{:else if activa === 'terreno'}
				<div class="bg-white rounded-lg border border-border p-4"><p class="text-xs text-muted">Equipos enviados</p><p class="text-2xl font-bold text-foreground mt-1">{datos.resumen.equipos_enviados}</p></div>
				<div class="bg-white rounded-lg border border-border p-4"><p class="text-xs text-muted">Equipos instalados</p><p class="text-2xl font-bold text-foreground mt-1">{datos.resumen.equipos_instalados}</p></div>
				<div class="bg-white rounded-lg border border-border p-4"><p class="text-xs text-muted">Aún en poder de técnicos</p><p class="text-2xl font-bold text-foreground mt-1">{datos.resumen.equipos_en_poder}</p></div>
				<div class="bg-white rounded-lg border border-border p-4"><p class="text-xs text-muted">% de uso de equipos</p><p class="text-2xl font-bold text-foreground mt-1">{datos.resumen.equipos_enviados ? Math.round((datos.resumen.equipos_instalados / datos.resumen.equipos_enviados) * 100) : 0}%</p></div>
			{:else if activa === 'bajas'}
				<div class="bg-white rounded-lg border border-border p-4"><p class="text-xs text-muted">Equipos dados de baja</p><p class="text-2xl font-bold text-foreground mt-1">{datos.resumen.cantidad}</p></div>
				<div class="bg-white rounded-lg border border-border p-4"><p class="text-xs text-muted">Valor de compra</p><p class="text-2xl font-bold text-foreground mt-1">{fmtCLP(datos.resumen.valor_total)}</p></div>
				<div class="bg-white rounded-lg border border-border p-4 col-span-2"><p class="text-xs text-muted mb-1">Por motivo</p>
					<div class="flex flex-wrap gap-x-4 gap-y-1 text-sm">{#each datos.resumen.por_motivo as m}<span><strong>{m.cantidad}</strong> {m.motivo}</span>{/each}</div>
				</div>
			{:else}
				<div class="bg-white rounded-lg border border-border p-4"><p class="text-xs text-muted">Consumo valorizado</p><p class="text-2xl font-bold text-foreground mt-1">{fmtCLP(datos.resumen.total)}</p></div>
				{#if datos.resumen.tipos_sin_valor.length}
					<div class="bg-amber-50 rounded-lg border border-amber-200 p-4 col-span-1 lg:col-span-3 text-sm text-amber-800">Sin valor de compra registrado: {datos.resumen.tipos_sin_valor.join(', ')}.</div>
				{/if}
			{/if}
		</div>

		{#if activa === 'compras'}
			<div class="bg-white rounded-lg border border-border p-4">
				<p class="text-sm font-semibold text-foreground mb-3">Gasto por mes · {datos.resumen.anio}</p>
				<div class="flex items-end gap-1 sm:gap-2 h-40">
					{#each datos.por_mes as m}
						<div class="flex-1 flex flex-col items-center justify-end h-full min-w-0" title="{m.nombre_mes}: {fmtCLP(m.total)} · {m.cantidad} unidades">
							<div class="w-full rounded-t bg-primary/80" style="height: {Math.max(m.total ? 4 : 0, (m.total / maxMes) * 100)}%"></div>
							<span class="text-[10px] sm:text-xs text-muted mt-1">{m.nombre_mes.slice(0, 3)}</span>
						</div>
					{/each}
				</div>
			</div>
		{/if}

		<div class="bg-white rounded-lg border border-border overflow-hidden">
			{#if datos.filas.length === 0}
				<EmptyState message="No hay datos para los filtros seleccionados." />
			{:else}
				<div class="overflow-x-auto">
					<table class="w-full text-sm">
						<thead>
							<tr class="border-b border-border bg-surface/50 text-xs uppercase tracking-wider text-muted">
								{#if activa === 'compras'}
									<th class="text-left px-4 py-3">Fecha</th><th class="text-left px-4 py-3">Orden</th><th class="text-left px-4 py-3">N° factura</th><th class="text-left px-4 py-3">Proveedor</th><th class="text-left px-4 py-3">Tipo</th><th class="text-right px-4 py-3">Cantidad</th><th class="text-right px-4 py-3">Valor unit.</th><th class="text-right px-4 py-3">Total</th>
								{:else if activa === 'terreno'}
									<th class="text-left px-4 py-3">Técnico</th><th class="text-left px-4 py-3">Tipo</th><th class="text-left px-4 py-3">Categoría</th><th class="text-right px-4 py-3">Enviado</th><th class="text-right px-4 py-3">Instalado / usado</th><th class="text-right px-4 py-3">Devuelto</th><th class="text-right px-4 py-3">En poder</th><th class="text-right px-4 py-3">Baja</th><th class="text-right px-4 py-3">% uso</th>
								{:else if activa === 'bajas'}
									<th class="text-left px-4 py-3">Fecha</th><th class="text-left px-4 py-3">N° serie</th><th class="text-left px-4 py-3">Tipo</th><th class="text-left px-4 py-3">Motivo</th><th class="text-left px-4 py-3">Detalle</th><th class="text-right px-4 py-3">Valor de compra</th>
								{:else}
									<th class="text-left px-4 py-3">Tipo</th><th class="text-left px-4 py-3">Técnico</th><th class="text-right px-4 py-3">Cantidad</th><th class="text-right px-4 py-3">Costo prom.</th><th class="text-right px-4 py-3">Total</th>
								{/if}
							</tr>
						</thead>
						<tbody>
							{#each datos.filas as f, i}
								<tr class="border-b border-border {i % 2 ? 'bg-surface/30' : ''}">
									{#if activa === 'compras'}
										<td class="px-4 py-2.5 whitespace-nowrap">{f.fecha.split('-').reverse().join('/')}</td><td class="px-4 py-2.5">{f.orden}</td><td class="px-4 py-2.5">{f.factura}</td><td class="px-4 py-2.5">{f.proveedor}</td><td class="px-4 py-2.5">{f.tipo}</td><td class="px-4 py-2.5 text-right">{fmtNumero(f.cantidad)}</td><td class="px-4 py-2.5 text-right whitespace-nowrap">{fmtCLP(f.costo_unitario)}</td><td class="px-4 py-2.5 text-right whitespace-nowrap font-medium">{fmtCLP(f.total)}</td>
									{:else if activa === 'terreno'}
										<td class="px-4 py-2.5">{f.tecnico}</td><td class="px-4 py-2.5">{f.tipo}</td><td class="px-4 py-2.5">{f.categoria}</td><td class="px-4 py-2.5 text-right">{fmtNumero(f.enviado)}</td><td class="px-4 py-2.5 text-right">{fmtNumero(f.usado)}</td><td class="px-4 py-2.5 text-right">{fmtNumero(f.devuelto)}</td><td class="px-4 py-2.5 text-right">{fmtNumero(f.en_poder)}</td><td class="px-4 py-2.5 text-right">{fmtNumero(f.bajas)}</td><td class="px-4 py-2.5 text-right font-medium">{f.porcentaje_uso}%</td>
									{:else if activa === 'bajas'}
										<td class="px-4 py-2.5 whitespace-nowrap">{f.fecha.split('-').reverse().join('/')}</td><td class="px-4 py-2.5 font-mono">{f.numero_serie}</td><td class="px-4 py-2.5">{f.tipo}</td><td class="px-4 py-2.5">{f.motivo}</td><td class="px-4 py-2.5 text-muted">{f.detalle}</td><td class="px-4 py-2.5 text-right whitespace-nowrap">{fmtCLP(f.valor)}</td>
									{:else}
										<td class="px-4 py-2.5">{f.tipo}</td><td class="px-4 py-2.5">{f.tecnico}</td><td class="px-4 py-2.5 text-right">{fmtNumero(f.cantidad)} {f.unidad_medida}</td><td class="px-4 py-2.5 text-right whitespace-nowrap">{fmtCLP(f.costo_promedio)}</td><td class="px-4 py-2.5 text-right whitespace-nowrap font-medium">{fmtCLP(f.total)}</td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</div>
		{#if activa === 'compras' || activa === 'bajas'}
			<p class="text-xs text-muted">Valores en pesos chilenos netos (sin IVA). El valor se registra en la orden de ingreso; lo ingresado antes de este cambio aparece sin valor.</p>
		{/if}
	{:else if cargando}
		<div class="bg-white rounded-lg border border-border p-8 text-center text-sm text-muted">Generando reporte...</div>
	{/if}
</div>
