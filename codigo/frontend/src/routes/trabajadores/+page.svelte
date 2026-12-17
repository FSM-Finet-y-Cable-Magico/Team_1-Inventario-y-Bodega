<script lang="ts">
	import { onMount } from 'svelte';
	import { getTrabajadores, crearTrabajador, editarTrabajador } from '$lib/api/index';
	import type { Trabajador } from '$lib/types';
	import SearchInput from '$lib/components/SearchInput.svelte';
	import Button from '$lib/components/Button.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import FormField from '$lib/components/FormField.svelte';
	import Badge from '$lib/components/Badge.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import { Plus, RotateCw, Pencil, Power, PowerOff, Eye } from '@lucide/svelte';

	// sc-119: trabajadores de la empresa. Se piden los mismos datos que en el
	// alta de cliente (CU-65 de G3) y quedan marcados como "Trabajador de la empresa".
	let trabajadores = $state<Trabajador[]>([]);
	let loading = $state(true);
	let error = $state('');
	let search = $state('');
	let incluirInactivos = $state(false);

	const vacio = { rut: '', nombre_completo: '', direccion: '', comuna: '', telefono: '', email: '' };

	let showForm = $state(false);
	let editingId = $state<number | null>(null);
	let form = $state({ ...vacio });
	let formError = $state('');
	let saving = $state(false);

	const rutPattern = '^[0-9.]{7,10}-?[0-9Kk]$';
	const telPattern = '^\\+?[0-9 \\-]{8,20}$';

	async function load() {
		loading = true;
		error = '';
		try {
			trabajadores = await getTrabajadores({
				buscar: search || undefined,
				incluir_inactivos: incluirInactivos
			});
		} catch (err: unknown) {
			error = err instanceof Error ? err.message : 'Error al cargar trabajadores';
		} finally {
			loading = false;
		}
	}

	onMount(load);
	$effect(() => {
		search;
		incluirInactivos;
		load();
	});

	function abrirNuevo() {
		editingId = null;
		form = { ...vacio };
		formError = '';
		showForm = true;
	}

	function abrirEdicion(t: Trabajador) {
		editingId = t.id_trabajador;
		form = {
			rut: t.rut,
			nombre_completo: t.nombre_completo,
			direccion: t.direccion,
			comuna: t.comuna ?? '',
			telefono: t.telefono,
			email: t.email ?? ''
		};
		formError = '';
		showForm = true;
	}

	async function guardar() {
		formError = '';
		saving = true;
		try {
			const datos = {
				nombre_completo: form.nombre_completo.trim(),
				direccion: form.direccion.trim(),
				comuna: form.comuna.trim(),
				telefono: form.telefono.trim(),
				email: form.email.trim()
			};
			if (editingId) await editarTrabajador(editingId, datos);
			else await crearTrabajador({ ...datos, rut: form.rut.trim() });
			showForm = false;
			await load();
		} catch (err: unknown) {
			formError = err instanceof Error ? err.message : 'Error al guardar el trabajador';
		} finally {
			saving = false;
		}
	}

	// Desactivar / reactivar con confirmación (el backend no desactiva a quien
	// todavía tiene equipos o consumibles)
	let estadoTarget = $state<Trabajador | null>(null);
	let estadoError = $state('');
	let cambiandoEstado = $state(false);

	async function cambiarEstado() {
		if (!estadoTarget) return;
		estadoError = '';
		cambiandoEstado = true;
		try {
			await editarTrabajador(estadoTarget.id_trabajador, { activo: !estadoTarget.activo });
			estadoTarget = null;
			await load();
		} catch (err: unknown) {
			estadoError = err instanceof Error ? err.message : 'No se pudo cambiar el estado';
		} finally {
			cambiandoEstado = false;
		}
	}
</script>

<div class="max-w-7xl mx-auto">
	<div class="flex flex-wrap items-center justify-between gap-3 mb-6">
		<div>
			<h1 class="text-xl font-bold text-foreground">Trabajadores</h1>
			<p class="text-sm text-muted">Trabajadores de la empresa que reciben equipos y consumibles</p>
		</div>
		<div class="flex flex-wrap items-center gap-2 sm:gap-3">
			<Button variant="secondary" onclick={load}>
				<RotateCw class="h-4 w-4" />
				Actualizar
			</Button>
			<Button onclick={abrirNuevo}>
				<Plus class="h-4 w-4" />
				Nuevo trabajador
			</Button>
		</div>
	</div>

	<div class="flex flex-wrap items-center gap-2 sm:gap-3 mb-4">
		<div class="flex-1 basis-full sm:basis-64 sm:max-w-sm">
			<SearchInput bind:value={search} placeholder="Buscar por nombre o RUT..." />
		</div>
		<label class="flex items-center gap-2 text-sm text-muted cursor-pointer">
			<input type="checkbox" bind:checked={incluirInactivos} />
			Incluir inactivos
		</label>
	</div>

	{#if error}
		<div class="bg-red-50 border border-red-200 text-destructive rounded-md p-4 text-sm mb-4">{error}</div>
	{/if}

	<div class="bg-white rounded-lg border border-border overflow-hidden">
		{#if loading}
			<div class="p-8 text-center text-sm text-muted">Cargando...</div>
		{:else if trabajadores.length === 0}
			<EmptyState
				message={search ? 'No se encontraron trabajadores con ese criterio.' : 'No hay trabajadores registrados.'}
				action={abrirNuevo}
				actionlabel="Nuevo trabajador"
			/>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full text-sm">
					<thead>
						<tr class="border-b border-border bg-surface/50">
							<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Nombre</th>
							<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">RUT</th>
							<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Contacto</th>
							<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Asignado</th>
							<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Estado</th>
							<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Acciones</th>
						</tr>
					</thead>
					<tbody>
						{#each trabajadores as t, i}
							<tr class="border-b border-border transition-colors hover:bg-surface-alt/50 {i % 2 === 0 ? 'bg-white' : 'bg-surface/30'}">
								<td class="px-4 py-3">
									<a href={`/trabajadores/${t.id_trabajador}`} class="font-medium text-primary hover:underline">{t.nombre_completo}</a>
									<span class="block text-xs text-muted">{t.direccion}{t.comuna ? `, ${t.comuna}` : ''}</span>
								</td>
								<td class="px-4 py-3 text-muted font-mono whitespace-nowrap">{t.rut}</td>
								<td class="px-4 py-3 text-muted">
									<span>{t.telefono}</span>
									{#if t.email}<span class="block text-xs">{t.email}</span>{/if}
								</td>
								<td class="px-4 py-3 text-muted">
									{t.equipos_asignados ?? 0} equipo(s) · {t.consumibles_asignados ?? 0} consumible(s)
								</td>
								<td class="px-4 py-3">
									<Badge variant={t.activo ? 'success' : 'danger'}>{t.activo ? 'Activo' : 'Inactivo'}</Badge>
								</td>
								<td class="px-4 py-3 whitespace-nowrap">
									<a href={`/trabajadores/${t.id_trabajador}`} class="inline-block text-primary hover:text-primary/80" title="Ver asignaciones">
										<Eye class="h-4 w-4" />
									</a>
									<button onclick={() => abrirEdicion(t)} class="ml-3 text-primary hover:text-primary/80 transition-colors" title="Editar trabajador">
										<Pencil class="h-4 w-4" />
									</button>
									<button
										onclick={() => { estadoTarget = t; estadoError = ''; }}
										class="ml-3 transition-colors {t.activo ? 'text-destructive hover:text-destructive/80' : 'text-accent hover:text-accent-hover'}"
										title={t.activo ? 'Desactivar trabajador' : 'Reactivar trabajador'}
									>
										{#if t.activo}<PowerOff class="h-4 w-4" />{:else}<Power class="h-4 w-4" />{/if}
									</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</div>
</div>

<Modal
	title={estadoTarget?.activo ? 'Desactivar trabajador' : 'Reactivar trabajador'}
	open={estadoTarget !== null}
	onclose={() => (estadoTarget = null)}
>
	{#if estadoTarget}
		<div class="space-y-4">
			{#if estadoError}
				<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{estadoError}</div>
			{/if}
			<p class="text-sm text-foreground">
				{#if estadoTarget.activo}
					¿Desactivar a <strong>{estadoTarget.nombre_completo}</strong> ({estadoTarget.rut})? No podrá recibir equipos
					ni consumibles nuevos. Su historial se conserva.
				{:else}
					¿Reactivar a <strong>{estadoTarget.nombre_completo}</strong> ({estadoTarget.rut})?
				{/if}
			</p>
			<div class="flex justify-end gap-2">
				<Button variant="secondary" onclick={() => (estadoTarget = null)}>Cancelar</Button>
				<Button variant={estadoTarget.activo ? 'destructive' : 'primary'} onclick={cambiarEstado} disabled={cambiandoEstado}>
					{cambiandoEstado ? 'Guardando...' : estadoTarget.activo ? 'Desactivar' : 'Reactivar'}
				</Button>
			</div>
		</div>
	{/if}
</Modal>

<Modal title={editingId ? 'Editar trabajador' : 'Nuevo trabajador'} open={showForm} onclose={() => (showForm = false)}>
	<form onsubmit={(e: Event) => { e.preventDefault(); guardar(); }} class="space-y-4">
		{#if formError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">{formError}</div>
		{/if}

		<FormField label="RUT" name="trab_rut" required helper={editingId ? 'El RUT no es editable' : 'Formato: XXXXXXXX-X (con dígito verificador)'}>
			<input
				id="trab_rut" type="text" required
				bind:value={form.rut}
				disabled={editingId !== null}
				pattern={rutPattern}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary font-mono disabled:opacity-60"
				placeholder="Ej: 12345678-5"
			/>
		</FormField>

		<FormField label="Nombre completo" name="trab_nombre" required helper="2–80 caracteres">
			<input
				id="trab_nombre" type="text" required minlength={2} maxlength={80}
				bind:value={form.nombre_completo}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
			/>
		</FormField>

		<FormField label="Dirección principal" name="trab_dir" required helper="5–100 caracteres">
			<input
				id="trab_dir" type="text" required minlength={5} maxlength={100}
				bind:value={form.direccion}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
			/>
		</FormField>

		<FormField label="Comuna" name="trab_comuna" helper="Opcional">
			<input
				id="trab_comuna" type="text" maxlength={60}
				bind:value={form.comuna}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
			/>
		</FormField>

		<FormField label="Teléfono" name="trab_tel" required helper="8–15 dígitos">
			<input
				id="trab_tel" type="tel" required pattern={telPattern}
				bind:value={form.telefono}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
				placeholder="Ej: 912345678"
			/>
		</FormField>

		<FormField label="Correo electrónico" name="trab_email" helper="Opcional">
			<input
				id="trab_email" type="email" maxlength={120}
				bind:value={form.email}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
			/>
		</FormField>

		<div class="flex justify-end gap-2 pt-2">
			<Button variant="secondary" onclick={() => (showForm = false)}>Cancelar</Button>
			<Button type="submit" disabled={saving}>{saving ? 'Guardando...' : 'Guardar'}</Button>
		</div>
	</form>
</Modal>
