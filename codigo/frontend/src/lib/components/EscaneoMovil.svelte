<script lang="ts">
	// Aviso dentro de un formulario del escritorio: mientras está abierto, lo que se
	// escanee con el celular (misma cuenta, botón "Escanear") llega a este formulario.
	import { onDestroy, onMount } from 'svelte';
	import { ScanBarcode } from '@lucide/svelte';
	import { iniciarSesionEscritorio, type SesionEscritorio } from '$lib/escaneo/sesion-escritorio';
	import type { LecturaEscaneo } from '$lib/api/index';

	let {
		contexto,
		etiqueta,
		campos,
		onlectura
	}: {
		contexto: 'unidad' | 'recepcion';
		etiqueta: string;
		campos?: ('serie' | 'mac')[];
		onlectura: (l: LecturaEscaneo) => string | void;
	} = $props();

	let estado = $state<'activa' | 'sin-conexion' | 'cerrada'>('cerrada');
	let ultima = $state('');
	let sesion: SesionEscritorio | null = null;

	onMount(() => {
		sesion = iniciarSesionEscritorio(
			{ contexto, etiqueta, campos },
			(l) => {
				const nota = onlectura(l);
				ultima = nota || `${l.campo === 'mac' ? 'MAC' : 'Serie'} ${l.valor}`;
			},
			(e) => (estado = e)
		);
	});
	onDestroy(() => sesion?.cerrar());
</script>

<div class="flex items-start gap-3 rounded-md border border-dashed border-border bg-surface-alt/60 px-3 py-2 text-xs text-muted">
	<span class="relative mt-0.5 flex h-2.5 w-2.5 shrink-0">
		{#if estado === 'activa'}
			<span class="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-60"></span>
			<span class="relative inline-flex h-2.5 w-2.5 rounded-full bg-green-500"></span>
		{:else}
			<span class="relative inline-flex h-2.5 w-2.5 rounded-full bg-gray-300"></span>
		{/if}
	</span>
	<div class="min-w-0 flex-1">
		<p class="flex items-center gap-1 font-medium text-foreground">
			<ScanBarcode class="h-3.5 w-3.5" /> Escanear con el celular
		</p>
		{#if estado === 'sin-conexion'}
			<p>Sin conexión con el escáner. Reintentando…</p>
		{:else}
			<p>Abra Inventario en su teléfono con esta misma cuenta y toque <strong>Escanear</strong>: los códigos leídos se completan aquí.</p>
		{/if}
		{#if ultima}
			<p class="mt-1 truncate text-green-700" aria-live="polite">Último recibido: {ultima}</p>
		{/if}
	</div>
</div>
