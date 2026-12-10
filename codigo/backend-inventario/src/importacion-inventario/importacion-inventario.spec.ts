import ExcelJS from 'exceljs';
import { mapeoAutomatico, normalizarEncabezado } from './campos';
import { armarPlanilla, leerCsv, leerPlanilla, leerXlsx } from './parser';
import {
  avisoPorEstado,
  interpretarRespuesta,
  MapeoLlmService,
} from './mapeo-llm.service';
import {
  ContextoValidacion,
  erroresDeMapeo,
  ajustarSerie,
  interpretarFecha,
  OPCIONES_POR_DEFECTO,
  Resoluciones,
  validarFilas,
} from './validacion';
import {
  interpretarMapeo,
  interpretarOpciones,
  interpretarResoluciones,
  puedeConfirmar,
} from './importacion-inventario.service';

// sc-120 · Importación masiva de inventario. Datos ficticios.

describe('parser de planillas', () => {
  it('lee CSV con ";" , comillas, saltos de línea internos y BOM', () => {
    const csv =
      '\uFEFFtipo;serie;obs\r\n"ONT; Modelo X";SN-0001;"línea 1\nlínea 2"\r\nRouter;SN-0002;"dice ""hola"""\r\n';
    expect(leerCsv(Buffer.from(csv, 'utf8'))).toEqual([
      ['tipo', 'serie', 'obs'],
      ['ONT; Modelo X', 'SN-0001', 'línea 1\nlínea 2'],
      ['Router', 'SN-0002', 'dice "hola"'],
    ]);
  });

  it('lee CSV con coma y acepta Latin-1', () => {
    const latin1 = Buffer.from('tipo,bodega\nCable,Bodega Señal\n', 'latin1');
    expect(leerCsv(latin1)[1]).toEqual(['Cable', 'Bodega Señal']);
  });

  it('descarta filas vacías, nombra columnas sin encabezado y numera filas', () => {
    const p = armarPlanilla([
      [],
      ['tipo', '', 'tipo'],
      ['A', 'x', 'B'],
      ['', '', ''],
      ['C', 'y', 'D'],
    ]);
    expect(p.columnas).toEqual(['tipo', 'Columna 2', 'tipo (2)']);
    expect(p.filas).toEqual([
      ['A', 'x', 'B'],
      ['C', 'y', 'D'],
    ]);
    expect(p.numerosFila).toEqual([3, 5]);
  });

  it('rechaza formatos no soportados y planillas sin filas', async () => {
    await expect(leerPlanilla(Buffer.from('a'), 'x.xls')).rejects.toThrow(
      /no soportado/,
    );
    await expect(
      leerPlanilla(Buffer.from('tipo;serie\n'), 'x.csv'),
    ).rejects.toThrow(/solo tiene encabezados/);
  });

  it('lee .xlsx conservando textos, enteros y fechas como AAAA-MM-DD', async () => {
    const libro = new ExcelJS.Workbook();
    const hoja = libro.addWorksheet('Datos');
    hoja.addRow(['Serie', 'Cantidad', 'Fecha', 'Texto']);
    hoja.addRow(['SN-0003', 25, new Date(Date.UTC(2026, 0, 31)), 'ONT']);
    const buffer = Buffer.from(await libro.xlsx.writeBuffer());
    expect(await leerXlsx(buffer)).toEqual([
      ['Serie', 'Cantidad', 'Fecha', 'Texto'],
      ['SN-0003', '25', '2026-01-31', 'ONT'],
    ]);
  });
});

describe('mapeo de columnas', () => {
  it('normaliza encabezados', () => {
    expect(normalizarEncabezado('  Nº de Serie ')).toBe('n_de_serie');
    expect(normalizarEncabezado('Dirección MAC')).toBe('direccion_mac');
  });

  it('empareja automáticamente por alias, sin repetir columnas', () => {
    const mapeo = mapeoAutomatico([
      'Bodega',
      'N° Serie',
      'Tipo de equipo',
      'MAC',
      'Columna rara',
    ]);
    expect(mapeo).toEqual({
      tipo_equipo: 'Tipo de equipo',
      numero_serie: 'N° Serie',
      bodega: 'Bodega',
      mac_address: 'MAC',
    });
  });

  it('valida el mapeo enviado por el usuario', () => {
    const columnas = ['a', 'b', 'c'];
    expect(
      erroresDeMapeo(
        { tipo_equipo: 'a', bodega: 'b', cantidad: 'c' },
        columnas,
      ),
    ).toEqual([]);
    const errores = erroresDeMapeo(
      { tipo_equipo: 'a', bodega: 'a', numero_serie: 'zz' },
      columnas,
    );
    expect(errores.join(' ')).toMatch(/asignada a dos campos/);
    expect(errores.join(' ')).toMatch(/"zz" no existe/);
    expect(erroresDeMapeo({ tipo_equipo: 'a' }, columnas).join(' ')).toMatch(
      /Bodega/,
    );
  });

  it('rechaza campos desconocidos y JSON inválido', () => {
    expect(() => interpretarMapeo('{"precio":"a"}')).toThrow(/desconocido/);
    expect(() => interpretarMapeo('{no json')).toThrow(/JSON/);
    expect(interpretarOpciones(undefined)).toEqual(OPCIONES_POR_DEFECTO);
    // sc-156: un formato_fecha de un cliente anterior se ignora
    expect(
      interpretarOpciones({
        formato_fecha: 'YYYY',
        serie_rellenar_ceros: true,
      }),
    ).toEqual({ ...OPCIONES_POR_DEFECTO, serie_rellenar_ceros: true });
  });
});

describe('sugerencia con LLM (OpenRouter / OpenCode Zen)', () => {
  const columnas = ['Equipo', 'S/N', 'Depósito'];

  it('solo acepta columnas existentes y no repetidas; ignora campos desconocidos', () => {
    const r = interpretarRespuesta(
      '```json\n{"mapeo":{"tipo_equipo":"Equipo","numero_serie":"S/N","bodega":"S/N","modelo":"Inventada","precio":"Equipo"},"formato_fecha":"DD/MM/AAAA"}\n```',
      columnas,
    );
    expect(r).toEqual({
      mapeo: { tipo_equipo: 'Equipo', numero_serie: 'S/N' },
    });
    expect(interpretarRespuesta('no sé', columnas)).toBeNull();
  });

  it('sin API key no llama al servicio y pide emparejar a mano', async () => {
    const fetchFn = jest.fn();
    const r = await new MapeoLlmService({}, fetchFn).sugerir(columnas, []);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(r.sugerencia).toBeNull();
    expect(r.aviso).toMatch(/manualmente/);
  });

  it('envía solo encabezados y pocas filas recortadas, con el modelo configurado', async () => {
    const fetchFn = jest.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          choices: [
            { message: { content: '{"mapeo":{"tipo_equipo":"Equipo"}}' } },
          ],
        }),
    });
    const servicio = new MapeoLlmService(
      {
        OPENROUTER_API_KEY: 'clave-de-prueba',
        OPENROUTER_MODEL: 'modelo/x:free',
      },
      fetchFn,
    );
    const filas = Array.from({ length: 10 }, (_, i) => [
      `ONT-${i}`,
      'X'.repeat(100),
      'B1',
    ]);
    const r = await servicio.sugerir(columnas, filas);
    expect(r.sugerencia?.mapeo).toEqual({ tipo_equipo: 'Equipo' });
    const llamada = fetchFn.mock.calls[0] as [string, { body: string }];
    const cuerpo = JSON.parse(llamada[1].body) as {
      model: string;
      messages: { content: string }[];
    };
    expect(cuerpo.model).toBe('modelo/x:free');
    const enviado = JSON.parse(cuerpo.messages[1].content) as {
      columnas: string[];
      filas_muestra: Record<string, string>[];
    };
    expect(enviado.columnas).toEqual(columnas);
    expect(enviado.filas_muestra).toHaveLength(3);
    expect(enviado.filas_muestra[0]['S/N']).toHaveLength(40);
  });

  it('sc-156: proveedor configurable con LLM_* y fallback a OPENROUTER_*', async () => {
    const respuesta = {
      ok: true,
      json: () =>
        Promise.resolve({ choices: [{ message: { content: '{}' } }] }),
    };
    const fetchFn = jest.fn().mockResolvedValue(respuesta);
    const zen = new MapeoLlmService(
      {
        LLM_BASE_URL: 'https://opencode.ai/inference/openai/v1/',
        LLM_API_KEY: 'clave-zen',
        LLM_MODEL: 'deepseek-v4.1-flash',
        OPENROUTER_API_KEY: 'clave-or',
        OPENROUTER_MODEL: 'otro/modelo',
      },
      fetchFn,
    );
    await zen.sugerir(columnas, []);
    const [url, init] = fetchFn.mock.calls[0] as [
      string,
      { body: string; headers: Record<string, string> },
    ];
    expect(url).toBe(
      'https://opencode.ai/inference/openai/v1/chat/completions',
    );
    expect(init.headers.Authorization).toBe('Bearer clave-zen');
    expect((JSON.parse(init.body) as { model: string }).model).toBe(
      'deepseek-v4.1-flash',
    );

    // Solo OPENROUTER_*: URL y modelo por defecto
    const or = new MapeoLlmService({ OPENROUTER_API_KEY: 'k' }, fetchFn);
    expect(or.urlChat()).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(or.modelo()).toBe('nvidia/nemotron-3.5-super-vl:free');
    // Una URL que ya trae /chat/completions no se duplica
    expect(
      new MapeoLlmService({
        LLM_BASE_URL: 'https://x.test/v1/chat/completions',
      }).urlChat(),
    ).toBe('https://x.test/v1/chat/completions');
  });

  it('sc-156: mensajes claros para modelo inexistente (404) y saturado (429)', async () => {
    const fetchFn = jest.fn().mockResolvedValue({ ok: false, status: 404 });
    const r = await new MapeoLlmService(
      { LLM_API_KEY: 'k', LLM_MODEL: 'no/existe' },
      fetchFn,
    ).sugerir(columnas, []);
    expect(r.aviso).toMatch(/"no\/existe" no existe/);
    expect(avisoPorEstado(429, 'm')).toMatch(/saturado/);
    expect(avisoPorEstado(401, 'm')).toMatch(/clave/);
    expect(avisoPorEstado(500, 'm')).toMatch(/HTTP 500/);
  });

  it('si el servicio falla devuelve aviso sin romper', async () => {
    const fetchFn = jest.fn().mockRejectedValue(new Error('red caída'));
    const r = await new MapeoLlmService(
      { OPENROUTER_API_KEY: 'k' },
      fetchFn,
    ).sugerir(columnas, []);
    expect(r.sugerencia).toBeNull();
    expect(r.aviso).toMatch(/No se pudo contactar/);
  });
});

describe('validación de filas', () => {
  const ctx = (
    extra: Partial<ContextoValidacion> = {},
  ): ContextoValidacion => ({
    idEmpresaActor: 1,
    empresas: [
      { id: 1, nombre: 'Finet' },
      { id: 2, nombre: 'Cable Mágico' },
    ],
    tipos: [
      {
        id_tipo_equipo: 10,
        id_empresa: 1,
        nombre: 'ONT Prueba',
        requiereSerialNumber: true,
        activo: true,
        garantiaDias: 30,
        unidadMedida: null,
      },
      {
        id_tipo_equipo: 11,
        id_empresa: 1,
        nombre: 'Conector Prueba',
        requiereSerialNumber: false,
        activo: true,
        garantiaDias: 0,
        unidadMedida: 'unidades',
      },
      {
        id_tipo_equipo: 12,
        id_empresa: 1,
        nombre: 'Tipo Inactivo',
        requiereSerialNumber: true,
        activo: false,
        garantiaDias: 0,
        unidadMedida: null,
      },
      {
        id_tipo_equipo: 20,
        id_empresa: 2,
        nombre: 'ONT Prueba',
        requiereSerialNumber: true,
        activo: true,
        garantiaDias: 0,
        unidadMedida: null,
      },
    ],
    bodegas: [
      { id_bodega: 1, id_empresa: 1, nombre: 'Bodega Norte', activa: true },
      { id_bodega: 2, id_empresa: 1, nombre: 'Bodega Cerrada', activa: false },
      { id_bodega: 4, id_empresa: 1, nombre: 'Bodega Este', activa: true },
      { id_bodega: 3, id_empresa: 2, nombre: 'Bodega Sur', activa: true },
    ],
    unidadesExistentes: new Map([
      [
        'SN-EXISTE',
        {
          id_empresa: 1,
          id_tipo_equipo: 10,
          tipo_equipo: 'ONT Prueba',
          id_bodega_actual: 1,
          bodega: 'Bodega Norte',
          estado: 'En bodega',
          mac_address: 'AA:BB:CC:DD:EE:FF',
          modelo: 'M1',
          fecha_adquisicion: '2026-01-10',
          proveedor: null,
          observaciones: null,
        },
      ],
      [
        'SN-OTRA-EMPRESA',
        {
          id_empresa: 2,
          id_tipo_equipo: 20,
          tipo_equipo: 'ONT Prueba',
          id_bodega_actual: 3,
          bodega: 'Bodega Sur',
          estado: 'Instalado en cliente',
          mac_address: null,
          modelo: null,
          fecha_adquisicion: null,
          proveedor: null,
          observaciones: null,
        },
      ],
    ]),
    macsExistentes: new Set(['AA:BB:CC:DD:EE:FF']),
    stockActual: new Map([['11:4', 30.5]]),
    hoy: new Date(2026, 11, 5, 12),
    ...extra,
  });
  const columnas = [
    'tipo',
    'serie',
    'cant',
    'bodega',
    'mac',
    'fecha',
    'empresa',
    'estado',
    'modelo',
  ];
  const mapeo = {
    tipo_equipo: 'tipo',
    numero_serie: 'serie',
    cantidad: 'cant',
    bodega: 'bodega',
    mac_address: 'mac',
    fecha_adquisicion: 'fecha',
    empresa: 'empresa',
    estado: 'estado',
    modelo: 'modelo',
  };
  const validar = (
    filas: string[][],
    c = ctx(),
    opciones = OPCIONES_POR_DEFECTO,
    resoluciones?: Resoluciones,
  ) =>
    validarFilas(
      columnas,
      filas,
      filas.map((_, i) => i + 2),
      mapeo,
      opciones,
      c,
      resoluciones,
    );

  it('acepta unidades y consumibles válidos y calcula la garantía', () => {
    const r = validar([
      [
        'ont prueba',
        'SN-0001',
        '',
        'Bodega Norte',
        'aa:bb:cc:00:00:01',
        '01/11/2026',
        '',
        'En bodega',
        'M1',
      ],
      ['Conector Prueba', '', '40', '1', '', '', 'Finet', '', ''],
    ]);
    expect(r.resumen).toMatchObject({
      total: 2,
      validas: 2,
      con_error: 0,
      unidades: 1,
      consumibles: 1,
      cantidad_consumibles: 40,
    });
    expect(r.filas[0].datos).toMatchObject({
      clase: 'unidad',
      id_tipo_equipo: 10,
      id_bodega: 1,
      numero_serie: 'SN-0001',
      mac_address: 'AA:BB:CC:00:00:01',
      fecha_adquisicion: '2026-11-01',
      fecha_venc_garantia: '2026-12-01',
      modelo: 'M1',
    });
    expect(r.filas[1].datos).toMatchObject({
      clase: 'consumible',
      cantidad: 40,
      numero_serie: null,
    });
  });

  it('marca series duplicadas en el archivo como error', () => {
    const r = validar([
      ['ONT Prueba', 'SN-0001', '', 'Bodega Norte', '', '', '', '', ''],
      ['ONT Prueba', 'SN-0001', '', 'Bodega Norte', '', '', '', '', ''],
    ]);
    expect(r.filas[0].errores).toEqual([]);
    expect(r.filas[1].errores[0]).toMatch(/repetido en el archivo \(fila 2\)/);
    expect(r.resumen.con_error).toBe(1);
  });

  it('reimportación: una serie ya registrada se omite (no es error ni se guarda)', () => {
    const r = validar([
      // Igual a lo registrado (incluida su propia MAC): se omite sin diferencias
      [
        'ONT Prueba',
        'SN-EXISTE',
        '',
        'Bodega Norte',
        'aa:bb:cc:dd:ee:ff',
        '10/01/2026',
        '',
        '',
        'M1',
      ],
      ['ONT Prueba', 'SN-0002', '', 'Bodega Norte', '', '', '', '', ''],
    ]);
    expect(r.filas[0]).toMatchObject({
      omitida: true,
      datos: null,
      errores: [],
    });
    expect(r.filas[0].advertencias).toEqual([
      'Ya existe en el sistema (estado actual: En bodega); se omite.',
    ]);
    expect(r.resumen).toMatchObject({ con_error: 0, omitidas: 1, unidades: 1 });
  });

  it('reimportación: avisa diferencias con lo registrado sin modificar nada', () => {
    const r = validar([
      [
        'ONT Prueba',
        'SN-EXISTE',
        '',
        'Bodega No Existe',
        '11:22:33:44:55:66',
        '',
        '',
        '',
        'M9',
      ],
    ]);
    const f = r.filas[0];
    expect(f.omitida).toBe(true);
    expect(f.errores).toEqual([]);
    const avisos = f.advertencias.join(' ');
    expect(avisos).toMatch(
      /Diferencia en bodega: planilla "Bodega No Existe", sistema "Bodega Norte"/,
    );
    expect(avisos).toMatch(/Diferencia en MAC/);
    expect(avisos).toMatch(/Diferencia en modelo: planilla "M9", sistema "M1"/);
    expect(r.resumen.unidades + r.resumen.consumibles).toBe(0);
    // Sin filas nuevas no se puede confirmar
    expect(puedeConfirmar(r)).toBe(false);
  });

  it('reimportación: serie existente repetida en el archivo sigue siendo error', () => {
    const r = validar([
      ['ONT Prueba', 'SN-EXISTE', '', 'Bodega Norte', '', '', '', '', ''],
      ['ONT Prueba', 'SN-EXISTE', '', 'Bodega Norte', '', '', '', '', ''],
    ]);
    expect(r.filas[0].omitida).toBe(true);
    expect(r.filas[1].omitida).toBe(false);
    expect(r.filas[1].errores[0]).toMatch(/repetido en el archivo \(fila 2\)/);
  });

  it('reimportación: no revela datos de una unidad de otra empresa', () => {
    const r = validar([
      ['ONT Prueba', 'SN-OTRA-EMPRESA', '', 'Bodega Norte', '', '', '', '', ''],
    ]);
    expect(r.filas[0].omitida).toBe(true);
    expect(r.filas[0].advertencias[0]).toBe(
      'Ya existe en el sistema; se omite.',
    );
    expect(r.filas[0].advertencias.join(' ')).not.toMatch(
      /Bodega Sur|Instalado/,
    );
  });

  it('valida formato de serie y MAC; no corrige salvo opción explícita', () => {
    const filas = [
      [
        'ONT Prueba',
        'sn 01',
        '',
        'Bodega Norte',
        'AABBCC000001',
        '',
        '',
        '',
        '',
      ],
    ];
    const sin = validar(filas);
    expect(sin.filas[0].errores.join(' ')).toMatch(
      /Número de serie "sn 01" inválido/,
    );
    expect(sin.filas[0].errores.join(' ')).toMatch(
      /MAC "AABBCC000001" inválida/,
    );
    const con = validar(
      [
        [
          'ONT Prueba',
          'sn-01',
          '',
          'Bodega Norte',
          'AABBCC000001',
          '',
          '',
          '',
          '',
        ],
      ],
      ctx(),
      { ...OPCIONES_POR_DEFECTO, serie_mayusculas: true, mac_unificar: true },
    );
    expect(con.filas[0].errores).toEqual([]);
    expect(con.filas[0].datos).toMatchObject({
      numero_serie: 'SN-01',
      mac_address: 'AA:BB:CC:00:00:01',
    });
  });

  it('detecta MAC existente aunque use otro separador y MAC repetida en el archivo', () => {
    const r = validar([
      [
        'ONT Prueba',
        'SN-0005',
        '',
        'Bodega Norte',
        'aa-bb-cc-dd-ee-ff',
        '',
        '',
        '',
        '',
      ],
      [
        'ONT Prueba',
        'SN-0006',
        '',
        'Bodega Norte',
        '11:22:33:44:55:66',
        '',
        '',
        '',
        '',
      ],
      [
        'ONT Prueba',
        'SN-0007',
        '',
        'Bodega Norte',
        '11-22-33-44-55-66',
        '',
        '',
        '',
        '',
      ],
    ]);
    expect(r.filas[0].errores[0]).toMatch(/ya está registrada/);
    expect(r.filas[1].errores).toEqual([]);
    expect(r.filas[2].errores[0]).toMatch(/repetida en el archivo \(fila 3\)/);
  });

  it('valida tipo, bodega, estado, cantidad y campos de consumibles', () => {
    const r = validar([
      ['No Existe', 'SN-0010', '', 'Bodega Norte', '', '', '', '', ''],
      ['Tipo Inactivo', 'SN-0011', '', 'Bodega Norte', '', '', '', '', ''],
      ['ONT Prueba', 'SN-0012', '', 'Bodega Cerrada', '', '', '', '', ''],
      [
        'ONT Prueba',
        'SN-0013',
        '',
        'Bodega Norte',
        '',
        '',
        '',
        'Instalado en cliente',
        '',
      ],
      ['ONT Prueba', 'SN-0014', '3', 'Bodega Norte', '', '', '', '', ''],
      ['Conector Prueba', 'SN-0015', '2.5', 'Bodega Norte', '', '', '', '', ''],
      ['Conector Prueba', '', '', 'Bodega Este', '', '', '', '', ''],
    ]);
    const e = r.filas.map((f) => f.errores.join(' '));
    // sc-158: un tipo inexistente se propone crear (ver "resolver valores")
    expect(e[0]).toBe('');
    expect(r.filas[0].datos?.tipo_nuevo).toBe(true);
    expect(e[1]).toMatch(/inactivo/);
    expect(e[2]).toMatch(/no está activa/);
    expect(e[3]).toMatch(/no admitido/);
    expect(e[4]).toMatch(/de a una unidad/);
    expect(e[5]).toMatch(/no admite número de serie/);
    expect(e[5]).toMatch(/Stock total "2.5" inválido/);
    expect(e[6]).toMatch(/stock total es obligatorio/);
  });

  it('consumibles: la cantidad es el stock total; se suma solo la diferencia', () => {
    // Bodega Este tiene 30,5 del conector (tipo 11); Bodega Norte, 0
    const r = validar([
      ['Conector Prueba', '', '50', 'Bodega Este', '', '', '', '', 'M2'],
      ['Conector Prueba', '', '0', 'Bodega Norte', '', '', '', '', ''],
    ]);
    expect(r.filas[0].errores).toEqual([]);
    expect(r.filas[0].datos).toMatchObject({
      cantidad: 19.5,
      stock_total: 50,
      stock_actual: 30.5,
    });
    expect(r.filas[0].advertencias[0]).toMatch(
      /se suman 19.5 para llegar a 50/,
    );
    expect(r.filas[0].advertencias[1]).toMatch(/no se guardan: modelo/);
    // Stock total 0 con stock 0: sin cambios
    expect(r.filas[1]).toMatchObject({ omitida: true, datos: null });
    expect(r.filas[1].advertencias[0]).toMatch(/Sin cambios/);
    expect(r.resumen).toMatchObject({
      consumibles: 1,
      cantidad_consumibles: 19.5,
      omitidas: 1,
    });
  });

  it('consumibles: menos que el stock actual no resta nada y se omite con aviso', () => {
    const r = validar([
      ['Conector Prueba', '', '10', 'Bodega Este', '', '', '', '', ''],
    ]);
    expect(r.filas[0]).toMatchObject({
      omitida: true,
      datos: null,
      errores: [],
    });
    expect(r.filas[0].advertencias[0]).toMatch(
      /indica 10 .* stock actual es 30.5; no se resta nada/,
    );
    expect(puedeConfirmar(r)).toBe(false);
  });

  it('consumibles: mismo consumible y bodega repetidos en el archivo es error', () => {
    const r = validar([
      ['Conector Prueba', '', '50', 'Bodega Este', '', '', '', '', ''],
      ['conector prueba', '', '60', '4', '', '', '', '', ''],
    ]);
    expect(r.filas[0].errores).toEqual([]);
    expect(r.filas[1].errores[0]).toMatch(/repetido en el archivo \(fila 2\)/);
  });

  it('sc-156: fechas se reconocen solas (día antes que mes), sin corregir imposibles', () => {
    expect(interpretarFecha('2026-02-28')).toBe('2026-02-28');
    expect(interpretarFecha('2026/2/8')).toBe('2026-02-08');
    expect(interpretarFecha('03/04/2026')).toBe('2026-04-03');
    expect(interpretarFecha('20/10/2026')).toBe('2026-10-20');
    expect(interpretarFecha('20-10-2026')).toBe('2026-10-20');
    expect(interpretarFecha('20.10.2026')).toBe('2026-10-20');
    expect(interpretarFecha('5/1/26')).toBe('2026-01-05');
    expect(interpretarFecha('5/1/99')).toBe('1999-01-05');
    expect(interpretarFecha('2026-10-20 00:00:00')).toBe('2026-10-20');
    expect(interpretarFecha('2026-10-20T00:00:00.000Z')).toBe('2026-10-20');
    // número de serie de fecha de Excel (46315 = 2026-10-20)
    expect(interpretarFecha('46315')).toBe('2026-10-20');
    expect(interpretarFecha('31/02/2026')).toBeNull();
    // MM/DD no se acepta: 10/20/2026 sería el mes 20
    expect(interpretarFecha('10/20/2026')).toBeNull();
    expect(interpretarFecha('ayer')).toBeNull();
    expect(interpretarFecha('123')).toBeNull();
    const r = validar([
      [
        'ONT Prueba',
        'SN-0020',
        '',
        'Bodega Norte',
        '',
        '2026-12-06',
        '',
        '',
        '',
      ],
    ]);
    expect(r.filas[0].errores[0]).toMatch(/no puede ser futura/);
  });

  it('sc-156: fecha DD/MM y DD-MM se aceptan en la validación', () => {
    const r = validar([
      ['ONT Prueba', 'SN-0040', '', '1', '', '20/10/2026', '', '', ''],
      ['ONT Prueba', 'SN-0041', '', '1', '', '20-10-2026', '', '', ''],
    ]);
    expect(r.filas.map((f) => f.errores)).toEqual([[], []]);
    expect(r.filas[0].datos?.fecha_adquisicion).toBe('2026-10-20');
    expect(r.filas[1].datos?.fecha_adquisicion).toBe('2026-10-20');
  });

  it('sc-156: ajustarSerie aplica mayúsculas y relleno solo si se marcan', () => {
    const ninguna = OPCIONES_POR_DEFECTO;
    const ambas = {
      ...OPCIONES_POR_DEFECTO,
      serie_mayusculas: true,
      serie_rellenar_ceros: true,
    };
    expect(ajustarSerie(' x1 ', ninguna)).toBe('x1');
    expect(ajustarSerie('x1', ambas)).toBe('00X1');
    expect(ajustarSerie('ABC', ambas)).toBe('0ABC');
    expect(ajustarSerie('ABCD', ambas)).toBe('ABCD');
    expect(ajustarSerie('', ambas)).toBe('');
  });

  it('sc-156: relleno con ceros opcional, muestra original → resultante', () => {
    const fila = [['ONT Prueba', 'X1', '', '1', '', '', '', '', '']];
    const sin = validar(fila);
    expect(sin.filas[0].errores[0]).toMatch(/"X1" inválido/);
    expect(sin.filas[0].errores[0]).toMatch(/Rellenar series cortas/);
    const con = validar(fila, ctx(), {
      ...OPCIONES_POR_DEFECTO,
      serie_rellenar_ceros: true,
    });
    expect(con.filas[0].errores).toEqual([]);
    expect(con.filas[0].datos?.numero_serie).toBe('00X1');
    expect(con.filas[0].advertencias).toContain(
      'Serie ajustada: "X1" → "00X1".',
    );
  });

  it('sc-156: el relleno que genera un duplicado es error (archivo) u omitida (sistema)', () => {
    const opciones = { ...OPCIONES_POR_DEFECTO, serie_rellenar_ceros: true };
    const enArchivo = validar(
      [
        ['ONT Prueba', 'X1', '', '1', '', '', '', '', ''],
        ['ONT Prueba', '00X1', '', '1', '', '', '', '', ''],
      ],
      ctx(),
      opciones,
    );
    expect(enArchivo.filas[0].errores).toEqual([]);
    expect(enArchivo.filas[1].errores[0]).toMatch(
      /"00X1" está repetido en el archivo \(fila 2\)/,
    );
    const base = ctx();
    const existentes = new Map(base.unidadesExistentes);
    existentes.set('0EXI', { ...base.unidadesExistentes.get('SN-EXISTE')! });
    const enSistema = validar(
      [['ONT Prueba', 'EXI', '', '1', '', '', '', '', '']],
      ctx({ unidadesExistentes: existentes }),
      opciones,
    );
    expect(enSistema.filas[0].omitida).toBe(true);
  });

  describe('sc-158: resolver tipos y bodegas escritos de otra forma', () => {
    const fila = (tipo: string, bodega: string, serie = '', cant = '') => [
      tipo,
      serie,
      cant,
      bodega,
      '',
      '',
      '',
      '',
      '',
    ];

    it('bodegas: mismo nombre con otras mayúsculas/signos se acepta; parecidas se confirman', () => {
      const r = validar([
        fila('ONT Prueba', 'bodega-norte', 'SN-1001'),
        fila('ONT Prueba', 'BODEGA  NORTE.', 'SN-1002'),
        fila('ONT Prueba', 'Norte', 'SN-1003'),
        fila('ONT Prueba', 'Bodega Nrote', 'SN-1004'),
        fila('ONT Prueba', 'Bdg Este', 'SN-1005'),
      ]);
      expect(r.filas[0].errores).toEqual([]);
      expect(r.filas[1].errores).toEqual([]);
      expect(r.filas.map((f) => f.datos?.id_bodega ?? null)).toEqual([
        1,
        1,
        null,
        null,
        null,
      ]);
      for (const f of r.filas.slice(2)) {
        expect(f.errores[0]).toMatch(
          /No encontramos la bodega .* ¿Se refiere a/,
        );
      }
      const norte = r.valores_a_resolver.find((x) => x.valor === 'Norte')!;
      expect(norte).toMatchObject({
        campo: 'bodega',
        filas: 1,
        origen: 'pendiente',
        resolucion: { accion: 'existente', id: 1 },
      });
      expect(norte.candidatos).toEqual([expect.objectContaining({ id: 1 })]);
      expect(norte.candidatos[0].puntaje).toBeGreaterThanOrEqual(90);
      // confirmadas por el usuario
      const ok = validar(
        r.filas.map((f) => [
          'ONT Prueba',
          f.valores.numero_serie!,
          '',
          f.valores.bodega!,
          '',
          '',
          '',
          '',
          '',
        ]),
        ctx(),
        OPCIONES_POR_DEFECTO,
        {
          tipos: {},
          bodegas: {
            Norte: { accion: 'existente', id: 1 },
            'Bodega Nrote': { accion: 'existente', id: 1 },
            'Bdg Este': { accion: 'existente', id: 4 },
          },
        },
      );
      expect(ok.filas.map((f) => f.datos?.id_bodega)).toEqual([1, 1, 1, 1, 4]);
    });

    it('bodega inexistente: aviso claro, esas filas no se importan y el resto sí', () => {
      const filas = [
        fila('ONT Prueba', 'Bodega Sur Oriente', 'SN-1010'),
        fila('ONT Prueba', 'Bodega Sur Oriente', 'SN-1011'),
        fila('ONT Prueba', 'Bodega Norte', 'SN-1012'),
      ];
      const r = validar(filas);
      expect(r.filas.map((f) => f.errores)).toEqual([[], [], []]);
      expect(r.filas.map((f) => f.omitida)).toEqual([true, true, false]);
      expect(r.filas[0].advertencias[0]).toMatch(
        /no existe en su empresa: esta fila no se importa/,
      );
      expect(r.valores_a_resolver[0]).toMatchObject({
        campo: 'bodega',
        filas: 2,
        origen: 'automatica',
        resolucion: { accion: 'omitir' },
        candidatos: [],
      });
      expect(puedeConfirmar(r)).toBe(true);
      // aunque el cliente envíe una asignación, no se acepta
      const forzada = validar(filas, ctx(), OPCIONES_POR_DEFECTO, {
        tipos: {},
        bodegas: { 'Bodega Sur Oriente': { accion: 'existente', id: 4 } },
      });
      expect(forzada.filas[0].omitida).toBe(true);
    });

    it('bodega parecida: hay que confirmarla o dejar las filas sin importar', () => {
      const filas = [fila('ONT Prueba', 'Bodega Esste', 'SN-1013')];
      const sin = validar(filas);
      expect(sin.filas[0].errores[0]).toMatch(
        /No encontramos la bodega "Bodega Esste". ¿Se refiere a "Bodega Este"\?/,
      );
      expect(sin.valores_a_resolver[0]).toMatchObject({
        campo: 'bodega',
        origen: 'pendiente',
        candidatos: [expect.objectContaining({ id: 4 })],
      });
      const si = validar(filas, ctx(), OPCIONES_POR_DEFECTO, {
        tipos: {},
        bodegas: { 'Bodega Esste': { accion: 'existente', id: 4 } },
      });
      expect(si.filas[0].errores).toEqual([]);
      expect(si.filas[0].datos?.id_bodega).toBe(4);
      const no = validar(filas, ctx(), OPCIONES_POR_DEFECTO, {
        tipos: {},
        bodegas: { 'Bodega Esste': { accion: 'omitir' } },
      });
      expect(no.filas[0].omitida).toBe(true);
      // no se puede confirmar una bodega que no es la sugerida
      const otra = validar(filas, ctx(), OPCIONES_POR_DEFECTO, {
        tipos: {},
        bodegas: { 'Bodega Esste': { accion: 'existente', id: 1 } },
      });
      expect(otra.filas[0].errores[0]).toMatch(/no es una de las sugeridas/);
    });

    it('abreviaturas con error de tipeo y el mismo valor escrito distinto se agrupan', () => {
      const r = validar([
        fila('ONT Prueba', 'Bdg Nrte', 'SN-1060'),
        fila('Equipo Nuevo Z', 'Bodega Norte', 'SN-1061'),
        fila('equipo-nuevo-z', 'Bodega Norte', 'SN-1062'),
      ]);
      expect(r.filas[0].errores[0]).toMatch(/¿Se refiere a "Bodega Norte"\?/);
      expect(r.filas[1].errores).toEqual([]);
      expect(r.filas[2].errores).toEqual([]);
      const nuevos = r.valores_a_resolver.filter(
        (x) => x.campo === 'tipo_equipo',
      );
      expect(nuevos).toHaveLength(1);
      expect(nuevos[0].filas).toBe(2);
      // la elección del usuario aplica aunque venga con otras mayúsculas
      const elegido = validar(
        [fila('equipo-nuevo-z', 'Bodega Norte', 'SN-1063')],
        ctx(),
        OPCIONES_POR_DEFECTO,
        {
          tipos: { 'Equipo Nuevo Z': { accion: 'existente', id: 10 } },
          bodegas: {},
        },
      );
      expect(elegido.filas[0].datos?.id_tipo_equipo).toBe(10);
    });

    it('números distintos nunca se confunden', () => {
      const r = validar([fila('ONT Prueba', 'Bodega Norte 2', 'SN-1020')]);
      expect(r.filas[0].omitida).toBe(true);
      expect(r.filas[0].advertencias[0]).toMatch(/no existe en su empresa/);
    });

    it('tipo escrito de otra forma se reconoce; inexistente se propone crear', () => {
      const r = validar([
        fila('ont-prueba', 'Bodega Norte', 'SN-1030'),
        fila('Router Nuevo X', 'Bodega Norte', 'SN-1031'),
        fila('router nuevo x', 'Bodega Norte', 'SN-1032'),
        fila('Cinta Aislante', 'Bodega Norte', '', '10'),
      ]);
      expect(r.filas.map((f) => f.errores)).toEqual([[], [], [], []]);
      expect(r.filas[0].datos).toMatchObject({
        id_tipo_equipo: 10,
        tipo_nuevo: false,
      });
      // "Router Nuevo X" y "router nuevo x" son el mismo tipo nuevo
      expect(r.filas[1].datos?.id_tipo_equipo).toBe(
        r.filas[2].datos?.id_tipo_equipo,
      );
      expect(r.filas[1].datos?.id_tipo_equipo).toBeLessThan(0);
      expect(r.tipos_nuevos).toEqual([
        expect.objectContaining({
          nombre: 'Router Nuevo X',
          requiereSerialNumber: true,
          categoria: 'Otro',
          filas: 2,
        }),
        expect.objectContaining({
          nombre: 'Cinta Aislante',
          requiereSerialNumber: false,
          unidadMedida: 'Unidad',
          categoria: 'Consumible otro',
          filas: 1,
        }),
      ]);
      expect(r.filas[3].datos).toMatchObject({
        clase: 'consumible',
        cantidad: 10,
        stock_actual: 0,
      });
      const v = r.valores_a_resolver.find((x) => x.valor === 'Router Nuevo X')!;
      expect(v.resolucion).toMatchObject({
        accion: 'crear',
        nombre: 'Router Nuevo X',
        requiereSerialNumber: true,
      });
    });

    it('el usuario puede editar el tipo nuevo o asignarlo a uno existente', () => {
      const filas = [fila('Rtr Nvo', 'Bodega Norte', 'SN-1040')];
      const editado = validar(filas, ctx(), OPCIONES_POR_DEFECTO, {
        tipos: {
          'Rtr Nvo': {
            accion: 'crear',
            nombre: 'Router Nuevo',
            categoria: 'ONT/ONU',
            marca: 'Huawei',
            modelo: 'AX3',
          },
        },
        bodegas: {},
      });
      expect(editado.tipos_nuevos[0]).toMatchObject({
        nombre: 'Router Nuevo',
        categoria: 'ONT/ONU',
        marca: 'Huawei',
        modelo: 'AX3',
      });
      const asignado = validar(filas, ctx(), OPCIONES_POR_DEFECTO, {
        tipos: { 'Rtr Nvo': { accion: 'existente', id: 10 } },
        bodegas: {},
      });
      expect(asignado.filas[0].datos?.id_tipo_equipo).toBe(10);
      expect(asignado.tipos_nuevos).toEqual([]);
      // no se crea un tipo que ya existe con ese nombre
      const duplicado = validar(filas, ctx(), OPCIONES_POR_DEFECTO, {
        tipos: { 'Rtr Nvo': { accion: 'crear', nombre: 'ONT prueba' } },
        bodegas: {},
      });
      expect(duplicado.filas[0].errores[0]).toMatch(/Ya existe el tipo/);
    });

    it('un tipo nuevo usado con y sin serie es error', () => {
      const r = validar([
        fila('Equipo Raro', 'Bodega Norte', 'SN-1050'),
        fila('Equipo Raro', 'Bodega Norte', '', '5'),
      ]);
      expect(r.filas[0].errores).toEqual([]);
      expect(r.filas[1].errores[0]).toMatch(/debe ser igual en todas/);
    });

    it('interpretarResoluciones valida la forma', () => {
      expect(interpretarResoluciones(undefined)).toEqual({
        tipos: {},
        bodegas: {},
      });
      expect(
        interpretarResoluciones(
          '{"tipos":{"x":{"accion":"existente","id":3}},"bodegas":{}}',
        ).tipos.x,
      ).toEqual({ accion: 'existente', id: 3 });
      expect(() =>
        interpretarResoluciones({ tipos: { x: { accion: 'borrar' } } }),
      ).toThrow(/inválidas/);
    });
  });

  it('empresa: nadie importa en otra empresa (sc-121), sí en la propia', () => {
    const fila = [
      [
        'ONT Prueba',
        'SN-0030',
        '',
        'Bodega Sur',
        '',
        '',
        'Cable Magico',
        '',
        '',
      ],
    ];
    expect(validar(fila).filas[0].errores[0]).toMatch(/otra empresa/);
    // el ADMIN de Cable Mágico sí importa la misma fila en su empresa
    const propia = validar(fila, ctx({ idEmpresaActor: 2 }));
    expect(propia.filas[0].errores).toEqual([]);
    expect(propia.filas[0].datos).toMatchObject({
      id_empresa: 2,
      id_tipo_equipo: 20,
      id_bodega: 3,
    });
  });
});
