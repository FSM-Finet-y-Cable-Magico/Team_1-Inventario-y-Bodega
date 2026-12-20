<script lang="ts">
	// Escáner en el celular: los códigos leídos se envían al formulario abierto en el
	// escritorio con la misma cuenta (Registrar ítem o Registrar recepción).
	// Sin formulario abierto, sirve para buscar un equipo y abrir su ficha.
	import { onDestroy, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { getSesionEscaneoActiva, enviarLecturaEscaneo, getUnits, type SesionEscaneo } from '$lib/api/index';
	import EscanerCodigos from '$lib/components/EscanerCodigos.svelte';
	import { ScanBarcode, Monitor, Search, Check, X, Send } from '@lucide/svelte';

	let sesion = $state<SesionEscaneo | null>(null);
	let cargandoSesion = $state(true);
	let manual = $state('');
	let enviando = $state(false);

	type Registro = { valor: string; campo: string; ok: boolean; mensaje: string; hora: string };
	let historial = $state<Registro[]>([]);

	let resultados = $state<any[] | null>(null);
	let buscado = $state('');
	let timer: ReturnType<typeof setInterval> | null = null;

	async function cargarSesion() {
		try {
			sesion = (await getSesionEscaneoActiva()).sesion;
		} catch {
			/* se reintenta en el próximo ciclo */
		} finally {
			cargandoSesion = false;
		}
	}

	onMount(() => {
		cargarSesion();
		timer = setInterval(cargarSesion, 3000);
	});
	onDestroy(() => timer && clearInterval(timer));

	// Misma normalización que el backend (solo para elegir el campo y buscar)
	function comoMac(valor: string): string | null {
		const limpio = valor.trim().toUpperCase().replace(/^MAC\s*[:=]?\s*/, '').replace(/[\s:.-]/g, '');
		return /^[0-9A-F]{12}$/.test(limpio) ? limpio.match(/.{2}/g)!.join(':') : null;
	}

	const hora = () => new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

	async function enviarUno(valor: string, campo: 'serie' | 'mac'): Promise<string | void> {
		if (!sesion) return 'No hay un formulario abierto en el escritorio.';
		try {
			const r = await enviarLecturaEscaneo(sesion.id_sesion, { valor, campo });
			historial = [{ valor: r.valor, campo: r.campo, ok: true, mensaje: `Enviado a ${r.etiqueta}`, hora: hora() }, ...historial].slice(0, 30);
			navigator.vibrate?.(120);
		} catch (e) {
			const mensaje = e instanceof Error ? e.message : 'No se pudo enviar';
			historial = [{ valor, campo, ok: false, mensaje, hora: hora() }, ...historial].slice(0, 30);
			if ((e as { status?: number })?.status === 404) await cargarSesion();
			return mensaje;
		}
	}

	// `mac`: la única MAC de la misma etiqueta, si el escáner la encontró
	async function alLeer(valor: string, mac?: string): Promise<string | void> {
		if (!sesion) {
			await buscar(valor);
			return;
		}
		enviando = true;
		try {
			const aceptaMac = sesion.campos.includes('mac');
			if (aceptaMac && comoMac(valor)) return await enviarUno(valor, 'mac');
			const problema = await enviarUno(valor, 'serie');
			if (problema) return problema;
			if (aceptaMac && mac) await enviarUno(mac, 'mac');
		} finally {
			enviando = false;
		}
	}

	async function buscar(texto: string) {
		const termino = comoMac(texto) ?? texto.trim().toUpperCase();
		buscado = termino;
		resultados = null;
		try {
			resultados = ((await getUnits({ buscar: termino })) ?? []).filter((u: any) => u.id_unidad && u.numero_serie);
		} catch {
			resultados = [];
		}
	}

	async function enviarManual(e: Event) {
		e.preventDefault();
		const t = manual.trim();
		if (!t) return;
		manual = '';
		await alLeer(t);
	}
</script>

<svelte:head><title>Escanear · Inventario</title></svelte:head>

<div class="mx-auto max-w-lg space-y-4">
	<div class="flex items-center gap-2">
		<ScanBarcode class="h-6 w-6 text-accent" />
		<h1 class="text-xl font-semibold text-foreground">Escanear</h1>
	</div>

	<div class="rounded-lg border p-4 {sesion ? 'border-green-200 bg-green-50' : 'border-border bg-white'}">
		{#if cargandoSesion}
			<p class="text-sm text-muted">Buscando un formulario abierto…</p>
		{:else if sesion}
			<div class="flex items-start gap-3">
				<Monitor class="mt-0.5 h-5 w-5 shrink-0 text-green-700" />
				<div class="min-w-0">
					<p class="text-sm font-semibold text-green-800">Conectado al escritorio</p>
					<p class="text-sm text-green-800">Los códigos van a: <strong>{sesion.etiqueta}</strong></p>
					<p class="mt-1 text-xs text-green-700">
						Campos: {sesion.campos.map((c) => (c === 'mac' ? 'MAC' : 'N° de serie')).join(' y ')}
					</p>
				</div>
			</div>
		{:else}
			<div class="flex items-start gap-3">
				<Search class="mt-0.5 h-5 w-5 shrink-0 text-muted" />
				<div class="text-sm text-muted">
					<p class="font-medium text-foreground">Modo búsqueda</p>
					<p>Escanee un equipo para ver su ficha. Para cargar series, abra en el computador
						<strong>Registrar ítem</strong> (Unidades) o <strong>Registrar recepción</strong> (Órdenes de ingreso) con esta misma cuenta.</p>
				</div>
			</div>
		{/if}
	</div>

	<div class="flex justify-center rounded-lg border border-border bg-white p-6 [&_button]:px-6 [&_button]:py-3 [&_button]:text-base">
		{#key sesion?.id_sesion ?? 'busqueda'}
			<EscanerCodigos continuo={!!sesion} etiqueta={sesion ? 'Escanear y enviar' : 'Escanear para buscar'} disabled={enviando} onleido={alLeer} />
		{/key}
	</div>

	<form onsubmit={enviarManual} class="flex gap-2">
		<input type="text" bind:value={manual} autocapitalize="characters" autocomplete="off"
			placeholder={sesion ? 'Escribir serie o MAC' : 'Buscar por serie o MAC'}
			class="min-w-0 flex-1 rounded-md border border-border px-3 py-2.5 font-mono text-base focus:outline-none focus:ring-2 focus:ring-primary" />
		<button type="submit" class="flex items-center gap-1 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-white" disabled={enviando}>
			{#if sesion}<Send class="h-4 w-4" /> Enviar{:else}<Search class="h-4 w-4" /> Buscar{/if}
		</button>
	</form>

	{#if !sesion && resultados !== null}
		<div class="rounded-lg border border-border bg-white">
			<p class="border-b border-border px-4 py-2 text-xs text-muted">Resultados para <span class="font-mono">{buscado}</span></p>
			{#if resultados.length === 0}
				<p class="px-4 py-4 text-sm text-muted">No se encontró ningún equipo con ese código.</p>
			{:else}
				{#each resultados.slice(0, 10) as u}
					<button type="button" onclick={() => goto(`/unidades/${u.id_unidad}`)}
						class="flex w-full items-center justify-between gap-3 border-b border-border px-4 py-3 text-left last:border-0 hover:bg-surface-alt">
						<span class="min-w-0">
							<span class="block truncate font-mono text-sm font-medium">{u.numero_serie}</span>
							<span class="block truncate text-xs text-muted">{u.tipo_equipo?.nombre ?? ''} · {u.estado}</span>
						</span>
						<span class="text-xs text-accent">Ver ficha</span>
					</button>
				{/each}
			{/if}
		</div>
	{/if}

	{#if historial.length}
		<div class="rounded-lg border border-border bg-white">
			<p class="border-b border-border px-4 py-2 text-xs font-medium text-muted">Enviados en esta sesión</p>
			{#each historial as h}
				<div class="flex items-start gap-3 border-b border-border px-4 py-2.5 last:border-0">
					{#if h.ok}<Check class="mt-0.5 h-4 w-4 shrink-0 text-green-600" />{:else}<X class="mt-0.5 h-4 w-4 shrink-0 text-destructive" />{/if}
					<div class="min-w-0 flex-1">
						<p class="break-all font-mono text-sm">{h.campo === 'mac' ? 'MAC' : 'Serie'} {h.valor}</p>
						<p class="text-xs {h.ok ? 'text-muted' : 'text-destructive'}">{h.mensaje}</p>
					</div>
					<span class="shrink-0 text-xs text-muted">{h.hora}</span>
				</div>
			{/each}
		</div>
	{/if}
</div>
