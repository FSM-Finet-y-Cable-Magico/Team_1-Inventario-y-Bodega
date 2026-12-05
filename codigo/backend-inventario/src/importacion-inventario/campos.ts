// sc-120 · Importación masiva de inventario · definición de los campos del sistema
//
// Cada fila de la planilla es un ítem: si el tipo de equipo requiere número de serie
// se crea una unidad (unidad_equipo); si no, la cantidad es el STOCK TOTAL que debe
// quedar en la bodega y se suma solo la diferencia con el stock actual (stock_consumible). La plantilla descargable usa estos nombres.

export const CAMPOS_IMPORTACION = [
  'tipo_equipo',
  'numero_serie',
  'cantidad',
  'bodega',
  'empresa',
  'mac_address',
  'modelo',
  'fecha_adquisicion',
  'proveedor',
  'observaciones',
  'estado',
] as const;

export type CampoImportacion = (typeof CAMPOS_IMPORTACION)[number];

export interface DefinicionCampo {
  campo: CampoImportacion;
  etiqueta: string;
  descripcion: string;
  // Obligatorio en el mapeo (sin esta columna no se puede validar)
  obligatorio: boolean;
  // Encabezados equivalentes (ya normalizados con normalizarEncabezado)
  alias: string[];
  ejemplo: string;
  // Encabezado en la plantilla descargable (por defecto, el nombre del campo)
  encabezado_plantilla?: string;
}

export const DEFINICION_CAMPOS: DefinicionCampo[] = [
  {
    campo: 'tipo_equipo',
    etiqueta: 'Tipo de equipo',
    descripcion:
      'Nombre (o id) del tipo de equipo tal como está en el catálogo de la empresa.',
    obligatorio: true,
    alias: [
      'tipo_equipo',
      'tipo_de_equipo',
      'tipo',
      'equipo',
      'id_tipo_equipo',
      'producto',
      'articulo',
      'item',
    ],
    ejemplo: 'ONT Huawei HG8145',
  },
  {
    campo: 'numero_serie',
    etiqueta: 'Número de serie',
    descripcion:
      'Obligatorio para equipos con serie individual; vacío para consumibles. 4 a 30 caracteres: mayúsculas, dígitos y guiones.',
    obligatorio: false,
    alias: [
      'numero_serie',
      'numero_de_serie',
      'nro_serie',
      'n_serie',
      'no_serie',
      'num_serie',
      'serie',
      'serial',
      'serial_number',
      'sn',
      'ns',
    ],
    ejemplo: 'HWTC-0001234',
  },
  {
    campo: 'cantidad',
    etiqueta: 'Stock total (consumibles)',
    descripcion:
      'Consumibles: stock TOTAL que debe haber en la bodega (entero ≥ 0). Se suma solo la diferencia con el stock actual; nunca se resta. Equipos con serie: vacía o 1.',
    obligatorio: false,
    encabezado_plantilla: 'stock_total',
    alias: [
      'stock_total',
      'cantidad',
      'cantidad_total',
      'cant',
      'qty',
      'quantity',
      'unidades',
      'stock',
    ],
    ejemplo: '50',
  },
  {
    campo: 'bodega',
    etiqueta: 'Bodega',
    descripcion: 'Nombre (o id) de una bodega activa de la empresa.',
    obligatorio: true,
    alias: [
      'bodega',
      'bodega_destino',
      'id_bodega',
      'almacen',
      'deposito',
      'warehouse',
    ],
    ejemplo: 'Bodega Central',
  },
  {
    campo: 'empresa',
    etiqueta: 'Empresa',
    descripcion:
      'Opcional: Finet o Cable Mágico (o su id). Vacío = la empresa del usuario. Solo el Superusuario puede importar en otra empresa.',
    obligatorio: false,
    alias: ['empresa', 'id_empresa', 'compania', 'company'],
    ejemplo: 'Finet',
  },
  {
    campo: 'mac_address',
    etiqueta: 'Dirección MAC',
    descripcion: 'Opcional, solo equipos con serie. Formato XX:XX:XX:XX:XX:XX.',
    obligatorio: false,
    alias: ['mac_address', 'mac', 'direccion_mac', 'mac_addr'],
    ejemplo: 'AA:BB:CC:DD:EE:01',
  },
  {
    campo: 'modelo',
    etiqueta: 'Modelo',
    descripcion: 'Opcional, solo equipos con serie (máx. 80 caracteres).',
    obligatorio: false,
    alias: ['modelo', 'model'],
    ejemplo: 'HG8145V5',
  },
  {
    campo: 'fecha_adquisicion',
    etiqueta: 'Fecha de adquisición',
    descripcion:
      'Opcional, solo equipos con serie. AAAA-MM-DD o DD/MM/AAAA; no puede ser futura. Calcula la garantía.',
    obligatorio: false,
    alias: [
      'fecha_adquisicion',
      'fecha_de_adquisicion',
      'fecha_compra',
      'fecha',
      'adquisicion',
    ],
    ejemplo: '2026-11-30',
  },
  {
    campo: 'proveedor',
    etiqueta: 'Proveedor',
    descripcion: 'Opcional, solo equipos con serie (máx. 80 caracteres).',
    obligatorio: false,
    alias: ['proveedor', 'supplier', 'vendor'],
    ejemplo: 'Proveedor Ejemplo SpA',
  },
  {
    campo: 'observaciones',
    etiqueta: 'Observaciones',
    descripcion: 'Opcional, solo equipos con serie (máx. 300 caracteres).',
    obligatorio: false,
    alias: ['observaciones', 'observacion', 'obs', 'comentarios', 'notas'],
    ejemplo: '',
  },
  {
    campo: 'estado',
    etiqueta: 'Estado',
    descripcion:
      "Opcional. Solo se admite 'En bodega' (el estado inicial de todo ingreso).",
    obligatorio: false,
    alias: ['estado', 'status'],
    ejemplo: 'En bodega',
  },
];

// Minúsculas, sin tildes y con separadores unificados: "Nº de Serie" → "n_de_serie"
export function normalizarEncabezado(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[º°]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// Comparación de textos (nombres de tipo, bodega, empresa): sin tildes, sin
// mayúsculas y con espacios colapsados. No altera el valor que se guarda.
export function normalizarTexto(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export type Mapeo = Partial<Record<CampoImportacion, string | null>>;

// Emparejamiento automático por nombre/alias. Determinista: cada columna se usa
// para un solo campo y cada campo toma la primera columna que coincide.
export function mapeoAutomatico(columnas: string[]): Mapeo {
  const mapeo: Mapeo = {};
  const usadas = new Set<string>();
  for (const def of DEFINICION_CAMPOS) {
    const columna = columnas.find(
      (c) => !usadas.has(c) && def.alias.includes(normalizarEncabezado(c)),
    );
    if (columna) {
      mapeo[def.campo] = columna;
      usadas.add(columna);
    }
  }
  return mapeo;
}
