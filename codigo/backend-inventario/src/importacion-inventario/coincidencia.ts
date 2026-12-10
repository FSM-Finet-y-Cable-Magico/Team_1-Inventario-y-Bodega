import { normalizarTexto } from './campos';

// Reconocimiento flexible de nombres (bodegas y tipos de equipo) escritos de
// otra forma en la planilla: tildes, mayúsculas, guiones, puntos, espacios,
// palabras genéricas ("Bodega", "de") y errores de tipeo menores.
//
// Reglas, en orden:
//  1. igual sin tildes/mayúsculas/signos ("bodega-finet central" = "Bodega Finet Central"):
//     se toma como exacta
//  2. igual sin palabras genéricas ("Central" = "Bodega Central")
//  3. todas las palabras del texto están en UN solo candidato ("Finet Central")
//  4. error de tipeo menor (distancia de edición ≤ 20 % del largo, mínimo 1)
// En 2–4 los números deben coincidir exactos ("Bodega 2" nunca es "Bodega 3";
// "AX3000" nunca es "AX3600"). Si más de un candidato calza en el mismo paso,
// es ambiguo y no se elige ninguno.

const PALABRAS_GENERICAS = new Set([
  'bodega',
  'bod',
  'bdg',
  'almacen',
  'deposito',
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'y',
]);

export type Coincidencia<T> =
  | { tipo: 'exacta'; item: T }
  | { tipo: 'aproximada'; item: T }
  | { tipo: 'ambigua'; opciones: T[] }
  | { tipo: 'ninguna'; sugerencia: T | null };

function palabras(texto: string): string[] {
  return normalizarTexto(texto)
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim()
    .split(' ')
    .filter((p) => p);
}

function compacto(texto: string): string {
  return palabras(texto).join('');
}

function significativas(texto: string): string[] {
  return palabras(texto).filter((p) => !PALABRAS_GENERICAS.has(p));
}

function numeros(texto: string): string {
  return (normalizarTexto(texto).match(/\d+/g) ?? [])
    .map((n) => String(Number(n)))
    .join(',');
}

export function distanciaEdicion(a: string, b: string): number {
  if (a === b) return 0;
  let previa = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const actual = [i];
    for (let j = 1; j <= b.length; j++) {
      actual[j] = Math.min(
        previa[j] + 1,
        actual[j - 1] + 1,
        previa[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previa = actual;
  }
  return previa[b.length];
}

function unico<T>(
  lista: T[],
): { tipo: 'aproximada'; item: T } | { tipo: 'ambigua'; opciones: T[] } | null {
  if (lista.length === 1) return { tipo: 'aproximada', item: lista[0] };
  if (lista.length > 1) return { tipo: 'ambigua', opciones: lista };
  return null;
}

export function buscarCoincidencia<T>(
  texto: string,
  candidatos: T[],
  nombre: (c: T) => string,
): Coincidencia<T> {
  const buscado = normalizarTexto(texto);
  const exactas = candidatos.filter(
    (c) => normalizarTexto(nombre(c)) === buscado,
  );
  if (exactas.length === 1) return { tipo: 'exacta', item: exactas[0] };
  if (exactas.length > 1) return { tipo: 'ambigua', opciones: exactas };

  // 1. sin signos ni espacios
  const comp = compacto(texto);
  if (!comp) return { tipo: 'ninguna', sugerencia: null };
  // Solo cambian mayúsculas, tildes, signos o espacios: es el mismo nombre
  const r1 = candidatos.filter((c) => compacto(nombre(c)) === comp);
  if (r1.length === 1) return { tipo: 'exacta', item: r1[0] };
  if (r1.length > 1) return { tipo: 'ambigua', opciones: r1 };

  const num = numeros(texto);
  const mismosNumeros = candidatos.filter((c) => numeros(nombre(c)) === num);

  // 2. sin palabras genéricas
  const sig = significativas(texto);
  const sigTexto = sig.join('');
  if (sigTexto) {
    const r2 = unico(
      mismosNumeros.filter(
        (c) => significativas(nombre(c)).join('') === sigTexto,
      ),
    );
    if (r2) return r2;

    // 3. todas las palabras significativas están en un solo candidato
    const r3 = unico(
      mismosNumeros.filter((c) => {
        const delCandidato = new Set(significativas(nombre(c)));
        return sig.every((p) => delCandidato.has(p));
      }),
    );
    if (r3) return r3;
  }

  // 4. error de tipeo menor sobre el texto compacto, con y sin palabras
  // genéricas ("Bdg Finet Centrl" ≈ "Bodega Finet Central")
  const variantes: [string, (c: T) => string][] = [
    [comp, (c) => compacto(nombre(c))],
    [sigTexto, (c) => significativas(nombre(c)).join('')],
  ];
  for (const [texto, de] of variantes) {
    if (!texto) continue;
    const conDistancia = mismosNumeros
      .map((c) => ({ c, d: distanciaEdicion(texto, de(c)) }))
      .sort((a, b) => a.d - b.d);
    const limite = Math.max(1, Math.floor(texto.length * 0.2));
    const cercanos = conDistancia.filter(
      (x) => x.d <= limite && x.d === conDistancia[0].d,
    );
    const r4 = unico(cercanos.map((x) => x.c));
    if (r4) return r4;
  }

  // Sin coincidencia: se sugiere el más parecido si no está demasiado lejos
  // (comparando sin palabras genéricas: "Bodega Sur" no se parece a
  // "Bodega Norte" solo por compartir "Bodega")
  const base = sigTexto || comp;
  const todos = mismosNumeros
    .map((c) => ({
      c,
      d: distanciaEdicion(
        base,
        sigTexto ? significativas(nombre(c)).join('') : compacto(nombre(c)),
      ),
    }))
    .sort((a, b) => a.d - b.d);
  const sugerencia =
    todos.length > 0 &&
    todos[0].d <= Math.max(2, Math.floor(base.length * 0.34))
      ? todos[0].c
      : null;
  return { tipo: 'ninguna', sugerencia };
}

// Clave para agrupar tipos nuevos escritos de distintas formas en el archivo
export function claveNombre(texto: string): string {
  return compacto(texto);
}

// sc-158: candidatos ordenados por parecido, con puntaje 0–100, para que el
// usuario elija a qué registro corresponde un valor de la planilla.
export function puntaje(texto: string, candidato: string): number {
  if (normalizarTexto(texto) === normalizarTexto(candidato)) return 100;
  const a = compacto(texto);
  const b = compacto(candidato);
  if (!a || !b) return 0;
  if (a === b) return 98;
  const mismoNumero = numeros(texto) === numeros(candidato);
  const sigA = significativas(texto);
  const sigB = significativas(candidato);
  let p: number;
  if (sigA.length > 0 && sigA.join('') === sigB.join('')) {
    p = 95;
  } else if (sigA.length > 0 && sigA.every((x) => sigB.includes(x))) {
    p = 90;
  } else {
    const d = distanciaEdicion(a, b);
    p = Math.round(100 * (1 - d / Math.max(a.length, b.length)));
    const sa = sigA.join('');
    const sb = sigB.join('');
    if (sa && sb) {
      const ds = distanciaEdicion(sa, sb);
      p = Math.max(
        p,
        Math.round(85 * (1 - ds / Math.max(sa.length, sb.length))),
      );
    }
    // palabras en común suben el puntaje
    const comunes = sigA.filter((x) => sigB.includes(x)).length;
    if (comunes > 0) {
      p = Math.max(
        p,
        Math.round((60 * comunes) / Math.max(sigA.length, sigB.length)),
      );
    }
  }
  if (!mismoNumero) p = Math.min(p, 60);
  return Math.max(0, Math.min(99, p));
}

export function candidatosOrdenados<T>(
  texto: string,
  candidatos: T[],
  nombre: (c: T) => string,
  maximo = 5,
  incluirSinParecido = false,
): { item: T; puntaje: number }[] {
  return candidatos
    .map((item) => ({ item, puntaje: puntaje(texto, nombre(item)) }))
    .filter((x) => incluirSinParecido || x.puntaje > 0)
    .sort((x, y) => y.puntaje - x.puntaje)
    .slice(0, maximo);
}
