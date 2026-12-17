import { writable } from 'svelte/store';

// Menú lateral abierto en celular (en escritorio está siempre visible)
export const menuMovil = writable(false);
