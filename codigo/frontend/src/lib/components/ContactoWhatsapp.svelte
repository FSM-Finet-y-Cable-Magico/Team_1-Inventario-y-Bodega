<script lang="ts">
	// Contacto directo por WhatsApp con el equipo de desarrollo (Solicitudes).
	// El número viene del backend (SOLICITUDES_WHATSAPP); sin número no se muestra nada.
	import { onMount } from 'svelte';
	import { getOpcionesSolicitud } from '$lib/api/index';
	import { MessageCircle } from '@lucide/svelte';

	let { mensaje = 'Hola, le escribo desde el sistema de Inventario.', compacto = false }: { mensaje?: string; compacto?: boolean } =
		$props();

	let numero = $state<string | null>(null);

	onMount(async () => {
		try {
			numero = (await getOpcionesSolicitud()).contacto_whatsapp ?? null;
		} catch {
			numero = null;
		}
	});

	const enlace = $derived(numero ? `https://wa.me/${numero}?text=${encodeURIComponent(mensaje)}` : '');
</script>

{#if numero}
	<div
		class="flex flex-col gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
	>
		<div class="flex items-start gap-3">
			<span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#25D366] text-white">
				<MessageCircle class="h-4 w-4" />
			</span>
			<div>
				<p class="text-sm font-medium text-foreground">¿Es urgente o prefiere conversarlo?</p>
				{#if !compacto}
					<p class="text-sm text-muted">Escríbale directamente al equipo de desarrollo por WhatsApp.</p>
				{/if}
			</div>
		</div>
		<a
			href={enlace}
			target="_blank"
			rel="noopener noreferrer"
			class="inline-flex items-center justify-center gap-2 rounded-md bg-[#25D366] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#1ebe5b] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#25D366] focus-visible:ring-offset-2"
		>
			<MessageCircle class="h-4 w-4" /> Escribir por WhatsApp
		</a>
	</div>
{/if}
