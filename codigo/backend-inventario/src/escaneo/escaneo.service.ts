import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';

// Escaneo móvil de códigos de barras (serie / MAC) enlazado al formulario abierto
// en el escritorio con la misma cuenta. Las sesiones viven en memoria del proceso
// (Inventario corre como una sola instancia): son efímeras y no requieren tabla.

export interface ActorEscaneo {
  id_usuario: number;
  id_empresa: number;
  roles?: string[];
}

export type ContextoEscaneo = 'unidad' | 'recepcion';
export type CampoEscaneo = 'serie' | 'mac';

export interface Lectura {
  n: number;
  campo: CampoEscaneo;
  valor: string;
  formato: string | null;
  fecha: string;
}

interface Sesion {
  id: string;
  id_usuario: number;
  id_empresa: number;
  contexto: ContextoEscaneo;
  etiqueta: string;
  campos: CampoEscaneo[];
  lecturas: Lectura[];
  creada: number;
  ultimaActividad: number;
  seq: number;
}

export const DURACION_SESION_MS = 10 * 60 * 1000;
const MAX_LECTURAS = 500;
const MAX_SESIONES_POR_USUARIO = 5;

export const PATRON_SERIE = /^[A-Z0-9-]{4,30}$/;

// Normaliza una MAC leída en cualquier formato habitual (AABBCCDDEEFF,
// AA-BB-CC-DD-EE-FF, AABB.CCDD.EEFF, con o sin prefijo "MAC:") a AA:BB:CC:DD:EE:FF.
export function normalizarMac(valor: string): string | null {
  const limpio = valor
    .trim()
    .toUpperCase()
    .replace(/^MAC\s*[:=]?\s*/, '')
    .replace(/[\s:.-]/g, '');
  if (!/^[0-9A-F]{12}$/.test(limpio)) return null;
  return limpio.match(/.{2}/g)!.join(':');
}

// Normaliza un número de serie leído: mayúsculas, sin espacios ni prefijos "S/N:" / "SN:".
export function normalizarSerie(valor: string): string {
  return valor
    .trim()
    .toUpperCase()
    .replace(/^(S\/N|SN|SERIAL(\s*NO\.?)?)\s*[:=]?\s*/, '')
    .replace(/\s+/g, '');
}

@Injectable()
export class EscaneoService {
  private readonly sesiones = new Map<string, Sesion>();
  private seq = 0;

  private limpiarVencidas(ahora = Date.now()) {
    for (const [id, s] of this.sesiones) {
      if (ahora - s.ultimaActividad > DURACION_SESION_MS)
        this.sesiones.delete(id);
    }
  }

  private obtenerPropia(id: string, actor: ActorEscaneo): Sesion {
    this.limpiarVencidas();
    const s = this.sesiones.get(id);
    if (!s) {
      throw new NotFoundException(
        'La sesión de escaneo terminó. Vuelva a abrir el formulario en el escritorio.',
      );
    }
    if (
      s.id_usuario !== actor.id_usuario ||
      s.id_empresa !== actor.id_empresa
    ) {
      throw new ForbiddenException(
        'La sesión de escaneo pertenece a otra cuenta.',
      );
    }
    return s;
  }

  private resumen(s: Sesion) {
    return {
      id_sesion: s.id,
      contexto: s.contexto,
      etiqueta: s.etiqueta,
      campos: s.campos,
      lecturas: s.lecturas.length,
      creada: new Date(s.creada).toISOString(),
      vence: new Date(s.ultimaActividad + DURACION_SESION_MS).toISOString(),
    };
  }

  abrir(
    actor: ActorEscaneo,
    datos: { contexto?: string; etiqueta?: string; campos?: string[] },
  ) {
    this.limpiarVencidas();
    const contexto: ContextoEscaneo =
      datos.contexto === 'recepcion' ? 'recepcion' : 'unidad';
    const campos = (
      datos.campos ?? (contexto === 'unidad' ? ['serie', 'mac'] : ['serie'])
    ).filter((c): c is CampoEscaneo => c === 'serie' || c === 'mac');
    const ahora = Date.now();
    const s: Sesion = {
      id: randomUUID(),
      id_usuario: actor.id_usuario,
      id_empresa: actor.id_empresa,
      contexto,
      etiqueta:
        String(datos.etiqueta ?? '').slice(0, 120) ||
        (contexto === 'unidad'
          ? 'Nueva unidad'
          : 'Recepción de orden de ingreso'),
      campos: campos.length ? campos : ['serie'],
      lecturas: [],
      creada: ahora,
      ultimaActividad: ahora,
      seq: ++this.seq,
    };
    // Se conserva un número acotado de sesiones por cuenta (las más recientes)
    const propias = [...this.sesiones.values()]
      .filter(
        (x) =>
          x.id_usuario === actor.id_usuario &&
          x.id_empresa === actor.id_empresa,
      )
      .sort((a, b) => a.ultimaActividad - b.ultimaActividad || a.seq - b.seq);
    while (propias.length >= MAX_SESIONES_POR_USUARIO) {
      this.sesiones.delete(propias.shift()!.id);
    }
    this.sesiones.set(s.id, s);
    return this.resumen(s);
  }

  // La sesión más reciente de la misma cuenta: la que el móvil debe alimentar
  activa(actor: ActorEscaneo) {
    this.limpiarVencidas();
    const propia = [...this.sesiones.values()]
      .filter(
        (x) =>
          x.id_usuario === actor.id_usuario &&
          x.id_empresa === actor.id_empresa,
      )
      .sort(
        (a, b) => b.ultimaActividad - a.ultimaActividad || b.seq - a.seq,
      )[0];
    return propia ? this.resumen(propia) : null;
  }

  cerrar(id: string, actor: ActorEscaneo) {
    this.obtenerPropia(id, actor);
    this.sesiones.delete(id);
    return { ok: true };
  }

  registrarLectura(
    id: string,
    actor: ActorEscaneo,
    datos: { campo?: string; valor?: string; formato?: string },
  ) {
    const s = this.obtenerPropia(id, actor);
    const bruto = String(datos.valor ?? '');
    if (!bruto.trim()) throw new BadRequestException('La lectura está vacía.');
    if (bruto.length > 200)
      throw new BadRequestException('La lectura es demasiado larga.');

    let campo: CampoEscaneo;
    if (datos.campo === 'mac' || datos.campo === 'serie') campo = datos.campo;
    else
      campo =
        s.campos.includes('mac') && normalizarMac(bruto) ? 'mac' : 'serie';
    if (!s.campos.includes(campo)) {
      throw new BadRequestException(
        `El formulario abierto no tiene campo ${campo === 'mac' ? 'MAC' : 'de serie'}.`,
      );
    }

    let valor: string;
    if (campo === 'mac') {
      const mac = normalizarMac(bruto);
      if (!mac) {
        throw new BadRequestException(
          'El código leído no es una MAC válida (12 caracteres hexadecimales).',
        );
      }
      valor = mac;
    } else {
      valor = normalizarSerie(bruto);
      if (!PATRON_SERIE.test(valor)) {
        throw new BadRequestException(
          `"${valor.slice(0, 40)}" no es un número de serie válido: debe tener entre 4 y 30 caracteres (A-Z, 0-9 y guión).`,
        );
      }
    }

    if (s.lecturas.length >= MAX_LECTURAS) {
      throw new BadRequestException(
        'Se alcanzó el máximo de lecturas de esta sesión.',
      );
    }
    const lectura: Lectura = {
      n: s.lecturas.length + 1,
      campo,
      valor,
      formato: datos.formato ? String(datos.formato).slice(0, 40) : null,
      fecha: new Date().toISOString(),
    };
    s.lecturas.push(lectura);
    s.ultimaActividad = Date.now();
    return { ...lectura, etiqueta: s.etiqueta };
  }

  // El escritorio consulta las lecturas nuevas (desde = última "n" recibida)
  lecturas(id: string, actor: ActorEscaneo, desde = 0) {
    const s = this.obtenerPropia(id, actor);
    s.ultimaActividad = Date.now();
    return {
      ...this.resumen(s),
      nuevas: s.lecturas.filter((l) => l.n > desde),
    };
  }
}
