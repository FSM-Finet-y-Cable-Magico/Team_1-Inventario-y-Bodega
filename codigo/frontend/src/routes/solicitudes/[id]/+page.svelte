<script lang="ts">
	// Detalle de una solicitud: estado, datos, y conversación con el equipo de desarrollo
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { getSolicitud, comentarSolicitud, reintentarSolicitud, type SolicitudDetalle } from '$lib/api/index';
	import Button from '$lib/components/Button.svelte';
	import Badge from '$lib/components/Badge.svelte';
	import ContactoWhatsapp from '$lib/components/ContactoWhatsapp.svelte';
	import { ArrowLeft, Check, Send, RotateCw, AlertTriangle } from '@lucide/svelte';
	import { varianteEstado, varianteTipo, fmtFechaHora, ESTADOS_FLUJO } from '$lib/solicitudes/estilos';

	const id = Number($page.params.id);
	let s = $state<SolicitudDetalle | null>(null);
	let cargando = $state(true);
	let error = $state('');
	let comentario = $state('');
	let enviando = $state(false);
	const recienCreada = $page.url.searchParams.get('creada') === '1';

	const pasoActual = $derived(s ? ESTADOS_FLUJO.indexOf(s.estado) : -1);

	async function cargar() {
		error = '';
		try {
			s = await getSolicitud(id);
		} catch (e) {
			error = e instanceof Error ? e.message : 'No se pudo cargar la solicitud';
		} finally {
			cargando = false;
		}
	}
	onMount(cargar);

	async function comentar(e: Event) {
		e.preventDefault();
		if (!comentario.trim()) return;
		enviando = true;
		try {
			s = await comentarSolicitud(id, comentario.trim());
			comentario = '';
		} catch (err) {
			error = err instanceof Error ? err.message : 'No se pudo enviar el comentario';
		} finally {
			enviando = false;
		}
	}

	async function reintentar() {
		enviando = true;
		try {
			s = await reintentarSolicitud(id);
		} catch (err) {
			error = err instanceof Error ? err.message : 'No se pudo reintentar';
		} finally {
			enviando = false;
		}
	}
</script>

<svelte:head><title>Solicitud #{id} · Inventario</title></svelte:head>

<div class="mx-auto max-w-3xl space-y-4">
	<div class="flex items-center gap-3">
		<button type="button" onclick={() => goto('/solicitudes')} class="p-2 rounded-md hover:bg-surface-alt text-muted" aria-label="Volver">
			<ArrowLeft class="h-5 w-5" />
		</button>
		<div class="min-w-0">
			<p class="text-xs text-muted">Solicitud #{id}</p>
			<h1 class="truncate text-xl font-semibold text-foreground">{s?.titulo ?? ''}</h1>
		</div>
	</div>

	{#if error}
		<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{error}</div>
	{/if}

	{#if cargando}
		<p class="p-8 text-center text-sm text-muted">Cargando...</p>
	{:else if s}
		{#if recienCreada && s.shortcut_id}
			<div class="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
				<Check class="h-4 w-4" /> Solicitud enviada al equipo de desarrollo.
			</div>
		{/if}
		{#if !s.shortcut_id}
			<div class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
				<span class="flex items-center gap-2"><AlertTriangle class="h-4 w-4" /> La solicitud quedó guardada, pero aún no llega al equipo de desarrollo. Se reintentará sola.</span>
				<Button size="sm" variant="secondary" onclick={reintentar} disabled={enviando}><RotateCw class="h-3.5 w-3.5" /> Reintentar ahora</Button>
			</div>
		{/if}

		<div class="rounded-lg border border-border bg-white p-4 sm:p-5 space-y-4">
			<div class="flex flex-wrap items-center gap-2">
				<Badge variant={varianteTipo(s.tipo)}>{s.tipo_nombre}</Badge>
				<Badge variant={varianteEstado(s.estado)}>{s.estado}</Badge>
				<span class="text-xs text-muted">Urgencia: {s.urgencia}</span>
				{#if s.seccion}<span class="text-xs text-muted">· {s.seccion}</span>{/if}
			</div>

			{#if pasoActual >= 0}
				<ol class="grid grid-cols-5 gap-1" aria-label="Avance">
					{#each ESTADOS_FLUJO as e, i}
						<li class="flex flex-col gap-1">
							<span class="h-1.5 rounded-full {i <= pasoActual ? 'bg-accent' : 'bg-surface-alt'}"></span>
							<span class="text-[11px] leading-tight {i === pasoActual ? 'font-medium text-foreground' : 'text-muted'}">{e}</span>
						</li>
					{/each}
				</ol>
			{/if}

			<p class="text-sm text-muted">
				Creada por <strong class="text-foreground">{s.autor_nombre}</strong>{s.es_mia ? ' (usted)' : ''} el {fmtFechaHora(s.fecha_creacion)}
			</p>

			<dl class="space-y-3">
				{#each s.campos as c}
					<div>
						<dt class="text-xs font-medium text-muted">{c.etiqueta}</dt>
						<dd class="whitespace-pre-line text-sm text-foreground">{c.valor}</dd>
					</div>
				{/each}
			</dl>
		</div>

		<div class="rounded-lg border border-border bg-white">
			<h2 class="border-b border-border px-4 py-3 text-sm font-semibold text-foreground">Conversación</h2>
			{#if s.comentarios.length === 0}
				<p class="px-4 py-5 text-sm text-muted">Aún no hay comentarios. Las respuestas del equipo de desarrollo aparecerán aquí.</p>
			{:else}
				<ul class="space-y-3 p-4">
					{#each s.comentarios as c (c.id_comentario)}
						<li class="flex {c.origen === 'usuario' ? 'justify-end' : 'justify-start'}">
							<div class="max-w-[85%] rounded-lg px-3 py-2 text-sm {c.origen === 'usuario' ? 'bg-surface-alt' : 'border border-emerald-200 bg-emerald-50'}">
								<p class="text-xs font-medium {c.origen === 'equipo' ? 'text-emerald-800' : 'text-muted'}">
									{c.autor}{c.origen === 'equipo' ? ' · Equipo de desarrollo' : ''} · {fmtFechaHora(c.fecha)}
								</p>
								<p class="mt-0.5 whitespace-pre-line text-foreground">{c.texto}</p>
							</div>
						</li>
					{/each}
				</ul>
			{/if}
			<form onsubmit={comentar} class="flex items-end gap-2 border-t border-border p-3">
				<textarea bind:value={comentario} rows={2} maxlength={2000} placeholder="Agregar un comentario o más detalles"
					aria-label="Comentario"
					class="min-w-0 flex-1 px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
				<Button type="submit" disabled={enviando || !comentario.trim()}><Send class="h-4 w-4" /> Enviar</Button>
			</form>
		</div>

		<ContactoWhatsapp
			compacto
			mensaje={`Hola, le escribo desde el sistema de Inventario por la solicitud #${id}: ${s.titulo}`}
		/>
	{/if}
</div>
