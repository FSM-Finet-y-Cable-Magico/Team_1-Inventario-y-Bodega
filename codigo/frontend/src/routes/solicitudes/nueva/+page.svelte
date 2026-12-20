<script lang="ts">
	// Nueva solicitud de desarrollo: el formulario cambia según el tipo
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { getOpcionesSolicitud, crearSolicitud, type OpcionesSolicitud } from '$lib/api/index';
	import Button from '$lib/components/Button.svelte';
	import FormField from '$lib/components/FormField.svelte';
	import ContactoWhatsapp from '$lib/components/ContactoWhatsapp.svelte';
	import { ArrowLeft, Bug, Scale, Lightbulb } from '@lucide/svelte';

	const SECCIONES = [
		'Dashboard', 'Catálogo', 'Unidades', 'Bodegas', 'Toma de inventario', 'Salidas', 'Trabajadores',
		'Transferencias', 'Bajas', 'Préstamos', 'Proveedores', 'Órdenes de ingreso', 'Auditoría', 'Reportes',
		'Escáner', 'Mi jornada', 'Otra / general'
	];
	const ICONOS: Record<string, typeof Bug> = { error: Bug, regla: Scale, funcionalidad: Lightbulb };
	const AYUDAS: Record<string, string> = {
		error: 'Algo no funciona como debería o muestra un error.',
		regla: 'El sistema funciona, pero la regla del negocio cambió o está mal definida.',
		funcionalidad: 'Algo nuevo que hoy el sistema no permite hacer.'
	};
	const FRECUENCIAS = ['Siempre', 'A veces', 'Solo una vez'];

	let opciones = $state<OpcionesSolicitud | null>(null);
	let tipo = $state('');
	let titulo = $state('');
	let seccion = $state('');
	let urgencia = $state('Media');
	let detalle = $state<Record<string, string>>({});
	let enviando = $state(false);
	let error = $state('');

	const tipoActual = $derived(opciones?.tipos.find((t) => t.clave === tipo) ?? null);

	onMount(async () => {
		try {
			opciones = await getOpcionesSolicitud();
		} catch (e) {
			error = e instanceof Error ? e.message : 'No se pudo cargar el formulario';
		}
		// Si viene desde otra pantalla (?seccion=Unidades) se precarga
		const s = $page.url.searchParams.get('seccion');
		if (s && SECCIONES.includes(s)) seccion = s;
	});

	async function enviar(e: Event) {
		e.preventDefault();
		error = '';
		if (!tipoActual) {
			error = 'Elija el tipo de solicitud.';
			return;
		}
		const faltante = tipoActual.campos.find((c) => c.obligatorio && !detalle[c.clave]?.trim());
		if (faltante) {
			error = `Complete el campo "${faltante.etiqueta}".`;
			return;
		}
		enviando = true;
		try {
			const creada = await crearSolicitud({
				tipo,
				titulo: titulo.trim(),
				seccion: seccion || undefined,
				urgencia,
				detalle: Object.fromEntries(Object.entries(detalle).filter(([k]) => tipoActual!.campos.some((c) => c.clave === k))),
				contexto: {
					pagina: document.referrer ? new URL(document.referrer).pathname : '',
					navegador: navigator.userAgent,
					pantalla: `${window.innerWidth}x${window.innerHeight}`
				}
			});
			goto(`/solicitudes/${creada.id_solicitud}?creada=1`);
		} catch (err) {
			error = err instanceof Error ? err.message : 'No se pudo crear la solicitud';
		} finally {
			enviando = false;
		}
	}
</script>

<svelte:head><title>Nueva solicitud · Inventario</title></svelte:head>

<div class="mx-auto max-w-3xl space-y-5">
	<div class="flex items-center gap-3">
		<button type="button" onclick={() => goto('/solicitudes')} class="p-2 rounded-md hover:bg-surface-alt text-muted" aria-label="Volver">
			<ArrowLeft class="h-5 w-5" />
		</button>
		<h1 class="text-xl font-semibold text-foreground">Nueva solicitud de desarrollo</h1>
	</div>

	<form onsubmit={enviar} class="space-y-5">
		<fieldset>
			<legend class="mb-2 text-sm font-medium text-foreground">¿Qué necesita?</legend>
			<div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
				{#each opciones?.tipos ?? [] as t}
					{@const Icono = ICONOS[t.clave] ?? Lightbulb}
					<label class="flex cursor-pointer flex-col gap-1 rounded-lg border bg-white p-4 transition-colors
						{tipo === t.clave ? 'border-accent ring-2 ring-accent/30' : 'border-border hover:bg-surface-alt'}">
						<input type="radio" name="tipo" value={t.clave} bind:group={tipo} class="sr-only" />
						<span class="flex items-center gap-2 text-sm font-semibold text-foreground"><Icono class="h-4 w-4 text-accent" /> {t.nombre}</span>
						<span class="text-xs text-muted">{AYUDAS[t.clave] ?? ''}</span>
					</label>
				{/each}
			</div>
		</fieldset>

		{#if tipoActual}
			<div class="space-y-4 rounded-lg border border-border bg-white p-4 sm:p-5">
				<FormField label="Título" name="titulo" required helper="Una frase corta que resuma la solicitud">
					<input id="titulo" type="text" bind:value={titulo} required minlength={5} maxlength={120}
						placeholder={tipo === 'error' ? 'Ej: Al recibir una orden no se guardan las series' : 'Ej: Permitir adjuntar la factura en la orden de ingreso'}
						class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
				</FormField>

				<div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
					<FormField label="Sección del sistema" name="seccion">
						<select id="seccion" bind:value={seccion} class="w-full px-3 py-2 border border-border rounded-md text-sm bg-white">
							<option value="">Seleccionar</option>
							{#each SECCIONES as s}<option value={s}>{s}</option>{/each}
						</select>
					</FormField>
					<FormField label="Urgencia" name="urgencia" required>
						<select id="urgencia" bind:value={urgencia} class="w-full px-3 py-2 border border-border rounded-md text-sm bg-white">
							{#each opciones?.urgencias ?? [] as u}<option value={u}>{u}</option>{/each}
						</select>
					</FormField>
				</div>

				{#each tipoActual.campos as c (c.clave)}
					<FormField label={c.etiqueta} name={c.clave} required={c.obligatorio}>
						{#if c.clave === 'frecuencia'}
							<select id={c.clave} bind:value={detalle[c.clave]} class="w-full px-3 py-2 border border-border rounded-md text-sm bg-white">
								<option value="">Seleccionar</option>
								{#each FRECUENCIAS as f}<option value={f}>{f}</option>{/each}
							</select>
						{:else if c.clave === 'desde_cuando'}
							<input id={c.clave} type="text" bind:value={detalle[c.clave]} maxlength={200} placeholder="Ej: desde enero 2027"
								class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
						{:else}
							<textarea id={c.clave} bind:value={detalle[c.clave]} rows={3} maxlength={2000} required={c.obligatorio}
								class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"></textarea>
						{/if}
					</FormField>
				{/each}

				<p class="text-xs text-muted">Se adjuntan automáticamente su usuario, la página desde la que llegó y el navegador, para ayudar al equipo a revisarlo.</p>
			</div>
		{/if}

		{#if error}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2" role="alert">{error}</div>
		{/if}

		<div class="flex justify-end gap-3">
			<Button variant="secondary" type="button" onclick={() => goto('/solicitudes')}>Cancelar</Button>
			<Button type="submit" disabled={enviando || !tipoActual}>{enviando ? 'Enviando...' : 'Enviar solicitud'}</Button>
		</div>
	</form>

	<ContactoWhatsapp compacto mensaje="Hola, le escribo desde el sistema de Inventario por una solicitud de desarrollo." />
</div>
