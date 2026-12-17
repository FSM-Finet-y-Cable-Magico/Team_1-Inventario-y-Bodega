<script lang="ts">
	import { onMount } from 'svelte';
	import { getProveedores, createProveedor, editProveedor, getCatalog, desactivarProveedor, reactivarProveedor } from '$lib/api/index';
	import type { Proveedor, TipoEquipo } from '$lib/types';
	import { userRoles } from '$lib/stores/auth';
	import SearchInput from '$lib/components/SearchInput.svelte';
	import Button from '$lib/components/Button.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import FormField from '$lib/components/FormField.svelte';
	import Badge from '$lib/components/Badge.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import { Plus, RotateCw, Pencil, Power, PowerOff } from '@lucide/svelte';

	let proveedores = $state<Proveedor[]>([]);
	let tiposEquipo = $state<TipoEquipo[]>([]);
	let loading = $state(true);
	let error = $state('');
	let search = $state('');

	let showCreate = $state(false);
	let createForm = $state({
		nombre_comercial: '',
		rut: '',
		nombre_contacto: '',
		telefono: '',
		email: '',
		ids_tipos_equipo: [] as number[]
	});
	let createError = $state('');
	let creating = $state(false);

	// CU-50: estado del modal de edición
	let showEdit = $state(false);
	let editingId = $state<number | null>(null);
	let editForm = $state({
		nombre_comercial: '',
		rut: '',
		nombre_contacto: '',
		telefono: '',
		email: '',
		ids_tipos_equipo: [] as number[]
	});
	let editError = $state('');
	let editing = $state(false);

	const rutPattern = '^\\d{7,8}-[\\dKk]$';
	const telPattern = '^\\d{8,15}$';

	// CU-51: ADMIN_BODEGA puede ver el listado pero no crear ni editar
	const puedeCrearEditar = $derived($userRoles.some((r) => ['ADMIN'].includes(r)));

	async function load() {
		loading = true;
		error = '';
		try {
			proveedores = await getProveedores({ buscar: search || undefined });
		} catch (err: unknown) {
			error = err instanceof Error ? err.message : 'Error al cargar proveedores';
		} finally {
			loading = false;
		}
	}

	onMount(async () => {
		load();
		try {
			tiposEquipo = (await getCatalog({ activo: true })) as TipoEquipo[];
		} catch { /* sin permiso */ }
	});

	$effect(() => { search; load(); });

	function toggleTipoEquipo(id: number) {
		if (createForm.ids_tipos_equipo.includes(id)) {
			createForm.ids_tipos_equipo = createForm.ids_tipos_equipo.filter((x) => x !== id);
		} else {
			createForm.ids_tipos_equipo = [...createForm.ids_tipos_equipo, id];
		}
	}

	// CU-50: abrir modal de edición con datos actuales del proveedor
	function openEdit(p: Proveedor) {
		editingId = p.id_proveedor;
		editForm = {
			nombre_comercial: p.nombre_comercial,
			rut: p.rut,
			nombre_contacto: p.nombre_contacto ?? '',
			telefono: p.telefono ?? '',
			email: p.email ?? '',
			ids_tipos_equipo: p.tipos_equipo.map((te) => te.id_tipo_equipo)
		};
		editError = '';
		showEdit = true;
	}

	// CU-50: toggle tipos de equipo en formulario de edición
	function toggleTipoEquipoEdit(id: number) {
		if (editForm.ids_tipos_equipo.includes(id)) {
			editForm.ids_tipos_equipo = editForm.ids_tipos_equipo.filter((x) => x !== id);
		} else {
			editForm.ids_tipos_equipo = [...editForm.ids_tipos_equipo, id];
		}
	}

	// CU-98: desactivar o reactivar, con confirmación previa
	let estadoTarget = $state<Proveedor | null>(null);
	let estadoError = $state('');
	let cambiandoEstado = $state(false);

	function openEstado(p: Proveedor) {
		estadoTarget = p;
		estadoError = '';
	}

	async function handleEstado() {
		if (!estadoTarget) return;
		estadoError = '';
		cambiandoEstado = true;
		try {
			if (estadoTarget.activa) await desactivarProveedor(estadoTarget.id_proveedor);
			else await reactivarProveedor(estadoTarget.id_proveedor);
			estadoTarget = null;
			await load();
		} catch (err: unknown) {
			estadoError = err instanceof Error ? err.message : 'No se pudo cambiar el estado del proveedor';
		} finally {
			cambiandoEstado = false;
		}
	}

	// CU-50: enviar edición
	async function handleEdit() {
		editError = '';
		editing = true;
		try {
			const payload: Record<string, unknown> = {
				nombre_comercial: editForm.nombre_comercial,
				rut: editForm.rut,
				nombre_contacto: editForm.nombre_contacto || null,
				telefono: editForm.telefono || null,
				email: editForm.email || null,
				ids_tipos_equipo: editForm.ids_tipos_equipo
			};
			await editProveedor(editingId!, payload);
			showEdit = false;
			await load();
		} catch (err: unknown) {
			editError = err instanceof Error ? err.message : 'Error al editar proveedor';
		} finally {
			editing = false;
		}
	}

	async function handleCreate() {
		createError = '';
		creating = true;
		try {
			const payload: Record<string, unknown> = {
				nombre_comercial: createForm.nombre_comercial,
				rut: createForm.rut,
			};
			if (createForm.nombre_contacto) payload.nombre_contacto = createForm.nombre_contacto;
			if (createForm.telefono) payload.telefono = createForm.telefono;
			if (createForm.email) payload.email = createForm.email;
			if (createForm.ids_tipos_equipo.length > 0) payload.ids_tipos_equipo = createForm.ids_tipos_equipo;

			await createProveedor(payload as any);
			showCreate = false;
			createForm = {
				nombre_comercial: '',
				rut: '',
				nombre_contacto: '',
				telefono: '',
				email: '',
				ids_tipos_equipo: []
			};
			await load();
		} catch (err: unknown) {
			createError = err instanceof Error ? err.message : 'Error al crear proveedor';
		} finally {
			creating = false;
		}
	}
</script>

<div class="max-w-7xl mx-auto">
	<div class="flex flex-wrap items-center justify-between gap-3 mb-6">
		<h1 class="text-xl font-bold text-foreground">Proveedores</h1>
		<div class="flex flex-wrap items-center gap-2 sm:gap-3">
			<Button variant="secondary" onclick={load}>
				<RotateCw class="h-4 w-4" />
				Actualizar
			</Button>
			<!-- CU-51: botón "Nuevo proveedor" oculto para ADMIN_BODEGA -->
			{#if puedeCrearEditar}
				<Button onclick={() => (showCreate = true)}>
					<Plus class="h-4 w-4" />
					Nuevo proveedor
				</Button>
			{/if}
		</div>
	</div>

	<div class="flex flex-wrap items-center gap-2 sm:gap-3 mb-4">
		<div class="flex-1 basis-full sm:basis-64 sm:max-w-sm">
			<SearchInput bind:value={search} placeholder="Buscar por nombre o RUT..." />
		</div>
	</div>

	{#if error}
		<div class="bg-red-50 border border-red-200 text-destructive rounded-md p-4 text-sm mb-4">{error}</div>
	{/if}

	<div class="bg-white rounded-lg border border-border overflow-hidden">
		{#if loading}
			<div class="p-8 text-center text-sm text-muted">Cargando...</div>
		{:else if proveedores.length === 0}
			<!-- CU-51: mensaje exacto de la excepción; acción solo para roles con permiso de crear -->
			<EmptyState
				message={search ? 'No se encontraron proveedores con ese criterio.' : 'No se encontraron proveedores.'}
				action={puedeCrearEditar ? () => (showCreate = true) : undefined}
				actionlabel={puedeCrearEditar ? 'Nuevo proveedor' : undefined}
			/>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full text-sm">
					<thead>
						<tr class="border-b border-border bg-surface/50">
							<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Nombre comercial</th>
							<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">RUT</th>
							<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Contacto</th>
							<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Tipos de equipo</th>
							<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Estado</th>
								{#if puedeCrearEditar}
									<th class="text-left px-4 py-3 font-medium text-muted text-xs uppercase tracking-wider">Acciones</th>
								{/if}
						</tr>
					</thead>
					<tbody>
						{#each proveedores as p, i}
							<tr class="border-b border-border transition-colors hover:bg-surface-alt/50 {i % 2 === 0 ? 'bg-white' : 'bg-surface/30'}">
								<td class="px-4 py-3 font-medium text-foreground">{p.nombre_comercial}</td>
								<td class="px-4 py-3 text-muted font-mono">{p.rut}</td>
								<td class="px-4 py-3 text-muted">
									{#if p.nombre_contacto}
										<span>{p.nombre_contacto}</span>
										{#if p.telefono}<span class="block text-xs">{p.telefono}</span>{/if}
										{#if p.email}<span class="block text-xs">{p.email}</span>{/if}
									{:else}
										<span class="text-xs italic">Sin contacto</span>
									{/if}
								</td>
								<td class="px-4 py-3">
									{#if p.tipos_equipo.length > 0}
										<div class="flex flex-wrap gap-1">
											{#each p.tipos_equipo as te}
												<Badge>{te.nombre}</Badge>
											{/each}
										</div>
									{:else}
										<span class="text-xs text-muted italic">Sin especificar</span>
									{/if}
								</td>
								<td class="px-4 py-3">
									<Badge variant={p.activa ? 'success' : 'danger'}>
										{p.activa ? 'Activo' : 'Inactivo'}
									</Badge>
								</td>
								<!-- CU-50/CU-51: columna acciones visible solo para ADMIN -->
								{#if puedeCrearEditar}
									<td class="px-4 py-3">
										<button
											onclick={() => openEdit(p)}
											class="text-primary hover:text-primary/80 transition-colors"
											title="Editar proveedor"
										>
											<Pencil class="h-4 w-4" />
										</button>
										<!-- CU-98: desactivar / reactivar -->
										<button
											onclick={() => openEstado(p)}
											class="ml-3 transition-colors {p.activa ? 'text-destructive hover:text-destructive/80' : 'text-accent hover:text-accent-hover'}"
											title={p.activa ? 'Desactivar proveedor' : 'Reactivar proveedor'}
										>
											{#if p.activa}<PowerOff class="h-4 w-4" />{:else}<Power class="h-4 w-4" />{/if}
										</button>
									</td>
								{/if}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</div>
</div>

<!-- CU-98: confirmación de desactivar / reactivar -->
<Modal
	title={estadoTarget?.activa ? 'Desactivar proveedor' : 'Reactivar proveedor'}
	open={estadoTarget !== null}
	onclose={() => (estadoTarget = null)}
>
	{#if estadoTarget}
		<div class="space-y-4">
			{#if estadoError}
				<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">
					{estadoError}
				</div>
			{/if}
			<p class="text-sm text-foreground">
				{#if estadoTarget.activa}
					¿Desactivar a <strong>{estadoTarget.nombre_comercial}</strong> ({estadoTarget.rut})? No podrá
					usarse en órdenes de ingreso nuevas. Su historial se conserva.
				{:else}
					¿Reactivar a <strong>{estadoTarget.nombre_comercial}</strong> ({estadoTarget.rut})? Volverá a
					estar disponible en las órdenes de ingreso.
				{/if}
			</p>
			<div class="flex justify-end gap-2">
				<Button variant="secondary" onclick={() => (estadoTarget = null)}>Cancelar</Button>
				<Button
					variant={estadoTarget.activa ? 'destructive' : 'primary'}
					onclick={handleEstado}
					disabled={cambiandoEstado}
				>
					{cambiandoEstado ? 'Guardando...' : estadoTarget.activa ? 'Desactivar' : 'Reactivar'}
				</Button>
			</div>
		</div>
	{/if}
</Modal>

<!-- CU-49: modal nuevo proveedor -->
<Modal title="Nuevo proveedor" open={showCreate} onclose={() => (showCreate = false)}>
	<form onsubmit={(e: Event) => { e.preventDefault(); handleCreate(); }} class="space-y-4">
		{#if createError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">
				{createError}
			</div>
		{/if}

		<FormField label="Nombre comercial" name="nc" required helper="3–100 caracteres">
			<input
				id="nc" type="text" required
				bind:value={createForm.nombre_comercial}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
				placeholder="Ej: Distribuidora TechNet"
				minlength={3} maxlength={100}
			/>
		</FormField>

		<FormField label="RUT" name="rut" required helper="Formato: XXXXXXXX-X (con dígito verificador)">
			<input
				id="rut" type="text" required
				bind:value={createForm.rut}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary font-mono"
				placeholder="Ej: 76543210-K"
				pattern={rutPattern}
			/>
		</FormField>

		<FormField label="Nombre de contacto" name="ncontacto" helper="Opcional, 2–80 caracteres">
			<input
				id="ncontacto" type="text"
				bind:value={createForm.nombre_contacto}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
				placeholder="Ej: Juan Pérez"
				minlength={2} maxlength={80}
			/>
		</FormField>

		<FormField label="Teléfono" name="tel" helper="Opcional, 8–15 dígitos">
			<input
				id="tel" type="tel"
				bind:value={createForm.telefono}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
				placeholder="Ej: 56912345678"
				pattern={telPattern}
			/>
		</FormField>

		<FormField label="Correo electrónico" name="email" helper="Opcional">
			<input
				id="email" type="email"
				bind:value={createForm.email}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
				placeholder="Ej: contacto@proveedor.cl"
			/>
		</FormField>

		<!-- CU-49: tipos de equipo suministrados (selección múltiple del catálogo, opcional) -->
		{#if tiposEquipo.length > 0}
			<FormField label="Tipos de equipo suministrados" name="tipos" helper="Opcional — selección múltiple">
				<div class="border border-border rounded-md p-3 max-h-40 overflow-y-auto space-y-1">
					{#each tiposEquipo as te}
						<label class="flex items-center gap-2 cursor-pointer text-sm hover:bg-surface-alt/50 rounded px-1 py-0.5">
							<input
								type="checkbox"
								checked={createForm.ids_tipos_equipo.includes(te.id_tipo_equipo)}
								onchange={() => toggleTipoEquipo(te.id_tipo_equipo)}
								class="rounded border-border"
							/>
							<span>{te.nombre}</span>
						</label>
					{/each}
				</div>
			</FormField>
		{/if}

		<div class="flex justify-end gap-3 pt-2">
			<Button variant="secondary" onclick={() => (showCreate = false)} type="button">Cancelar</Button>
			<Button type="submit" loading={creating}>Crear proveedor</Button>
		</div>
	</form>
</Modal>

<!-- CU-50: modal editar proveedor -->
<Modal title="Editar proveedor" open={showEdit} onclose={() => (showEdit = false)}>
	<form onsubmit={(e: Event) => { e.preventDefault(); handleEdit(); }} class="space-y-4">
		{#if editError}
			<div class="bg-red-50 border border-red-200 text-destructive text-sm rounded-md px-3 py-2">
				{editError}
			</div>
		{/if}

		<FormField label="Nombre comercial" name="nc_edit" required helper="3–100 caracteres">
			<input
				id="nc_edit" type="text" required
				bind:value={editForm.nombre_comercial}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
				minlength={3} maxlength={100}
			/>
		</FormField>

		<FormField label="RUT" name="rut_edit" required helper="Formato: XXXXXXXX-X (con dígito verificador)">
			<input
				id="rut_edit" type="text" required
				bind:value={editForm.rut}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary font-mono"
				pattern={rutPattern}
			/>
		</FormField>

		<FormField label="Nombre de contacto" name="ncontacto_edit" helper="Opcional, 2–80 caracteres">
			<input
				id="ncontacto_edit" type="text"
				bind:value={editForm.nombre_contacto}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
				minlength={2} maxlength={80}
			/>
		</FormField>

		<FormField label="Teléfono" name="tel_edit" helper="Opcional, 8–15 dígitos">
			<input
				id="tel_edit" type="tel"
				bind:value={editForm.telefono}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
				pattern={telPattern}
			/>
		</FormField>

		<FormField label="Correo electrónico" name="email_edit" helper="Opcional">
			<input
				id="email_edit" type="email"
				bind:value={editForm.email}
				class="w-full px-3 py-2 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
			/>
		</FormField>

		<!-- CU-50: tipos de equipo suministrados (selección múltiple del catálogo, opcional) -->
		{#if tiposEquipo.length > 0}
			<FormField label="Tipos de equipo suministrados" name="tipos_edit" helper="Opcional — selección múltiple">
				<div class="border border-border rounded-md p-3 max-h-40 overflow-y-auto space-y-1">
					{#each tiposEquipo as te}
						<label class="flex items-center gap-2 cursor-pointer text-sm hover:bg-surface-alt/50 rounded px-1 py-0.5">
							<input
								type="checkbox"
								checked={editForm.ids_tipos_equipo.includes(te.id_tipo_equipo)}
								onchange={() => toggleTipoEquipoEdit(te.id_tipo_equipo)}
								class="rounded border-border"
							/>
							<span>{te.nombre}</span>
						</label>
					{/each}
				</div>
			</FormField>
		{/if}

		<div class="flex justify-end gap-3 pt-2">
			<Button variant="secondary" onclick={() => (showEdit = false)} type="button">Cancelar</Button>
			<Button type="submit" loading={editing}>Guardar cambios</Button>
		</div>
	</form>
</Modal>
