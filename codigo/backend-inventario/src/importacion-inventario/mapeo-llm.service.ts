import { Injectable, Logger } from '@nestjs/common';
import { CAMPOS_IMPORTACION, DEFINICION_CAMPOS, Mapeo } from './campos';

// sc-120 · Sugerencia de mapeo de columnas con un modelo de OpenRouter.
//
// El modelo SOLO sugiere qué columna de la planilla corresponde a cada campo del
// sistema (y, opcionalmente, el formato de fecha). Nunca recibe la planilla
// completa ni produce valores: se le envían los encabezados y como máximo
// FILAS_MUESTRA_LLM filas de muestra recortadas a LARGO_MAX_CELDA_LLM caracteres.
// Su respuesta se valida (solo columnas existentes, sin repetir) y el usuario la
// revisa antes de validar.

export const FILAS_MUESTRA_LLM = 3;
export const LARGO_MAX_CELDA_LLM = 40;
const URL_OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';
const MODELO_POR_DEFECTO = 'meta-llama/llama-3.3-70b-instruct:free';
const TIMEOUT_POR_DEFECTO_MS = 20000;

export const FORMATOS_FECHA = [
  'AAAA-MM-DD',
  'DD/MM/AAAA',
  'MM/DD/AAAA',
] as const;
export type FormatoFecha = (typeof FORMATOS_FECHA)[number];

export interface SugerenciaLlm {
  mapeo: Mapeo;
  formato_fecha: FormatoFecha | null;
}

export interface ResultadoSugerencia {
  sugerencia: SugerenciaLlm | null;
  // Motivo legible cuando no hubo sugerencia (sin key, error, timeout...)
  aviso: string | null;
  modelo: string | null;
}

type Fetch = typeof fetch;

@Injectable()
export class MapeoLlmService {
  private readonly logger = new Logger('MapeoLlm');

  constructor(
    private readonly env: Record<string, string | undefined> = process.env,
    private readonly fetchFn: Fetch = (
      input: Parameters<Fetch>[0],
      init?: Parameters<Fetch>[1],
    ) => fetch(input, init),
  ) {}

  disponible(): boolean {
    return !!this.env.OPENROUTER_API_KEY?.trim();
  }

  modelo(): string {
    return this.env.OPENROUTER_MODEL?.trim() || MODELO_POR_DEFECTO;
  }

  // Lo que se envía al modelo (expuesto para pruebas y documentación)
  construirMensajes(columnas: string[], filas: string[][]) {
    const muestra = filas
      .slice(0, FILAS_MUESTRA_LLM)
      .map((fila) =>
        Object.fromEntries(
          columnas.map((c, i) => [
            c,
            (fila[i] ?? '').slice(0, LARGO_MAX_CELDA_LLM),
          ]),
        ),
      );
    const campos = DEFINICION_CAMPOS.map((d) => ({
      campo: d.campo,
      descripcion: d.descripcion,
      ejemplo: d.ejemplo,
    }));
    const sistema =
      'Eres un asistente que empareja columnas de una planilla de inventario con los campos de un sistema. ' +
      'Responde SOLO un objeto JSON con la forma {"mapeo": {"<campo>": "<nombre exacto de columna>" | null}, "formato_fecha": "AAAA-MM-DD" | "DD/MM/AAAA" | "MM/DD/AAAA" | null}. ' +
      'Usa únicamente nombres de columna de la lista dada, cada columna a lo más una vez, y null si ningún campo calza. ' +
      'No inventes columnas ni transformes datos.';
    const usuario = JSON.stringify({
      campos,
      columnas,
      filas_muestra: muestra,
    });
    return [
      { role: 'system', content: sistema },
      { role: 'user', content: usuario },
    ];
  }

  async sugerir(
    columnas: string[],
    filas: string[][],
  ): Promise<ResultadoSugerencia> {
    if (!this.disponible()) {
      return {
        sugerencia: null,
        aviso:
          'La sugerencia automática no está configurada (falta OPENROUTER_API_KEY). Empareje las columnas manualmente.',
        modelo: null,
      };
    }
    const modelo = this.modelo();
    const timeoutMs =
      Number(this.env.OPENROUTER_TIMEOUT_MS) > 0
        ? Number(this.env.OPENROUTER_TIMEOUT_MS)
        : TIMEOUT_POR_DEFECTO_MS;
    const controlador = new AbortController();
    const temporizador = setTimeout(() => controlador.abort(), timeoutMs);
    try {
      const respuesta = await this.fetchFn(URL_OPENROUTER, {
        method: 'POST',
        signal: controlador.signal,
        headers: {
          Authorization: `Bearer ${this.env.OPENROUTER_API_KEY!.trim()}`,
          'Content-Type': 'application/json',
          'X-Title': 'Inventario y Bodega - importacion',
        },
        body: JSON.stringify({
          model: modelo,
          temperature: 0,
          messages: this.construirMensajes(columnas, filas),
        }),
      });
      if (!respuesta.ok) {
        this.logger.warn(`OpenRouter respondió ${respuesta.status}`);
        return {
          sugerencia: null,
          aviso: `El servicio de sugerencia no respondió correctamente (HTTP ${respuesta.status}). Empareje las columnas manualmente.`,
          modelo,
        };
      }
      const cuerpo = (await respuesta.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const contenido = cuerpo.choices?.[0]?.message?.content ?? '';
      const sugerencia = interpretarRespuesta(contenido, columnas);
      if (!sugerencia) {
        return {
          sugerencia: null,
          aviso:
            'La sugerencia automática no fue válida. Empareje las columnas manualmente.',
          modelo,
        };
      }
      return { sugerencia, aviso: null, modelo };
    } catch (err) {
      const abortado = (err as Error)?.name === 'AbortError';
      this.logger.warn(
        `Falló la sugerencia de mapeo: ${abortado ? 'timeout' : (err as Error)?.message}`,
      );
      return {
        sugerencia: null,
        aviso: abortado
          ? 'El servicio de sugerencia tardó demasiado. Empareje las columnas manualmente.'
          : 'No se pudo contactar el servicio de sugerencia. Empareje las columnas manualmente.',
        modelo,
      };
    } finally {
      clearTimeout(temporizador);
    }
  }
}

// Valida la respuesta del modelo: JSON (admite bloque ```json), campos conocidos,
// columnas existentes y sin repetir. Lo que no cumple se descarta.
export function interpretarRespuesta(
  contenido: string,
  columnas: string[],
): SugerenciaLlm | null {
  const inicio = contenido.indexOf('{');
  const fin = contenido.lastIndexOf('}');
  if (inicio < 0 || fin <= inicio) return null;
  let datos: unknown;
  try {
    datos = JSON.parse(contenido.slice(inicio, fin + 1));
  } catch {
    return null;
  }
  if (!datos || typeof datos !== 'object') return null;
  const crudo = (datos as { mapeo?: unknown }).mapeo;
  if (!crudo || typeof crudo !== 'object') return null;

  const mapeo: Mapeo = {};
  const usadas = new Set<string>();
  for (const campo of CAMPOS_IMPORTACION) {
    const columna = (crudo as Record<string, unknown>)[campo];
    if (
      typeof columna === 'string' &&
      columnas.includes(columna) &&
      !usadas.has(columna)
    ) {
      mapeo[campo] = columna;
      usadas.add(columna);
    }
  }
  const formato = (datos as { formato_fecha?: unknown }).formato_fecha;
  return {
    mapeo,
    formato_fecha: FORMATOS_FECHA.includes(formato as FormatoFecha)
      ? (formato as FormatoFecha)
      : null,
  };
}
