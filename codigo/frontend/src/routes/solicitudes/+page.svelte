<script lang="ts">
	// Solicitudes de desarrollo de la empresa: todos ven todas, con quién la creó
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { getSolicitudes, type SolicitudResumen } from '$lib/api/index';
	import Button from '$lib/components/Button.svelte';
	import Badge from '$lib/components/Badge.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import ContactoWhatsapp from '$lib/components/ContactoWhatsapp.svelte';
	import { Plus, MessageSquare, RotateCw } from '@lucide/svelte';
	import { varianteEstado, varianteTipo, fmtFechaHora } from '$lib/solicitudes/estilos';

	let solicitudes = $state<SolicitudResumen[]>([]);
	let cargando = $state(true);
	let error = $state('');
	let soloMias = $state(false);
	let filtroEstado = $state('');

	const estados = $derived([...new Set(solicitudes.map((s) => s.estado))]);
	const visibles = $derived(
		solicitudes.filter((s) => (!soloMias || s.es_mia) && (!filtroEstado || s.estado === filtroEstado))
	);

	async function cargar() {
		cargando = true;
		error = '';
		try {
			solicitudes = await getSolicitudes();
		} catch (e) {
			error = e instanceof Error ? e.message : 'No se pudieron cargar las solicitudes';
		} finally {
			cargando = false;
		}
	}
	onMount(cargar);
</script>

<svelte:head><title>Solicitudes de desarrollo · Inventario</title></svelte:head>

<div class="space-y-4">
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div>
			<h1 class="text-xl font-semibold text-foreground">Solicitudes de desarrollo</h1>
			<p class="text-sm text-muted">Reporte errores o pida cambios al sistema. El equipo de desarrollo las recibe y aquí verá su avance y respuestas.</p>
		</div>
		<div class="flex gap-2">
			<Button variant="secondary" onclick={cargar}><RotateCw class="h-4 w-4" /> Actualizar</Button>
			<Button onclick={() => goto('/solicitudes/nueva')}><Plus class="h-4 w-4" /> Nueva solicitud</Button>
		</div>
	</div>

	<ContactoWhatsapp />

	<div class="flex flex-wrap items-center gap-3">
		<div class="inline-flex rounded-lg border border-border bg-white p-1">
			<button type="button" onclick={() => (soloMias = false)}
				class="px-3 py-1.5 text-sm rounded-md {!soloMias ? 'bg-surface-alt font-medium text-foreground' : 'text-muted'}">Todas</button>
			<button type="button" onclick={() => (soloMias = true)}
				class="px-3 py-1.5 text-sm rounded-md {soloMias ? 'bg-surface-alt font-medium text-foreground' : 'text-muted'}">Mías</button>
		</div>
		{#if estados.length > 1}
			<select bind:value={filtroEstado} aria-label="Filtrar por estado"
				class="px-3 py-2 border border-border rounded-md text-sm bg-white">
				<option value="">Todos los estados</option>
				{#each estados as e}<option value={e}>{e}</option>{/each}
			</select>
		{/if}
	</div>

	{#if error}
		<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{error}</div>
	{/if}

	<div class="bg-white rounded-lg border border-border overflow-hidden">
		{#if cargando}
			<p class="p-8 text-center text-sm text-muted">Cargando...</p>
		{:else if visibles.length === 0}
			<EmptyState
				message={soloMias ? 'Aún no ha creado solicitudes.' : 'Todavía no hay solicitudes de desarrollo.'}
				action={() => goto('/solicitudes/nueva')}
				actionlabel="Crear la primera"
			/>
		{:else}
			<ul class="divide-y divide-border">
				{#each visibles as s (s.id_solicitud)}
					<li>
						<a href={`/solicitudes/${s.id_solicitud}`} class="flex flex-col gap-2 px-4 py-3.5 hover:bg-surface-alt sm:flex-row sm:items-center sm:gap-4">
							<div class="min-w-0 flex-1">
								<div class="flex flex-wrap items-center gap-2">
									<span class="text-xs text-muted">#{s.id_solicitud}</span>
									<Badge variant={varianteTipo(s.tipo)}>{s.tipo_nombre}</Badge>
									{#if s.urgencia === 'Alta' || s.urgencia === 'Bloquea mi trabajo'}
										<Badge variant="danger">{s.urgencia}</Badge>
									{/if}
								</div>
								<p class="mt-1 truncate text-sm font-medium text-foreground">{s.titulo}</p>
								<p class="text-xs text-muted">
									{s.autor_nombre}{s.es_mia ? ' (usted)' : ''} · {fmtFechaHora(s.fecha_creacion)}{s.seccion ? ` · ${s.seccion}` : ''}
								</p>
							</div>
							<div class="flex items-center gap-3 sm:justify-end">
								{#if s.comentarios > 0}
									<span class="flex items-center gap-1 text-xs text-muted"><MessageSquare class="h-3.5 w-3.5" /> {s.comentarios}</span>
								{/if}
								<Badge variant={varianteEstado(s.estado)}>{s.estado}</Badge>
							</div>
						</a>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</div>
