import { Injectable, Logger } from '@nestjs/common';
import { CAMPOS_IMPORTACION, DEFINICION_CAMPOS, Mapeo } from './campos';

// sc-120 · Sugerencia de mapeo de columnas con un modelo de lenguaje.
// sc-156: el proveedor es configurable por env (cualquier API compatible con
// OpenAI chat/completions: OpenRouter por defecto, OpenCode Zen, etc.):
//   LLM_BASE_URL   (por defecto https://openrouter.ai/api/v1)
//   LLM_API_KEY    → si falta, OPENROUTER_API_KEY
//   LLM_MODEL      → si falta, OPENROUTER_MODEL → nvidia/nemotron-3.5-super-vl:free
//   LLM_TIMEOUT_MS → si falta, OPENROUTER_TIMEOUT_MS → 30000
//
// El modelo SOLO sugiere qué columna de la planilla corresponde a cada campo del
// sistema (las fechas se reconocen solas al validar). Nunca recibe la planilla
// completa ni produce valores: se le envían los encabezados y como máximo
// FILAS_MUESTRA_LLM filas de muestra recortadas a LARGO_MAX_CELDA_LLM caracteres.
// Su respuesta se valida (solo columnas existentes, sin repetir) y el usuario la
// revisa antes de validar.

export const FILAS_MUESTRA_LLM = 3;
export const LARGO_MAX_CELDA_LLM = 40;
export const URL_BASE_POR_DEFECTO = 'https://openrouter.ai/api/v1';
export const MODELO_POR_DEFECTO = 'nvidia/nemotron-3.5-super-vl:free';
export const TIMEOUT_POR_DEFECTO_MS = 30000;

export interface SugerenciaLlm {
  mapeo: Mapeo;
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

  // LLM_* tiene prioridad; OPENROUTER_* se mantiene por compatibilidad
  private variable(nombre: 'API_KEY' | 'MODEL' | 'TIMEOUT_MS'): string {
    return (
      this.env[`LLM_${nombre}`]?.trim() ||
      this.env[`OPENROUTER_${nombre}`]?.trim() ||
      ''
    );
  }

  disponible(): boolean {
    return !!this.variable('API_KEY');
  }

  modelo(): string {
    return this.variable('MODEL') || MODELO_POR_DEFECTO;
  }

  urlChat(): string {
    const base = (this.env.LLM_BASE_URL?.trim() || URL_BASE_POR_DEFECTO)
      .replace(/\/+$/, '')
      .replace(/\/chat\/completions$/, '');
    return `${base}/chat/completions`;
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
      'Responde SOLO un objeto JSON con la forma {"mapeo": {"<campo>": "<nombre exacto de columna>" | null}}. ' +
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
          'La sugerencia automática no está configurada (falta LLM_API_KEY u OPENROUTER_API_KEY). Empareje las columnas manualmente.',
        modelo: null,
      };
    }
    const modelo = this.modelo();
    const timeoutMs =
      Number(this.variable('TIMEOUT_MS')) > 0
        ? Number(this.variable('TIMEOUT_MS'))
        : TIMEOUT_POR_DEFECTO_MS;
    const controlador = new AbortController();
    const temporizador = setTimeout(() => controlador.abort(), timeoutMs);
    try {
      const respuesta = await this.fetchFn(this.urlChat(), {
        method: 'POST',
        signal: controlador.signal,
        headers: {
          Authorization: `Bearer ${this.variable('API_KEY')}`,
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
        this.logger.warn(
          `El proveedor LLM respondió ${respuesta.status} (modelo ${modelo})`,
        );
        return {
          sugerencia: null,
          aviso: avisoPorEstado(respuesta.status, modelo),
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

// sc-156: mensaje claro según el error HTTP del proveedor
export function avisoPorEstado(estado: number, modelo: string): string {
  const fin = ' Empareje las columnas manualmente.';
  if (estado === 404) {
    return `El modelo "${modelo}" no existe en el proveedor configurado (HTTP 404). Revise LLM_MODEL.${fin}`;
  }
  if (estado === 429) {
    return `El modelo "${modelo}" está saturado o se alcanzó el límite de uso (HTTP 429). Intente en unos minutos o cambie LLM_MODEL.${fin}`;
  }
  if (estado === 401 || estado === 403) {
    return `El proveedor rechazó la clave de la API (HTTP ${estado}). Revise LLM_API_KEY.${fin}`;
  }
  return `El servicio de sugerencia no respondió correctamente (HTTP ${estado}).${fin}`;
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
  return { mapeo };
}
