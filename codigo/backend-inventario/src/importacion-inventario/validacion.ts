import {
  CAMPOS_IMPORTACION,
  CampoImportacion,
  DEFINICION_CAMPOS,
  Mapeo,
  normalizarTexto,
} from './campos';
import {
  buscarCoincidencia,
  candidatosOrdenados,
  claveNombre,
} from './coincidencia';

// sc-120 · Validación determinista de las filas importadas.
// Reutiliza las reglas del registro manual (CU-28/CU-31/CU-32/CU-38):
//  - serie: obligatoria y con formato /^[A-Z0-9-]{4,30}$/ en tipos con serie;
//    única en el sistema y dentro del archivo
//  - MAC: XX:XX:XX:XX:XX:XX (":" o "-"), única en el sistema y en el archivo
//  - tipo de equipo del catálogo de la empresa, activo y con requiereSerialNumber definido
//  - bodega activa de la empresa; empresa propia (sc-121: no se importa en otra)
//  - consumibles: cantidad entera > 0 y sin serie/MAC
//  - fecha de adquisición válida y no futura; garantía = fecha + días del tipo
//    (sc-156: se reconocen solas en cualquier formato común, día antes que mes)
//  - estado: solo 'En bodega' (estado inicial de todo ingreso)
// No corrige valores salvo con las opciones que marca el usuario (mayúsculas,
// relleno con ceros, MAC); si no cumple, la fila queda con error.

export const SERIE_REGEX = /^[A-Z0-9-]{4,30}$/;
export const MAC_REGEX = /^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/;
export const ESTADO_INICIAL = 'En bodega';

export interface OpcionesNormalizacion {
  // Pasa la serie a mayúsculas antes de validar ("hwtc-1" → "HWTC-1")
  serie_mayusculas: boolean;
  // sc-156: completa con ceros a la izquierda las series de menos de 4
  // caracteres ("X1" → "00X1")
  serie_rellenar_ceros: boolean;
  // Unifica la MAC a "XX:XX:XX:XX:XX:XX" (acepta "-" o 12 dígitos seguidos)
  mac_unificar: boolean;
}

export const LARGO_MIN_SERIE = 4;

export const OPCIONES_POR_DEFECTO: OpcionesNormalizacion = {
  serie_mayusculas: false,
  serie_rellenar_ceros: false,
  mac_unificar: false,
};

export interface TipoContexto {
  id_tipo_equipo: number;
  id_empresa: number | null;
  nombre: string;
  requiereSerialNumber: boolean | null;
  activo: boolean;
  garantiaDias: number | null;
  unidadMedida: string | null;
}

export interface BodegaContexto {
  id_bodega: number;
  id_empresa: number | null;
  nombre: string;
  activa: boolean;
}

export interface ContextoValidacion {
  idEmpresaActor: number;
  empresas: { id: number; nombre: string }[];
  tipos: TipoContexto[];
  bodegas: BodegaContexto[];
  // Unidades ya registradas con alguna serie del archivo (reimportación: se omiten)
  unidadesExistentes: Map<string, UnidadExistente>;
  // MACs ya registradas (forma canónica, ver macCanonica)
  macsExistentes: Set<string>;
  // Stock consumible actual por "id_tipo_equipo:id_bodega"
  stockActual: Map<string, number>;
  hoy: Date;
}

export interface UnidadExistente {
  id_empresa: number | null;
  id_tipo_equipo: number | null;
  tipo_equipo: string | null;
  id_bodega_actual: number | null;
  bodega: string | null;
  estado: string;
  mac_address: string | null;
  modelo: string | null;
  fecha_adquisicion: string | null;
  proveedor: string | null;
  observaciones: string | null;
}

export interface DatosFila {
  clase: 'unidad' | 'consumible';
  id_empresa: number;
  // Negativo si el tipo es nuevo (se crea al confirmar; ver tipos_nuevos)
  id_tipo_equipo: number;
  tipo_equipo: string;
  tipo_nuevo: boolean;
  id_bodega: number;
  bodega: string;
  numero_serie: string | null;
  mac_address: string | null;
  modelo: string | null;
  fecha_adquisicion: string | null;
  fecha_venc_garantia: string | null;
  proveedor: string | null;
  observaciones: string | null;
  // Unidades: 1. Consumibles: lo que se suma (stock total de la planilla − stock actual)
  cantidad: number;
  // Consumibles: stock total indicado en la planilla y stock al validar
  stock_total: number | null;
  stock_actual: number | null;
  unidad_medida: string | null;
}

export interface FilaValidada {
  fila: number;
  valores: Partial<Record<CampoImportacion, string>>;
  datos: DatosFila | null;
  // La serie ya existe en el sistema: la fila no se guarda (reimportación)
  omitida: boolean;
  errores: string[];
  advertencias: string[];
}

// sc-158: cómo resolver un valor de tipo/bodega que no calza exacto.
// La clave es el texto de la planilla (sin espacios al inicio/fin).
export type ResolucionTipo =
  | { accion: 'existente'; id: number }
  | {
      accion: 'crear';
      nombre: string;
      categoria?: string;
      marca?: string;
      modelo?: string;
    };
// Las bodegas no se crean desde la importación: se confirma una existente
// parecida o las filas se dejan sin importar
export type ResolucionBodega =
  | { accion: 'existente'; id: number }
  | { accion: 'omitir' };
export interface Resoluciones {
  tipos: Record<string, ResolucionTipo>;
  bodegas: Record<string, ResolucionBodega>;
}
export const SIN_RESOLUCIONES: Resoluciones = { tipos: {}, bodegas: {} };

export const CATEGORIAS_TIPO = [
  'ONT/ONU',
  'Decodificador',
  'Splitter',
  'Herramienta',
  'Consumible fibra óptica',
  'Consumible conector',
  'Consumible otro',
  'Otro',
];

// Un valor distinto de la planilla que no calzó exacto, con su resolución
export interface ValorAResolver {
  campo: 'tipo_equipo' | 'bodega';
  valor: string;
  filas: number;
  // automatica = el sistema la propone; usuario = la eligió el usuario;
  // pendiente = falta elegir (las filas quedan con error)
  origen: 'automatica' | 'usuario' | 'pendiente';
  resolucion:
    | { accion: 'existente'; id: number; nombre: string }
    | { accion: 'omitir' }
    | {
        accion: 'crear';
        nombre: string;
        categoria: string;
        marca: string;
        modelo: string;
        requiereSerialNumber: boolean | null;
      }
    | null;
  candidatos: { id: number; nombre: string; puntaje: number }[];
  error: string | null;
}

// Tipo de equipo que no existe en el catálogo y se crea al confirmar
export interface TipoNuevo {
  id_temporal: number;
  nombre: string;
  categoria: string;
  marca: string;
  modelo: string;
  requiereSerialNumber: boolean;
  unidadMedida: string | null;
  fila: number;
  filas: number;
}

export interface ResultadoValidacion {
  filas: FilaValidada[];
  tipos_nuevos: TipoNuevo[];
  valores_a_resolver: ValorAResolver[];
  resumen: {
    total: number;
    validas: number;
    con_error: number;
    omitidas: number;
    unidades: number;
    consumibles: number;
    cantidad_consumibles: number;
  };
}

// Errores del mapeo en sí (antes de mirar filas)
export function erroresDeMapeo(mapeo: Mapeo, columnas: string[]): string[] {
  const errores: string[] = [];
  const usadas = new Map<string, CampoImportacion>();
  for (const campo of Object.keys(mapeo) as CampoImportacion[]) {
    if (!CAMPOS_IMPORTACION.includes(campo)) {
      errores.push(`Campo desconocido en el mapeo: ${String(campo)}.`);
      continue;
    }
    const columna = mapeo[campo];
    if (!columna) continue;
    if (!columnas.includes(columna)) {
      errores.push(`La columna "${columna}" no existe en la planilla.`);
      continue;
    }
    const otro = usadas.get(columna);
    if (otro) {
      errores.push(
        `La columna "${columna}" está asignada a dos campos (${otro} y ${campo}).`,
      );
    }
    usadas.set(columna, campo);
  }
  for (const def of DEFINICION_CAMPOS) {
    if (def.obligatorio && !mapeo[def.campo]) {
      errores.push(`Falta asignar una columna al campo "${def.etiqueta}".`);
    }
  }
  if (!mapeo.numero_serie && !mapeo.cantidad) {
    errores.push(
      'Debe asignar al menos la columna "Número de serie" (equipos) o "Cantidad" (consumibles).',
    );
  }
  return errores;
}

export function macCanonica(mac: string): string {
  return mac.trim().toUpperCase().replace(/-/g, ':');
}

function unificarMac(mac: string): string {
  const limpio = mac.trim().toUpperCase();
  if (/^[0-9A-F]{12}$/.test(limpio)) {
    return limpio.match(/.{2}/g)!.join(':');
  }
  return limpio.replace(/-/g, ':');
}

// sc-156: aplica las opciones del usuario a la serie (mayúsculas y relleno con
// ceros a la izquierda). Lo usan la validación y la búsqueda de series existentes.
export function ajustarSerie(
  crudo: string,
  opciones: Pick<
    OpcionesNormalizacion,
    'serie_mayusculas' | 'serie_rellenar_ceros'
  >,
): string {
  let serie = crudo.trim();
  if (opciones.serie_mayusculas) serie = serie.toUpperCase();
  if (
    opciones.serie_rellenar_ceros &&
    serie.length > 0 &&
    serie.length < LARGO_MIN_SERIE
  ) {
    serie = serie.padStart(LARGO_MIN_SERIE, '0');
  }
  return serie;
}

// sc-156: si una opción arreglaría la serie, se indica cuál marcar
function sugerenciaSerie(
  serie: string,
  opciones: OpcionesNormalizacion,
): string {
  const pistas: string[] = [];
  if (!opciones.serie_mayusculas && serie !== serie.toUpperCase()) {
    pistas.push('"Pasar números de serie a mayúsculas"');
  }
  if (!opciones.serie_rellenar_ceros && serie.length < LARGO_MIN_SERIE) {
    pistas.push('"Rellenar series cortas con ceros a la izquierda"');
  }
  return pistas.length > 0 ? ` Puede marcar ${pistas.join(' y ')}.` : '';
}

// Días entre el 30-12-1899 (día 0 de Excel) y el 01-01-1970
const DIAS_EXCEL_A_EPOCH = 25569;

// sc-156: fecha → 'AAAA-MM-DD' o null. Reconoce sola los formatos comunes sin
// ambigüedad para Chile (día antes que mes): AAAA-MM-DD, AAAA/MM/DD,
// DD/MM/AAAA, DD-MM-AAAA, DD.MM.AAAA, años de 2 dígitos, la fecha con hora
// ("2026-10-20 00:00:00" / ISO) y el número de serie de fecha de Excel.
// Nunca corrige una fecha imposible (31/02 → null).
export function interpretarFecha(valor: string): string | null {
  const v = valor.trim();
  let anio: number, mes: number, dia: number;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(v);
  const dma = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:[ T].*)?$/.exec(v);
  const serialExcel = /^(\d{5})(?:\.\d+)?$/.exec(v);
  if (iso) {
    [anio, mes, dia] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (dma) {
    [dia, mes, anio] = [Number(dma[1]), Number(dma[2]), Number(dma[3])];
    if (dma[3].length === 2) {
      // 2 dígitos: hasta el año actual es 20xx, sobre eso 19xx
      const actual = new Date().getFullYear() % 100;
      anio += anio <= actual ? 2000 : 1900;
    }
  } else if (serialExcel) {
    const n = Number(serialExcel[1]);
    // 1955-01-01 .. 2119-01-01, para no confundir otros números con fechas
    if (n < 20090 || n > 80000) return null;
    return new Date((n - DIAS_EXCEL_A_EPOCH) * 86400000)
      .toISOString()
      .slice(0, 10);
  } else {
    return null;
  }
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  if (
    fecha.getUTCFullYear() !== anio ||
    fecha.getUTCMonth() !== mes - 1 ||
    fecha.getUTCDate() !== dia
  ) {
    return null;
  }
  return fecha.toISOString().slice(0, 10);
}

function sumarDias(fechaIso: string, dias: number): string {
  const f = new Date(`${fechaIso}T00:00:00Z`);
  f.setUTCDate(f.getUTCDate() + dias);
  return f.toISOString().slice(0, 10);
}

function fechaLocalIso(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function validarFilas(
  columnas: string[],
  filas: string[][],
  numerosFila: number[],
  mapeo: Mapeo,
  opciones: OpcionesNormalizacion,
  ctx: ContextoValidacion,
  resoluciones: Resoluciones = SIN_RESOLUCIONES,
): ResultadoValidacion {
  const indice = new Map<CampoImportacion, number>();
  for (const campo of CAMPOS_IMPORTACION) {
    const col = mapeo[campo];
    if (col) indice.set(campo, columnas.indexOf(col));
  }
  const hoyIso = fechaLocalIso(ctx.hoy);
  const tiposNuevos = new Map<string, TipoNuevo>();
  const valores = new Map<string, ValorAResolver>();
  // Las elecciones del usuario se buscan sin distinguir mayúsculas, tildes ni
  // signos: "Router X" y "router-x" son el mismo valor
  const porClave = <T>(r: Record<string, T>) =>
    Object.fromEntries(
      Object.entries(r).map(([k, x]) => [claveNombre(k), x]),
    ) as Record<string, T>;
  const normalizadas: Resoluciones = {
    tipos: porClave(resoluciones.tipos),
    bodegas: porClave(resoluciones.bodegas),
  };
  const resolverTipo = crearResolutorTipos(ctx, normalizadas, valores);
  const resolverBodega = crearResolutorBodegas(ctx, normalizadas, valores);
  const seriesArchivo = new Map<string, number>();
  const consumiblesArchivo = new Map<string, number>();
  const macsArchivo = new Map<string, number>();

  const resultado: FilaValidada[] = filas.map((celdas, i) => {
    const numero = numerosFila[i];
    const valores: Partial<Record<CampoImportacion, string>> = {};
    for (const [campo, pos] of indice) valores[campo] = celdas[pos] ?? '';
    const v = (campo: CampoImportacion) => (valores[campo] ?? '').trim();
    const errores: string[] = [];
    const advertencias: string[] = [];

    // Serie de la fila: repetida en el archivo (error) o ya registrada (se omite)
    const serieFila = ajustarSerie(v('numero_serie'), opciones);
    let filaRepetida: number | undefined;
    let existente: UnidadExistente | undefined;
    if (serieFila) {
      filaRepetida = seriesArchivo.get(serieFila);
      if (filaRepetida === undefined) seriesArchivo.set(serieFila, numero);
      existente = ctx.unidadesExistentes.get(serieFila);
    }

    // Empresa
    let idEmpresa = ctx.idEmpresaActor;
    if (v('empresa')) {
      const buscada = normalizarTexto(v('empresa'));
      const empresa = ctx.empresas.find(
        (e) =>
          String(e.id) === buscada || normalizarTexto(e.nombre) === buscada,
      );
      if (!empresa) {
        errores.push(`La empresa "${v('empresa')}" no existe.`);
      } else if (empresa.id !== ctx.idEmpresaActor) {
        errores.push('No puede importar inventario de otra empresa.');
      } else {
        idEmpresa = empresa.id;
      }
    }

    // Tipo de equipo y bodega (sc-158): exactos, reconocidos aunque estén
    // escritos de otra forma, o resueltos por el usuario en "Resolver valores"
    let tipo: TipoContexto | undefined;
    if (!v('tipo_equipo')) {
      errores.push('El tipo de equipo es obligatorio.');
    } else {
      const r = resolverTipo(v('tipo_equipo'), idEmpresa);
      if (r.error) {
        errores.push(r.error);
      } else if (r.crear) {
        tipo = registrarTipoNuevo(r.crear, v, numero, tiposNuevos, errores);
      } else {
        tipo = r.tipo;
      }
      if (r.aviso) advertencias.push(r.aviso);
    }

    let bodega: BodegaContexto | undefined;
    let omitirPor: string | undefined;
    if (!v('bodega')) {
      errores.push('La bodega es obligatoria.');
    } else {
      const r = resolverBodega(v('bodega'), idEmpresa);
      if (r.omitir) omitirPor = r.omitir;
      else if (r.error) errores.push(r.error);
      else bodega = r.bodega;
      if (r.aviso) advertencias.push(r.aviso);
    }

    // Estado
    if (
      v('estado') &&
      normalizarTexto(v('estado')) !== normalizarTexto(ESTADO_INICIAL)
    ) {
      errores.push(
        `Estado "${v('estado')}" no admitido: todo equipo importado ingresa '${ESTADO_INICIAL}'.`,
      );
    }

    const esUnidad = tipo?.requiereSerialNumber === true;
    const esConsumible = tipo?.requiereSerialNumber === false;

    let serie: string | null = null;
    let mac: string | null = null;
    let fecha: string | null = null;
    let cantidad = 1;

    if (esUnidad) {
      serie = serieFila;
      // sc-156: la vista previa muestra la serie original → la que se guardará
      if (serie && serie !== v('numero_serie')) {
        advertencias.push(
          `Serie ajustada: "${v('numero_serie')}" → "${serie}".`,
        );
      }
      if (!serie) {
        errores.push(
          'El número de serie es obligatorio para este tipo de equipo.',
        );
      } else if (!SERIE_REGEX.test(serie)) {
        errores.push(
          `Número de serie "${serie}" inválido: 4 a 30 caracteres en mayúsculas, dígitos y guiones, sin espacios.` +
            sugerenciaSerie(serie, opciones),
        );
      } else if (filaRepetida !== undefined) {
        errores.push(
          `El número de serie "${serie}" está repetido en el archivo (fila ${filaRepetida}).`,
        );
      }

      if (v('cantidad') && v('cantidad') !== '1') {
        errores.push(
          'Un equipo con número de serie se importa de a una unidad (cantidad vacía o 1).',
        );
      }

      if (v('mac_address')) {
        mac = opciones.mac_unificar
          ? unificarMac(v('mac_address'))
          : v('mac_address').toUpperCase();
        if (!MAC_REGEX.test(mac)) {
          errores.push(
            `MAC "${v('mac_address')}" inválida: formato XX:XX:XX:XX:XX:XX con dígitos hexadecimales.`,
          );
        } else {
          const canonica = macCanonica(mac);
          if (!existente && ctx.macsExistentes.has(canonica)) {
            errores.push(`La MAC "${mac}" ya está registrada en otro equipo.`);
          } else if (macsArchivo.has(canonica)) {
            errores.push(
              `La MAC "${mac}" está repetida en el archivo (fila ${macsArchivo.get(canonica)}).`,
            );
          } else {
            macsArchivo.set(canonica, numero);
          }
        }
      }

      if (v('fecha_adquisicion')) {
        fecha = interpretarFecha(v('fecha_adquisicion'));
        if (!fecha) {
          errores.push(
            `Fecha de adquisición "${v('fecha_adquisicion')}" inválida o inexistente (p. ej. 2026-10-20 o 20/10/2026; día antes que mes).`,
          );
        } else if (fecha > hoyIso) {
          errores.push('La fecha de adquisición no puede ser futura.');
        }
      }

      for (const [campo, max] of [
        ['modelo', 80],
        ['proveedor', 80],
        ['observaciones', 300],
      ] as [CampoImportacion, number][]) {
        if (v(campo).length > max) {
          errores.push(`El campo ${campo} supera los ${max} caracteres.`);
        }
      }
    } else if (esConsumible) {
      if (v('numero_serie')) {
        errores.push(
          `El tipo "${tipo!.nombre}" es consumible y no admite número de serie.`,
        );
      }
      if (v('mac_address')) {
        errores.push(
          `El tipo "${tipo!.nombre}" es consumible y no admite MAC.`,
        );
      }
      // La cantidad es el STOCK TOTAL que debe quedar en la bodega
      const texto = v('cantidad');
      cantidad = Number(texto);
      if (!texto) {
        errores.push('El stock total es obligatorio para consumibles.');
      } else if (!/^\d+$/.test(texto) || !Number.isInteger(cantidad)) {
        errores.push(
          `Stock total "${texto}" inválido: debe ser un entero mayor o igual a cero.`,
        );
      }
      if (bodega) {
        const clave = `${tipo!.id_tipo_equipo}:${bodega.id_bodega}`;
        const previa = consumiblesArchivo.get(clave);
        if (previa !== undefined) {
          errores.push(
            `El consumible "${tipo!.nombre}" en la bodega "${bodega.nombre}" está repetido en el archivo (fila ${previa}).`,
          );
        } else {
          consumiblesArchivo.set(clave, numero);
        }
      }
      const ignorados = (
        [
          'modelo',
          'fecha_adquisicion',
          'proveedor',
          'observaciones',
        ] as CampoImportacion[]
      ).filter((c) => v(c));
      if (ignorados.length > 0) {
        advertencias.push(
          `Para consumibles no se guardan: ${ignorados.join(', ')}.`,
        );
      }
    }

    let datos: DatosFila | null = null;
    if (errores.length === 0 && tipo && bodega) {
      datos = {
        clase: esUnidad ? 'unidad' : 'consumible',
        id_empresa: idEmpresa,
        id_tipo_equipo: tipo.id_tipo_equipo,
        tipo_equipo: tipo.nombre,
        tipo_nuevo: tipo.id_tipo_equipo < 0,
        id_bodega: bodega.id_bodega,
        bodega: bodega.nombre,
        numero_serie: esUnidad ? serie : null,
        mac_address: esUnidad ? mac : null,
        modelo: esUnidad ? v('modelo') || null : null,
        fecha_adquisicion: esUnidad ? fecha : null,
        fecha_venc_garantia:
          esUnidad && fecha && (tipo.garantiaDias ?? 0) > 0
            ? sumarDias(fecha, tipo.garantiaDias!)
            : null,
        proveedor: esUnidad ? v('proveedor') || null : null,
        observaciones: esUnidad ? v('observaciones') || null : null,
        cantidad: esUnidad ? 1 : cantidad,
        stock_total: esUnidad ? null : cantidad,
        stock_actual: null,
        unidad_medida: tipo.unidadMedida,
      };
    }

    // Consumibles: se suma solo la diferencia con el stock actual; nunca se resta
    if (datos && datos.clase === 'consumible') {
      const actual =
        ctx.stockActual.get(`${datos.id_tipo_equipo}:${datos.id_bodega}`) ?? 0;
      const unidad = datos.unidad_medida ?? 'unidades';
      datos.stock_actual = actual;
      const diferencia = redondear(datos.stock_total! - actual);
      if (diferencia > 0) {
        datos.cantidad = diferencia;
        advertencias.unshift(
          `Stock actual ${actual} ${unidad}; se suman ${diferencia} para llegar a ${datos.stock_total}.`,
        );
      } else {
        return {
          fila: numero,
          valores,
          datos: null,
          omitida: true,
          errores: [],
          advertencias: [
            diferencia === 0
              ? `Sin cambios: el stock actual ya es ${actual} ${unidad}; se omite.`
              : `La planilla indica ${datos.stock_total} ${unidad} pero el stock actual es ${actual}; no se resta nada (puede haberse consumido). Se omite.`,
            ...advertencias,
          ],
        };
      }
    }
    // Reimportación: la serie ya existe → no se guarda ni se modifica nada.
    // Lo que no calza con lo registrado se informa como aviso.
    if (existente && filaRepetida === undefined) {
      const visible = existente.id_empresa === ctx.idEmpresaActor;
      const avisos = [
        visible
          ? `Ya existe en el sistema (estado actual: ${existente.estado}); se omite.`
          : 'Ya existe en el sistema; se omite.',
      ];
      if (visible) {
        avisos.push(
          ...diferencias(existente, {
            idEmpresa,
            tipo,
            bodega,
            mac,
            fecha,
            v,
            empresas: ctx.empresas,
          }),
        );
      }
      if (errores.length > 0) {
        avisos.push(`Sin efecto por omitirse: ${errores.join(' ')}`);
      }
      return {
        fila: numero,
        valores,
        datos: null,
        omitida: true,
        errores: [],
        advertencias: [...avisos, ...advertencias],
      };
    }
    // sc-158: bodega inexistente o filas que el usuario decidió no importar.
    // Si la fila además tiene otros errores, sigue siendo un error.
    if (omitirPor) {
      if (errores.length > 0) {
        errores.push(omitirPor);
      } else {
        return {
          fila: numero,
          valores,
          datos: null,
          omitida: true,
          errores: [],
          advertencias: [omitirPor, ...advertencias],
        };
      }
    }
    return {
      fila: numero,
      valores,
      datos: omitirPor ? null : datos,
      omitida: false,
      errores,
      advertencias,
    };
  });

  const validas = resultado.filter((f) => f.errores.length === 0);
  // Solo se crean los tipos nuevos que alguna fila a guardar usa
  const usados = new Map<number, number>();
  for (const f of resultado) {
    if (f.datos?.tipo_nuevo && !f.omitida && f.errores.length === 0) {
      usados.set(
        f.datos.id_tipo_equipo,
        (usados.get(f.datos.id_tipo_equipo) ?? 0) + 1,
      );
    }
  }
  for (const item of valores.values()) {
    if (item.resolucion?.accion === 'crear') {
      const t = tiposNuevos.get(claveNombre(item.resolucion.nombre));
      if (t) {
        item.resolucion.requiereSerialNumber = t.requiereSerialNumber;
        item.resolucion.categoria = item.resolucion.categoria || t.categoria;
      }
    }
  }
  const tiposNuevosUsados = [...tiposNuevos.values()]
    .filter((t) => usados.has(t.id_temporal))
    .map((t) => ({ ...t, filas: usados.get(t.id_temporal)! }));
  return {
    filas: resultado,
    tipos_nuevos: tiposNuevosUsados,
    valores_a_resolver: [...valores.values()],
    resumen: {
      total: resultado.length,
      validas: validas.length,
      con_error: resultado.length - validas.length,
      omitidas: resultado.filter((f) => f.omitida).length,
      unidades: validas.filter((f) => f.datos?.clase === 'unidad').length,
      consumibles: validas.filter((f) => f.datos?.clase === 'consumible')
        .length,
      cantidad_consumibles: validas
        .filter((f) => f.datos?.clase === 'consumible')
        .reduce((s, f) => s + (f.datos?.cantidad ?? 0), 0),
    },
  };
}

// Compara la fila con la unidad ya registrada (solo campos con valor en la planilla)
function diferencias(
  ex: UnidadExistente,
  fila: {
    idEmpresa: number;
    tipo: TipoContexto | undefined;
    bodega: BodegaContexto | undefined;
    mac: string | null;
    fecha: string | null;
    v: (campo: CampoImportacion) => string;
    empresas: { id: number; nombre: string }[];
  },
): string[] {
  const out: string[] = [];
  const dif = (campo: string, planilla: string, sistema: string | null) =>
    out.push(
      `Diferencia en ${campo}: planilla "${planilla}", sistema "${sistema ?? '(vacío)'}".`,
    );
  const { v } = fila;
  if (v('tipo_equipo')) {
    const distinto = fila.tipo
      ? fila.tipo.id_tipo_equipo !== ex.id_tipo_equipo
      : normalizarTexto(v('tipo_equipo')) !==
        normalizarTexto(ex.tipo_equipo ?? '');
    if (distinto) dif('tipo de equipo', v('tipo_equipo'), ex.tipo_equipo);
  }
  if (v('bodega')) {
    const distinto = fila.bodega
      ? fila.bodega.id_bodega !== ex.id_bodega_actual
      : normalizarTexto(v('bodega')) !== normalizarTexto(ex.bodega ?? '');
    if (distinto) dif('bodega', v('bodega'), ex.bodega);
  }
  if (v('empresa') && fila.idEmpresa !== ex.id_empresa) {
    const nombre = fila.empresas.find((e) => e.id === ex.id_empresa)?.nombre;
    dif('empresa', v('empresa'), nombre ?? null);
  }
  if (v('mac_address')) {
    const planilla = fila.mac ?? v('mac_address');
    if (macCanonica(planilla) !== macCanonica(ex.mac_address ?? '')) {
      dif('MAC', v('mac_address'), ex.mac_address);
    }
  }
  if (v('fecha_adquisicion') && fila.fecha !== ex.fecha_adquisicion) {
    dif('fecha de adquisición', v('fecha_adquisicion'), ex.fecha_adquisicion);
  }
  for (const [campo, nombre, sistema] of [
    ['modelo', 'modelo', ex.modelo],
    ['proveedor', 'proveedor', ex.proveedor],
    ['observaciones', 'observaciones', ex.observaciones],
  ] as [CampoImportacion, string, string | null][]) {
    if (v(campo) && v(campo) !== (sistema ?? '').trim()) {
      dif(nombre, v(campo), sistema);
    }
  }
  if (
    v('estado') &&
    normalizarTexto(v('estado')) !== normalizarTexto(ex.estado)
  ) {
    dif('estado', v('estado'), ex.estado);
  }
  return out;
}

// sc-158: datos del tipo a crear (nombre, categoría, marca, modelo)
interface DatosTipoNuevo {
  nombre: string;
  categoria: string | null;
  marca: string;
  modelo: string;
}

interface ResultadoTipo {
  tipo?: TipoContexto;
  crear?: DatosTipoNuevo;
  error?: string;
  aviso?: string;
}
interface ResultadoBodega {
  bodega?: BodegaContexto;
  error?: string;
  aviso?: string;
  // La fila no se importa (bodega inexistente o el usuario decidió omitirla)
  omitir?: string;
}

// Resolución de tipos: se calcula una vez por valor distinto de la planilla
function crearResolutorTipos(
  ctx: ContextoValidacion,
  resoluciones: Resoluciones,
  valores: Map<string, ValorAResolver>,
) {
  const cache = new Map<string, ResultadoTipo>();
  return (valor: string, idEmpresa: number): ResultadoTipo => {
    const clave = `${idEmpresa}|${claveNombre(valor)}`;
    const previa = cache.get(clave);
    const claveValor = `tipo_equipo|${claveNombre(valor)}`;
    const entrada = valores.get(claveValor);
    if (entrada) entrada.filas++;
    if (previa) return previa;

    const deEmpresa = ctx.tipos.filter((t) => t.id_empresa === idEmpresa);
    const validarTipo = (t: TipoContexto) =>
      !t.activo
        ? `El tipo de equipo "${t.nombre}" está inactivo.`
        : t.requiereSerialNumber === null ||
            t.requiereSerialNumber === undefined
          ? `El tipo de equipo "${t.nombre}" no tiene definido si requiere número de serie. Contacte al administrador.`
          : undefined;

    // Exacto (nombre o id): no hay nada que resolver
    const porId = /^\d+$/.test(valor)
      ? deEmpresa.find((t) => t.id_tipo_equipo === Number(valor))
      : undefined;
    const r = porId
      ? { tipo: 'exacta' as const, item: porId }
      : buscarCoincidencia(valor, deEmpresa, (t) => t.nombre);
    if (r.tipo === 'exacta') {
      const error = validarTipo(r.item);
      const res: ResultadoTipo = error ? { error } : { tipo: r.item };
      cache.set(clave, res);
      return res;
    }

    const item: ValorAResolver = {
      campo: 'tipo_equipo',
      valor,
      filas: 1,
      origen: 'pendiente',
      resolucion: null,
      candidatos: candidatosOrdenados(
        valor,
        deEmpresa.filter((t) => t.activo),
        (t) => t.nombre,
        10,
      ).map((c) => ({
        id: c.item.id_tipo_equipo,
        nombre: c.item.nombre,
        puntaje: c.puntaje,
      })),
      error: null,
    };
    valores.set(claveValor, item);

    let res: ResultadoTipo;
    const elegida = resoluciones.tipos[claveNombre(valor)];
    if (elegida?.accion === 'existente') {
      const t = deEmpresa.find((x) => x.id_tipo_equipo === elegida.id);
      const error = t
        ? validarTipo(t)
        : `El tipo elegido para "${valor}" no existe en el catálogo de la empresa.`;
      item.origen = 'usuario';
      item.resolucion = t
        ? { accion: 'existente', id: t.id_tipo_equipo, nombre: t.nombre }
        : null;
      res = error
        ? { error }
        : { tipo: t, aviso: `Tipo "${valor}" → "${t!.nombre}" (elegido).` };
    } else if (elegida?.accion === 'crear') {
      item.origen = 'usuario';
      res = datosTipoNuevo(valor, elegida, deEmpresa, item);
    } else if (r.tipo === 'aproximada') {
      const error = validarTipo(r.item);
      item.origen = 'automatica';
      item.resolucion = {
        accion: 'existente',
        id: r.item.id_tipo_equipo,
        nombre: r.item.nombre,
      };
      res = error
        ? { error }
        : {
            tipo: r.item,
            aviso: `Tipo "${valor}" reconocido como "${r.item.nombre}" del catálogo.`,
          };
    } else if (r.tipo === 'ninguna') {
      // Propuesta: crearlo en el catálogo con el nombre de la planilla
      item.origen = 'automatica';
      res = datosTipoNuevo(
        valor,
        { accion: 'crear', nombre: valor },
        deEmpresa,
        item,
      );
    } else {
      item.error = `"${valor}" coincide con varios tipos del catálogo (${r.opciones.map((t) => `"${t.nombre}"`).join(', ')}). Elija cuál en "Resolver valores".`;
      res = { error: item.error };
    }
    if (res.error && !item.error) item.error = res.error;
    cache.set(clave, res);
    return res;
  };
}

function datosTipoNuevo(
  valor: string,
  r: Extract<ResolucionTipo, { accion: 'crear' }>,
  deEmpresa: TipoContexto[],
  item: ValorAResolver,
): { crear?: DatosTipoNuevo; error?: string; aviso?: string } {
  const nombre = (r.nombre ?? '').replace(/\s+/g, ' ').trim();
  const categoria = r.categoria?.trim() || null;
  const marca = r.marca?.trim() || 'Por definir';
  const modelo = r.modelo?.trim() || 'Por definir';
  item.resolucion = {
    accion: 'crear',
    nombre,
    categoria: categoria ?? '',
    marca,
    modelo,
    requiereSerialNumber: null,
  };
  let error: string | undefined;
  if (nombre.length < 3 || nombre.length > 80) {
    error = `No se puede crear el tipo "${nombre}": el nombre debe tener entre 3 y 80 caracteres.`;
  } else if (categoria && !CATEGORIAS_TIPO.includes(categoria)) {
    error = `Categoría "${categoria}" no válida para el tipo nuevo "${nombre}".`;
  } else if (marca.length < 2 || marca.length > 50) {
    error = `La marca del tipo nuevo "${nombre}" debe tener entre 2 y 50 caracteres.`;
  } else if (modelo.length > 50) {
    error = `El modelo del tipo nuevo "${nombre}" no puede superar 50 caracteres.`;
  } else {
    const igual = deEmpresa.find(
      (t) => claveNombre(t.nombre) === claveNombre(nombre),
    );
    if (igual) {
      error = `Ya existe el tipo "${igual.nombre}" en el catálogo: elíjalo en vez de crear uno nuevo.`;
    }
  }
  if (error) {
    item.error = error;
    return { error };
  }
  return {
    crear: { nombre, categoria, marca, modelo },
    aviso: `Tipo "${valor}" no existe: se creará en el catálogo como "${nombre}".`,
  };
}

function crearResolutorBodegas(
  ctx: ContextoValidacion,
  resoluciones: Resoluciones,
  valores: Map<string, ValorAResolver>,
) {
  const cache = new Map<string, ResultadoBodega>();
  return (valor: string, idEmpresa: number): ResultadoBodega => {
    const clave = `${idEmpresa}|${claveNombre(valor)}`;
    const claveValor = `bodega|${claveNombre(valor)}`;
    const entrada = valores.get(claveValor);
    if (entrada) entrada.filas++;
    const previa = cache.get(clave);
    if (previa) return previa;

    const deEmpresa = ctx.bodegas.filter((b) => b.id_empresa === idEmpresa);
    const validar = (b: BodegaContexto) =>
      b.activa ? undefined : `La bodega "${b.nombre}" no está activa.`;
    const porId = /^\d+$/.test(valor)
      ? deEmpresa.find((b) => b.id_bodega === Number(valor))
      : undefined;
    const r = porId
      ? { tipo: 'exacta' as const, item: porId }
      : buscarCoincidencia(valor, deEmpresa, (b) => b.nombre);
    if (r.tipo === 'exacta') {
      const error = validar(r.item);
      const res: ResultadoBodega = error ? { error } : { bodega: r.item };
      cache.set(clave, res);
      return res;
    }
    const item: ValorAResolver = {
      campo: 'bodega',
      valor,
      filas: 1,
      origen: 'pendiente',
      resolucion: null,
      candidatos: [],
      error: null,
    };
    valores.set(claveValor, item);

    // Sin ninguna bodega parecida: no se crea ni se asigna a otra (sc-158).
    // Las filas no se importan; el resto de la planilla sí.
    if (r.tipo === 'ninguna' && !r.sugerencia) {
      item.origen = 'automatica';
      item.resolucion = { accion: 'omitir' };
      const res: ResultadoBodega = {
        omitir: `La bodega "${valor}" no existe en su empresa: esta fila no se importa. Créela primero en Bodegas o corrija la planilla.`,
      };
      cache.set(clave, res);
      return res;
    }

    // Parecida a una o más bodegas existentes: el usuario confirma cuál o
    // deja esas filas sin importar
    const parecidas =
      r.tipo === 'ambigua'
        ? r.opciones
        : r.tipo === 'aproximada'
          ? [r.item]
          : [r.sugerencia!];
    item.candidatos = candidatosOrdenados(
      valor,
      parecidas.filter((b) => b.activa),
      (b) => b.nombre,
      5,
      true,
    ).map((c) => ({
      id: c.item.id_bodega,
      nombre: c.item.nombre,
      puntaje: c.puntaje,
    }));

    let res: ResultadoBodega;
    const elegida = resoluciones.bodegas[claveNombre(valor)];
    if (elegida?.accion === 'omitir') {
      item.origen = 'usuario';
      item.resolucion = { accion: 'omitir' };
      res = {
        omitir: `Bodega "${valor}" no encontrada: se decidió no importar esta fila.`,
      };
    } else if (elegida?.accion === 'existente') {
      // Solo se puede elegir entre las bodegas parecidas
      const b = parecidas.find((x) => x.id_bodega === elegida.id && x.activa);
      item.origen = 'usuario';
      item.resolucion = b
        ? { accion: 'existente', id: b.id_bodega, nombre: b.nombre }
        : null;
      res = b
        ? {
            bodega: b,
            aviso: `Bodega "${valor}" → "${b.nombre}" (confirmada).`,
          }
        : {
            error: `La bodega elegida para "${valor}" no es una de las sugeridas.`,
          };
    } else {
      // Pendiente: hasta que el usuario confirme, la fila no puede importarse
      if (r.tipo === 'aproximada') {
        item.resolucion = {
          accion: 'existente',
          id: r.item.id_bodega,
          nombre: r.item.nombre,
        };
      }
      res = {
        error:
          parecidas.length === 1
            ? `No encontramos la bodega "${valor}". ¿Se refiere a "${parecidas[0].nombre}"? Confírmelo o deje la fila sin importar.`
            : `"${valor}" se parece a varias bodegas (${parecidas.map((b) => `"${b.nombre}"`).join(', ')}). Elija cuál o deje la fila sin importar.`,
      };
    }
    if (res.error) item.error = res.error;
    cache.set(clave, res);
    return res;
  };
}

// Tipo nuevo: si las filas traen serie se registra como equipo con serie; si
// no, como consumible por unidad. Todas sus filas deben coincidir.
function registrarTipoNuevo(
  datos: DatosTipoNuevo,
  v: (campo: CampoImportacion) => string,
  numero: number,
  tiposNuevos: Map<string, TipoNuevo>,
  errores: string[],
): TipoContexto | undefined {
  const conSerie = !!v('numero_serie');
  if (!conSerie && !v('cantidad')) {
    errores.push(
      `El tipo nuevo "${datos.nombre}": la fila debe traer número de serie (equipo) o stock total (consumible) para saber cómo crearlo.`,
    );
    return undefined;
  }
  const clave = claveNombre(datos.nombre);
  let nuevo = tiposNuevos.get(clave);
  if (!nuevo) {
    nuevo = {
      id_temporal: -(tiposNuevos.size + 1),
      nombre: datos.nombre,
      categoria: datos.categoria ?? (conSerie ? 'Otro' : 'Consumible otro'),
      marca: datos.marca,
      modelo: datos.modelo,
      requiereSerialNumber: conSerie,
      unidadMedida: conSerie ? null : 'Unidad',
      fila: numero,
      filas: 0,
    };
    tiposNuevos.set(clave, nuevo);
  } else if (nuevo.requiereSerialNumber !== conSerie) {
    errores.push(
      `El tipo nuevo "${nuevo.nombre}" se usa ${nuevo.requiereSerialNumber ? 'con' : 'sin'} número de serie en la fila ${nuevo.fila} y ${conSerie ? 'con' : 'sin'} serie en esta fila; debe ser igual en todas.`,
    );
    return undefined;
  }
  return {
    id_tipo_equipo: nuevo.id_temporal,
    id_empresa: null,
    nombre: nuevo.nombre,
    requiereSerialNumber: nuevo.requiereSerialNumber,
    activo: true,
    garantiaDias: 0,
    unidadMedida: nuevo.unidadMedida,
  };
}

// Stock con 2 decimales (numeric(10,2)): evita restos de punto flotante
function redondear(n: number): number {
  return Math.round(n * 100) / 100;
}
