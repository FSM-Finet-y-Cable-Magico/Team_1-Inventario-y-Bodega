// Interpreta lo leído de la etiqueta de un equipo. Una misma etiqueta suele traer
// varios códigos (serie, MAC, EAN del producto), así que cada lectura se clasifica.

export type TipoLectura = 'serie' | 'mac' | 'producto';
export interface Lectura {
	valor: string;
	tipo: TipoLectura;
}

// Mismo formato de número de serie que valida el backend (CU-28)
const SERIE = /^[A-Z0-9-]{4,30}$/;
const MAC_SEPARADA = /^([0-9A-F]{2}[:-]){5}[0-9A-F]{2}$/;
const FORMATOS_PRODUCTO = ['EAN13', 'EAN8', 'UPCA', 'UPCE'];
// Códigos con texto, p. ej. un QR "SN:ABC123;MAC:A1B2C3D4E5F6"
const ETIQUETADO =
	/(?:^|[\s;,|])(?:[A-Z]+ )?(S\/?N|SERIAL(?: ?(?:NO|NUMBER))?|SERIE|MAC(?: ?(?:ID|ADDRESS))?)\.?\s*[:=#]\s*([A-Z0-9:-]+)/g;

function normalizarMac(texto: string): string | null {
	if (MAC_SEPARADA.test(texto)) return texto.replace(/-/g, ':');
	// Sin separadores se exige al menos una letra: 12 dígitos puros suelen ser una serie
	if (/^[0-9A-F]{12}$/.test(texto) && /[A-F]/.test(texto)) return texto.match(/../g)!.join(':');
	return null;
}

export function interpretarCodigo(texto: string, formato = ''): Lectura[] {
	const t = texto.trim().toUpperCase();
	if (!t) return [];
	if (FORMATOS_PRODUCTO.includes(formato.toUpperCase().replace(/[^A-Z0-9]/g, '')))
		return [{ valor: t, tipo: 'producto' }];

	const mac = normalizarMac(t);
	if (mac) return [{ valor: mac, tipo: 'mac' }];

	const pares = [...t.matchAll(ETIQUETADO)].flatMap(([, campo, valor]): Lectura[] => {
		if (campo.startsWith('MAC')) {
			const m = normalizarMac(valor) ?? (/^[0-9A-F]{12}$/.test(valor) ? valor.match(/../g)!.join(':') : null);
			return m ? [{ valor: m, tipo: 'mac' }] : [];
		}
		return SERIE.test(valor) ? [{ valor, tipo: 'serie' }] : [];
	});
	if (pares.length) return pares;

	return SERIE.test(t) ? [{ valor: t, tipo: 'serie' }] : [];
}
