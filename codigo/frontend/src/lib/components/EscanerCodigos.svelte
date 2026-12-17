<script lang="ts">
	import { onDestroy } from 'svelte';
	import { ScanBarcode, Camera, Check, Flashlight } from '@lucide/svelte';
	import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
	import { interpretarCodigo, type Lectura, type TipoLectura } from '$lib/etiquetas';
	import Button from '$lib/components/Button.svelte';
	import Modal from '$lib/components/Modal.svelte';

	// Lee los códigos de barra de la etiqueta con la cámara o desde una foto. Todo corre en
	// el navegador: la imagen no se envía a ningún servidor.
	let {
		onleido,
		continuo = false,
		etiqueta = 'Escanear',
		size = 'default' as 'default' | 'sm',
		disabled = false
	}: {
		// Devuelve un texto si el código no se pudo usar. `mac`: la única MAC de la etiqueta.
		onleido: (valor: string, mac?: string) => string | void | Promise<string | void>;
		continuo?: boolean;
		etiqueta?: string;
		size?: 'default' | 'sm';
		disabled?: boolean;
	} = $props();

	const NOMBRE_TIPO: Record<TipoLectura, string> = {
		serie: 'Posible serie',
		mac: 'MAC',
		producto: 'Código de producto'
	};

	let abierto = $state(false);
	let lecturas = $state<Lectura[]>([]);
	let usadas = $state<string[]>([]);
	let aviso = $state('');
	let errorCamara = $state('');
	let leyendoFoto = $state(false);
	let video = $state<HTMLVideoElement>();
	let conLinterna = $state(false);
	let linterna = $state(false);
	let stream: MediaStream | null = null;
	let temporizador: ReturnType<typeof setTimeout> | undefined;
	const lienzo = typeof document === 'undefined' ? null : document.createElement('canvas');

	const ordenadas = $derived(
		[...lecturas].sort((a, b) => Number(b.tipo === 'serie') - Number(a.tipo === 'serie'))
	);

	let lector: Promise<typeof import('zxing-wasm/reader')> | undefined;
	function cargarLector() {
		lector ??= import('zxing-wasm/reader').then((m) => {
			m.prepareZXingModule({ overrides: { locateFile: () => wasmUrl } });
			return m;
		});
		return lector;
	}

	async function leer(origen: Blob | ImageData): Promise<number> {
		const { readBarcodes } = await cargarLector();
		const resultados = await readBarcodes(origen, {
			tryHarder: true,
			tryRotate: true,
			tryInvert: true,
			tryDownscale: true,
			maxNumberOfSymbols: 20
		});
		if (!abierto) return 0;
		const nuevas = resultados
			.filter((r) => r.isValid)
			.flatMap((r) => interpretarCodigo(r.text, r.format));
		for (const n of nuevas) {
			if (!lecturas.some((l) => l.valor === n.valor)) {
				lecturas = [...lecturas, n];
				navigator.vibrate?.(60);
			}
		}
		return nuevas.length;
	}

	async function abrir() {
		lecturas = [];
		usadas = [];
		aviso = '';
		errorCamara = '';
		abierto = true;
		// El navegador solo entrega la cámara en vivo por HTTPS (o localhost)
		if (!navigator.mediaDevices?.getUserMedia) {
			errorCamara = 'La cámara en vivo necesita una conexión segura (HTTPS). Use "Tomar o subir foto".';
			return;
		}
		try {
			const s = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }
			});
			// Se cerró la ventana mientras el navegador pedía el permiso
			if (!abierto || !video) {
				s.getTracks().forEach((t) => t.stop());
				return;
			}
			stream = s;
			video.srcObject = s;
			await video.play();
			const capacidades = s.getVideoTracks()[0].getCapabilities?.() as { torch?: boolean } | undefined;
			conLinterna = !!capacidades?.torch;
			mirar();
		} catch {
			if (abierto) errorCamara = 'No se pudo usar la cámara. Revise el permiso o use "Tomar o subir foto".';
		}
	}

	async function mirar() {
		if (!stream || !video || !lienzo) return;
		if (video.videoWidth) {
			lienzo.width = video.videoWidth;
			lienzo.height = video.videoHeight;
			const ctx = lienzo.getContext('2d', { willReadFrequently: true })!;
			ctx.drawImage(video, 0, 0);
			try {
				await leer(ctx.getImageData(0, 0, lienzo.width, lienzo.height));
			} catch {
				errorCamara = 'No se pudo cargar el lector de códigos. Ingrese el número a mano.';
				return;
			}
		}
		if (stream) temporizador = setTimeout(mirar, 150);
	}

	function detener() {
		clearTimeout(temporizador);
		stream?.getTracks().forEach((t) => t.stop());
		stream = null;
		linterna = false;
		conLinterna = false;
	}

	function cerrar() {
		detener();
		abierto = false;
	}
	onDestroy(cerrar);

	async function alternarLinterna() {
		try {
			await stream
				?.getVideoTracks()[0]
				.applyConstraints({ advanced: [{ torch: !linterna } as MediaTrackConstraintSet] });
			linterna = !linterna;
		} catch {
			conLinterna = false;
		}
	}

	async function leerFoto(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const foto = input.files?.[0];
		input.value = '';
		if (!foto) return;
		aviso = '';
		leyendoFoto = true;
		try {
			if (!(await leer(foto))) {
				aviso = 'No se encontraron códigos en la foto. Acérquese a la etiqueta, evite reflejos e intente de nuevo.';
			}
		} catch {
			aviso = 'No se pudo leer la foto. Use una imagen JPG o PNG.';
		} finally {
			leyendoFoto = false;
		}
	}

	async function usar(lectura: Lectura) {
		aviso = '';
		const macs = lecturas.filter((l) => l.tipo === 'mac' && l.valor !== lectura.valor);
		const problema = await onleido(lectura.valor, macs.length === 1 ? macs[0].valor : undefined);
		if (problema) {
			aviso = problema;
			return;
		}
		if (continuo) usadas = [...usadas, lectura.valor];
		else cerrar();
	}
</script>

<Button type="button" variant="secondary" {size} {disabled} onclick={abrir}>
	<ScanBarcode class="h-4 w-4" />
	{etiqueta}
</Button>

<Modal title="Escanear etiqueta" open={abierto} onclose={cerrar}>
	<div class="space-y-4">
		{#if errorCamara}
			<div class="bg-amber-50 border border-amber-200 text-amber-800 text-sm rounded-md px-3 py-2">{errorCamara}</div>
		{:else}
			<div class="relative bg-black rounded-md overflow-hidden aspect-[4/3]">
				<!-- svelte-ignore a11y_media_has_caption -->
				<video bind:this={video} playsinline muted class="w-full h-full object-cover"></video>
				<div class="absolute inset-x-6 top-1/2 h-0.5 bg-red-500/80" aria-hidden="true"></div>
				{#if conLinterna}
					<button type="button" onclick={alternarLinterna} aria-pressed={linterna} aria-label="Linterna"
						class="absolute bottom-2 right-2 p-3 rounded-full {linterna ? 'bg-white text-foreground' : 'bg-black/60 text-white'}">
						<Flashlight class="h-5 w-5" />
					</button>
				{/if}
			</div>
		{/if}

		<label class="flex items-center justify-center gap-2 w-full px-4 py-2.5 text-sm font-medium border border-border rounded-md hover:bg-surface-alt cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-primary">
			<Camera class="h-4 w-4" />
			{leyendoFoto ? 'Leyendo foto...' : 'Tomar o subir foto'}
			<input type="file" accept="image/*" class="sr-only" disabled={leyendoFoto} onchange={leerFoto} />
		</label>

		{#if aviso}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2" role="alert">{aviso}</div>
		{/if}

		<div aria-live="polite">
			{#if ordenadas.length === 0}
				<p class="text-sm text-muted text-center">Apunte a los códigos de barra de la etiqueta.</p>
			{:else}
				<p class="text-sm font-medium text-foreground mb-2">
					{continuo ? 'Toque cada código que quiera agregar' : 'Toque el código que quiera usar'}
				</p>
				<ul class="space-y-2">
					{#each ordenadas as l (l.valor)}
						{@const usada = usadas.includes(l.valor)}
						<li>
							<button type="button" disabled={usada} onclick={() => usar(l)}
								class="w-full flex items-center justify-between gap-3 text-left border rounded-md px-3 py-2.5 transition-colors
									{usada ? 'bg-emerald-50 border-emerald-200' : 'border-border hover:bg-surface-alt cursor-pointer'}">
								<span class="font-mono text-sm font-medium text-foreground break-all">{l.valor}</span>
								<span class="flex items-center gap-1 text-xs text-muted shrink-0">
									{#if usada}<Check class="h-4 w-4 text-accent" /> Agregado{:else}{NOMBRE_TIPO[l.tipo]}{/if}
								</span>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</div>

		{#if continuo}
			<div class="flex justify-end">
				<Button type="button" onclick={cerrar}>Listo{usadas.length ? ` (${usadas.length})` : ''}</Button>
			</div>
		{/if}
	</div>
</Modal>
