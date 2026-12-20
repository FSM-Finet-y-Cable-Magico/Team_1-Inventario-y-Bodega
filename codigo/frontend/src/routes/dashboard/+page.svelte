<script lang="ts">
	import { userRoles, currentUser } from '$lib/stores/auth';
	import { getDashboard, getMyDashboard, getAlertasActivas } from '$lib/api/index';
	import type { AlertaActiva } from '$lib/types';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import { onMount } from 'svelte';
	import { Building2, Package, Warehouse, Boxes, Bell, TriangleAlert } from '@lucide/svelte';

	let roles = $state<string[]>([]);
	userRoles.subscribe((r) => (roles = r));

	// CU-94: alertas activas, solo para Administrador de bodega y Administrador
	const puedeVerAlertas = $derived(roles.some((r) => ['ADMIN', 'ADMIN_BODEGA'].includes(r)));
	let alertasActivas = $state<AlertaActiva[]>([]);
	let loadingAlertas = $state(true);
	let errorAlertas = $state('');

	async function cargarAlertas() {
		loadingAlertas = true;
		errorAlertas = '';
		try {
			alertasActivas = await getAlertasActivas();
		} catch (err: unknown) {
			errorAlertas = err instanceof Error ? err.message : 'Error al cargar alertas activas';
		} finally {
			loadingAlertas = false;
		}
	}

	// CU-94: fecha/hora de generación DD/MM/YYYY HH:MM:SS, zona America/Santiago
	function fmtFechaHora(fecha: string | null): string {
		if (!fecha) return '-';
		return new Date(fecha).toLocaleString('en-GB', {
			day: '2-digit', month: '2-digit', year: 'numeric',
			hour: '2-digit', minute: '2-digit', second: '2-digit',
			hour12: false, timeZone: 'America/Santiago'
		}).replace(',', '');
	}

	// Colores por estado, los mismos de las etiquetas de Unidades
	const COLOR_ESTADO: Record<string, string> = {
		'En bodega': 'bg-slate-500',
		'Asignado a técnico': 'bg-blue-500',
		'Instalado en cliente': 'bg-emerald-500',
		'En revisión': 'bg-amber-500',
		'En préstamo externo': 'bg-sky-400',
		'Dado de baja': 'bg-red-500',
		'Asignado a trabajador': 'bg-indigo-500'
	};

	// Los listados son siempre de la empresa del usuario: en el consolidado, la otra
	// empresa se muestra sin enlaces
	const esEmpresaPropia = (nombre: string) => !consolidado || $currentUser?.empresa?.nombre === nombre;

	let loading = $state(true);
	let error = $state('');
	// sc-126: el backend decide si el ADMIN ve ambas empresas (lista en configuración)
	let consolidado = $state(false);
	let dashboard = $state<{
		empresa: string;
		total_equipos: number;
		por_estado: Record<string, number>;
		total_bodegas: number;
		stock_consumible: number;
		alertas: { bodega: string; tipo_equipo: string; cantidad_disponible: number; umbral_minimo: number }[];
	}[]>([]);

	// El backend habla en términos de unidades/bodegas_activas (CU-15)
	function mapEmpresa(e: any) {
		return {
			empresa: e.empresa,
			total_equipos: e.total_unidades ?? 0,
			por_estado: e.unidades_por_estado ?? {},
			total_bodegas: e.bodegas_activas ?? 0,
			stock_consumible: e.stock_consumible_total ?? 0,
			alertas: e.alertas_stock_minimo ?? []
		};
	}

	onMount(async () => {
		// CU-94: las alertas se consultan en cada navegación al dashboard, en paralelo
		// a las estadísticas (un error en una no bloquea la otra)
		if (puedeVerAlertas) cargarAlertas();
		try {
			// CU-15 / sc-126: el ADMIN pide el consolidado; el backend devuelve ambas
			// empresas solo si su usuario está en DASHBOARD_CONSOLIDADO_USUARIOS.
			// Los demás roles ven solo el dashboard de su empresa (sc-121).
			if (roles.includes('ADMIN')) {
				const data = await getDashboard();
				consolidado = data?.consolidado ?? false;
				dashboard = (data?.dashboard_consolidado ?? []).map(mapEmpresa);
			} else {
				const data = await getMyDashboard();
				dashboard = [mapEmpresa(data)];
			}
		} catch (err: unknown) {
			error = err instanceof Error ? err.message : 'Error al cargar dashboard';
		} finally {
			loading = false;
		}
	});
</script>

<div class="max-w-7xl mx-auto">
	<h1 class="text-2xl font-bold text-foreground mb-6">Dashboard</h1>

	{#if loading}
		<div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
			{#each [1, 2, 3, 4] as _}
				<div class="bg-white rounded-lg border border-border p-4 sm:p-5 animate-pulse">
					<div class="h-4 w-24 bg-surface-alt rounded mb-3"></div>
					<div class="h-9 w-16 bg-surface-alt rounded"></div>
				</div>
			{/each}
		</div>
	{:else if error}
		<div class="bg-red-50 border border-red-200 text-destructive rounded-md p-4 text-sm">
			{error}
		</div>
	{:else}
		<div class="space-y-8">
			{#each dashboard as empresa}
				{@const enlaces = esEmpresaPropia(empresa.empresa)}
				<section>
					<div class="flex items-center gap-2 mb-3">
						<Building2 class="h-5 w-5 text-accent" />
						<h2 class="text-lg font-semibold text-foreground">{empresa.empresa}</h2>
					</div>

					<div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-4">
						{#each [
							{ nombre: 'Total equipos', valor: empresa.total_equipos, icono: Package, ruta: '/unidades' },
							{ nombre: 'Bodegas activas', valor: empresa.total_bodegas, icono: Warehouse, ruta: '/bodegas' },
							{ nombre: 'Stock consumible', valor: empresa.stock_consumible, icono: Boxes, ruta: '/reportes/stock' },
							{ nombre: 'Bajo stock mínimo', valor: empresa.alertas.length, icono: TriangleAlert, ruta: '/reportes/stock' }
						] as dato}
							{@const alerta = dato.icono === TriangleAlert && dato.valor > 0}
							<svelte:element this={enlaces ? 'a' : 'div'} href={enlaces ? dato.ruta : undefined}
								class="bg-white rounded-lg border p-4 sm:p-5 transition-colors
									{alerta ? 'border-amber-300' : 'border-border'} {enlaces ? 'hover:border-accent' : ''}">
								<div class="flex items-start justify-between gap-2 text-sm text-muted mb-2">
									<span>{dato.nombre}</span>
									<dato.icono class="h-5 w-5 shrink-0 {alerta ? 'text-amber-600' : 'text-accent'}" />
								</div>
								<span class="text-3xl sm:text-4xl font-bold tabular-nums {alerta ? 'text-amber-700' : 'text-foreground'}">
									{dato.valor.toLocaleString('es-CL')}
								</span>
							</svelte:element>
						{/each}
					</div>

					<div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
						<div class="bg-white rounded-lg border border-border p-4 sm:p-6">
							<h3 class="text-base font-semibold text-foreground mb-4">Equipos por estado</h3>
							{#if Object.keys(empresa.por_estado).length === 0}
								<p class="text-sm text-muted">Aún no hay equipos registrados.</p>
							{:else}
								{@const suma = Object.values(empresa.por_estado).reduce((a, b) => a + b, 0)}
								<ul class="space-y-3">
									{#each Object.entries(empresa.por_estado) as [estado, cantidad]}
										<li>
											<svelte:element this={enlaces ? 'a' : 'div'}
												href={enlaces ? `/unidades?estado=${encodeURIComponent(estado)}` : undefined}
												class="block {enlaces ? 'hover:text-accent' : ''}">
												<span class="flex items-center justify-between text-sm mb-1">
													<span>{estado}</span>
													<span class="font-semibold tabular-nums">{cantidad}</span>
												</span>
												<span class="block h-2 rounded-full bg-surface-alt overflow-hidden">
													<span class="block h-full rounded-full {COLOR_ESTADO[estado] ?? 'bg-primary-light'}"
														style="width: {suma ? (cantidad / suma) * 100 : 0}%"></span>
												</span>
											</svelte:element>
										</li>
									{/each}
								</ul>
							{/if}
						</div>

						<!-- CU-46: alertas de stock bajo el umbral mínimo -->
						<div class="bg-white rounded-lg border border-border p-4 sm:p-6">
							<h3 class="text-base font-semibold text-foreground mb-4">Alertas de stock mínimo</h3>
							{#if empresa.alertas.length === 0}
								<p class="text-sm text-muted">Todo el stock está sobre su mínimo.</p>
							{:else}
								<ul class="divide-y divide-border">
									{#each empresa.alertas as alerta}
										<li class="flex items-center justify-between gap-3 py-2.5 first:pt-0 text-sm">
											<span class="min-w-0">
												<span class="block font-medium text-foreground">{alerta.tipo_equipo}</span>
												<span class="block text-muted">{alerta.bodega}</span>
											</span>
											<span class="text-right shrink-0">
												<span class="block font-semibold text-amber-700">{alerta.cantidad_disponible} disponibles</span>
												<span class="block text-muted">mínimo {alerta.umbral_minimo}</span>
											</span>
										</li>
									{/each}
								</ul>
							{/if}
						</div>
					</div>
				</section>
			{/each}
		</div>

		{#if roles.includes('ADMIN') && !consolidado}
			<p class="mt-4 text-sm text-muted">
				Para ver el dashboard consolidado de ambas empresas, tu usuario debe estar habilitado en la configuración del sistema.
			</p>
		{/if}
	{/if}

	<!-- CU-94: alertas activas (stock bajo umbral, garantía con defecto, préstamo vencido, revisión prolongada) -->
	{#if puedeVerAlertas}
		<div class="mt-8">
			<div class="flex items-center gap-2 mb-3">
				<Bell class="h-5 w-5 text-accent" />
				<h2 class="text-lg font-semibold text-foreground">Alertas activas</h2>
			</div>

			{#if errorAlertas}
				<div class="bg-red-50 border border-red-200 text-destructive rounded-md p-4 text-sm mb-4">{errorAlertas}</div>
			{/if}

			<div class="bg-white rounded-lg border border-border overflow-hidden">
				{#if loadingAlertas}
					<div class="p-8 text-center text-sm text-muted">Cargando...</div>
				{:else if alertasActivas.length === 0}
					<!-- CU-94 Excepción 1 -->
					<EmptyState message="No hay alertas activas actualmente." />
				{:else}
					<div class="overflow-x-auto">
						<table class="w-full text-sm">
							<thead>
								<tr class="border-b border-border bg-surface/50">
									<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Tipo de alerta</th>
									<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Empresa</th>
									<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Descripción</th>
									<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Fecha/hora</th>
								</tr>
							</thead>
							<tbody>
								{#each alertasActivas as alerta, i}
									<tr class="{i % 2 === 0 ? 'bg-white' : 'bg-surface/30'} border-b border-border">
										<td class="px-4 py-3 font-bold text-foreground whitespace-nowrap">{alerta.tipo}</td>
										<td class="px-4 py-3 text-muted whitespace-nowrap">{alerta.empresa}</td>
										<td class="px-4 py-3 text-foreground">{alerta.descripcion}</td>
										<td class="px-4 py-3 text-muted whitespace-nowrap">{fmtFechaHora(alerta.fecha_hora)}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</div>
		</div>
	{/if}
</div>
