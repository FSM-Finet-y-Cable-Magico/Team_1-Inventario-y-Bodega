<script lang="ts">
	import { ROLES_POR_RUTA } from '$lib/permisos-rutas';
	import {
		LayoutDashboard,
		Users,
		Package,
		Wrench,
		Warehouse,
		Truck,
		ArrowLeftRight,
		Ban,
		HandCoins,
		ScrollText,
		LogOut,
		PanelLeftClose,
		PanelLeft,
		Building2,
		BarChart3,
		ClipboardList,
		ClipboardCheck,
		Smartphone,
		Contact,
		ScanBarcode,
		MessageSquarePlus
	} from '@lucide/svelte';
	import { authStore, userRoles } from '$lib/stores/auth';
	import { menuMovil } from '$lib/stores/menu';
	import { featureFlags, rutaDisponible } from '$lib/stores/feature-flags';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { logout as apiLogout } from '$lib/api/index';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	type RolNombre = 'ADMIN' | 'ADMIN_BODEGA' | 'TECNICO_TERRENO';

	interface NavItem {
		label: string;
		icon: typeof Building2;
		path: string;
		roles: RolNombre[];
		// Solo en celular (p. ej. el escáner con la cámara)
		soloMovil?: boolean;
		// Acceso destacado, fijo al pie del menú (Solicitudes de desarrollo)
		destacado?: boolean;
	}

	const navItems: NavItem[] = [
		{ label: 'Escanear', icon: ScanBarcode, path: '/escanear', roles: ROLES_POR_RUTA['/escanear'], soloMovil: true },
		{ label: 'Dashboard', icon: LayoutDashboard, path: '/dashboard', roles: ROLES_POR_RUTA['/dashboard'] },
		// CU-61: vista móvil del técnico (trabajos del día + inventario personal)
		{ label: 'Mi jornada', icon: Smartphone, path: '/jornada', roles: ROLES_POR_RUTA['/jornada'] },
		{ label: 'Usuarios', icon: Users, path: '/usuarios', roles: ROLES_POR_RUTA['/usuarios'] },
		{ label: 'Catálogo', icon: Package, path: '/catalogo', roles: ROLES_POR_RUTA['/catalogo'] },
		{ label: 'Unidades', icon: Wrench, path: '/unidades', roles: ROLES_POR_RUTA['/unidades'] },
		{ label: 'Bodegas', icon: Warehouse, path: '/bodegas', roles: ROLES_POR_RUTA['/bodegas'] },
		// CU-97: toma de inventario físico
		{ label: 'Toma de inventario', icon: ClipboardCheck, path: '/tomas-inventario', roles: ROLES_POR_RUTA['/tomas-inventario'] },
		{ label: 'Salidas', icon: Truck, path: '/salidas', roles: ROLES_POR_RUTA['/salidas'] },
		// sc-119: trabajadores de la empresa (flag 'trabajadores')
		{ label: 'Trabajadores', icon: Contact, path: '/trabajadores', roles: ROLES_POR_RUTA['/trabajadores'] },
		{ label: 'Transferencias', icon: ArrowLeftRight, path: '/transferencias', roles: ROLES_POR_RUTA['/transferencias'] },
		// CU-78: bandeja de solicitudes de baja definitiva
		{ label: 'Bajas', icon: Ban, path: '/bajas', roles: ROLES_POR_RUTA['/bajas'] },
		// CU-81: préstamos externos de equipos
		{ label: 'Préstamos', icon: HandCoins, path: '/prestamos', roles: ROLES_POR_RUTA['/prestamos'] },
		{ label: 'Proveedores', icon: Truck, path: '/proveedores', roles: ROLES_POR_RUTA['/proveedores'] },
		{ label: 'Órdenes de ingreso', icon: ClipboardList, path: '/ordenes-ingreso', roles: ROLES_POR_RUTA['/ordenes-ingreso'] },
		{ label: 'Auditoría', icon: ScrollText, path: '/auditoria', roles: ROLES_POR_RUTA['/auditoria'] },
		{ label: 'Reportes', icon: BarChart3, path: '/reportes', roles: ROLES_POR_RUTA['/reportes'] },
		// Solicitudes de desarrollo: errores, cambios de reglas y funcionalidades (Shortcut)
		{ label: 'Solicitudes de desarrollo', icon: MessageSquarePlus, path: '/solicitudes', roles: ROLES_POR_RUTA['/solicitudes'], destacado: true },
	];

	// Menú angosto, solo en escritorio. En celular es un panel que se abre desde el encabezado
	let angosto = $state(false);
	let esMovil = $state(false);
	const collapsed = $derived(angosto && !esMovil);

	$effect(() => {
		const consulta = window.matchMedia('(max-width: 767px)');
		const actualizar = () => (esMovil = consulta.matches);
		actualizar();
		consulta.addEventListener('change', actualizar);
		return () => consulta.removeEventListener('change', actualizar);
	});

	// Al cambiar de página se cierra el panel
	$effect(() => {
		$page.url.pathname;
		menuMovil.set(false);
	});

	let roles: RolNombre[] = [];
	userRoles.subscribe((r) => (roles = r));

	// sc-118: además del rol, se ocultan los módulos desactivados para la empresa
	const visibleItems = $derived(
		navItems.filter(
			(item) => item.roles.some((r) => roles.includes(r)) && rutaDisponible(item.path, $featureFlags)
		)
	);

	const itemsLista = $derived(visibleItems.filter((item) => !item.destacado));
	const itemsDestacados = $derived(visibleItems.filter((item) => item.destacado));

	function isActive(path: string) {
		return $page.url.pathname.startsWith(path);
	}

	// CU-12: cerrar sesión requiere confirmación explícita
	let showLogoutConfirm = $state(false);

	async function handleLogout() {
		showLogoutConfirm = false;
		try { await apiLogout('manual'); } catch { /* ignore */ }
		authStore.logout();
		goto('/login');
	}
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') menuMovil.set(false); }} />

{#if $menuMovil}
	<button class="fixed inset-0 z-30 bg-black/40 md:hidden" onclick={() => menuMovil.set(false)} aria-label="Cerrar menú" tabindex={-1}></button>
{/if}

<aside
	class="bg-white border-r border-border flex flex-col shrink-0 transition-all duration-200
		fixed inset-y-0 left-0 z-40 w-[280px] md:static {collapsed ? 'md:w-[60px]' : 'md:w-[240px]'}
		{$menuMovil ? 'shadow-xl' : 'invisible -translate-x-full md:visible md:translate-x-0'}"
>
	<div class="flex items-center h-14 px-4 border-b border-border">
		{#if !collapsed}
			<div class="flex items-center gap-2 flex-1 min-w-0">
				<Building2 class="h-5 w-5 text-accent shrink-0" />
				<span class="text-sm font-semibold text-primary truncate">Inventario</span>
			</div>
		{:else}
			<Building2 class="h-5 w-5 text-accent mx-auto" />
		{/if}
		<button
			onclick={() => (esMovil ? menuMovil.set(false) : (angosto = !angosto))}
			class="p-1 rounded-md hover:bg-surface-alt text-muted hover:text-foreground transition-colors shrink-0"
			aria-label={esMovil ? 'Cerrar menú' : collapsed ? 'Expandir menú' : 'Colapsar menú'}
		>
			{#if collapsed}
				<PanelLeft class="h-4 w-4" />
			{:else}
				<PanelLeftClose class="h-4 w-4" />
			{/if}
		</button>
	</div>

	<nav class="flex-1 py-2 overflow-y-auto space-y-0.5 px-2">
		{#each itemsLista as item}
			<a
				href={item.path}
				title={collapsed ? item.label : undefined}
				aria-current={isActive(item.path) ? 'page' : undefined}
				class="items-center gap-3 px-3 py-2.5 md:py-2 rounded-md text-sm transition-colors {item.soloMovil ? 'flex md:hidden' : 'flex'}"
				class:bg-surface-alt={isActive(item.path)}
				class:text-accent={isActive(item.path)}
				class:font-medium={isActive(item.path)}
				class:text-foreground={!isActive(item.path)}
				class:hover:bg-surface-alt={!isActive(item.path)}
			>
				<item.icon class="h-4 w-4 shrink-0" />
				{#if !collapsed}
					<span class="truncate">{item.label}</span>
				{/if}
			</a>
		{/each}
	</nav>

	{#each itemsDestacados as item}
		<div class="border-t border-border p-2">
			<a
				href={item.path}
				title={collapsed ? item.label : undefined}
				aria-current={isActive(item.path) ? 'page' : undefined}
				class="flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm font-medium shadow-sm transition-colors
					{collapsed ? 'justify-center px-0' : ''}
					{isActive(item.path)
					? 'border-accent bg-accent text-white hover:bg-accent-hover'
					: 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:border-accent hover:bg-emerald-100'}"
			>
				<item.icon class="h-4 w-4 shrink-0" />
				{#if !collapsed}
					<span class="min-w-0 flex-1 leading-tight">{item.label}</span>
				{/if}
			</a>
		</div>
	{/each}

	<div class="border-t border-border p-2">
		<button
			onclick={() => (showLogoutConfirm = true)}
			class="flex items-center gap-3 w-full px-3 py-2 rounded-md text-sm text-muted hover:text-destructive hover:bg-red-50 transition-colors"
		>
			<LogOut class="h-4 w-4 shrink-0" />
			{#if !collapsed}
				<span>Cerrar sesión</span>
			{/if}
		</button>
	</div>
</aside>

<!-- CU-12: confirmación de cierre de sesión -->
<ConfirmDialog
	open={showLogoutConfirm}
	title="Cerrar sesión"
	message="¿Está seguro que desea cerrar su sesión?"
	confirmlabel="Confirmar"
	cancellabel="Cancelar"
	onconfirm={handleLogout}
	oncancel={() => (showLogoutConfirm = false)}
/>
