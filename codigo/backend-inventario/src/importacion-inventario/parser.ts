import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';

// sc-120 · Lectura de la planilla (CSV o Excel .xlsx) a una matriz de textos.
// No interpreta ni corrige valores: solo los convierte a texto tal como vienen
// (las fechas de Excel se expresan como AAAA-MM-DD).

export const MAX_FILAS_IMPORTACION = 2000;
export const MAX_BYTES_IMPORTACION = 5 * 1024 * 1024;

export interface PlanillaLeida {
  columnas: string[];
  // Filas de datos (sin el encabezado), cada una con tantas celdas como columnas
  filas: string[][];
  // Número de fila en la planilla original de cada fila de datos (1 = encabezado)
  numerosFila: number[];
}

export function tipoArchivo(nombre: string): 'csv' | 'xlsx' {
  const ext = nombre.toLowerCase().split('.').pop();
  if (ext === 'csv' || ext === 'txt') return 'csv';
  if (ext === 'xlsx') return 'xlsx';
  throw new BadRequestException(
    'Formato de archivo no soportado. Use una planilla Excel (.xlsx) o CSV (.csv).',
  );
}

export async function leerPlanilla(
  buffer: Buffer,
  nombreArchivo: string,
): Promise<PlanillaLeida> {
  if (!buffer || buffer.length === 0) {
    throw new BadRequestException('El archivo está vacío.');
  }
  if (buffer.length > MAX_BYTES_IMPORTACION) {
    throw new BadRequestException('El archivo no puede superar los 5 MB.');
  }
  const matriz =
    tipoArchivo(nombreArchivo) === 'csv'
      ? leerCsv(buffer)
      : await leerXlsx(buffer);
  return armarPlanilla(matriz);
}

// Matriz cruda → encabezados + filas (descarta filas totalmente vacías)
export function armarPlanilla(matriz: string[][]): PlanillaLeida {
  const indicesNoVacios = matriz
    .map((fila, i) => ({ fila, i }))
    .filter(({ fila }) => fila.some((c) => c.trim() !== ''));
  if (indicesNoVacios.length === 0) {
    throw new BadRequestException('La planilla no tiene datos.');
  }
  const [encabezado, ...datos] = indicesNoVacios;
  const ancho = Math.max(...indicesNoVacios.map(({ fila }) => fila.length));

  const columnas: string[] = [];
  const vistos = new Map<string, number>();
  for (let c = 0; c < ancho; c++) {
    let nombre = (encabezado.fila[c] ?? '').trim() || `Columna ${c + 1}`;
    const repeticiones = vistos.get(nombre) ?? 0;
    vistos.set(nombre, repeticiones + 1);
    if (repeticiones > 0) nombre = `${nombre} (${repeticiones + 1})`;
    columnas.push(nombre);
  }

  if (datos.length === 0) {
    throw new BadRequestException(
      'La planilla solo tiene encabezados; no hay filas para importar.',
    );
  }
  if (datos.length > MAX_FILAS_IMPORTACION) {
    throw new BadRequestException(
      `La planilla tiene ${datos.length} filas; el máximo por importación es ${MAX_FILAS_IMPORTACION}.`,
    );
  }

  return {
    columnas,
    filas: datos.map(({ fila }) =>
      columnas.map((_, c) => (fila[c] ?? '').trim()),
    ),
    numerosFila: datos.map(({ i }) => i + 1),
  };
}

// CSV (RFC 4180): comillas dobles, saltos de línea dentro de comillas, BOM,
// separador "," o ";" (Excel en español exporta con ";").
export function leerCsv(buffer: Buffer): string[][] {
  let texto = buffer.toString('utf8');
  if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);
  if (texto.includes('\uFFFD')) {
    // No es UTF-8 válido: se asume Windows-1252/Latin-1 (CSV de Excel antiguo)
    texto = buffer.toString('latin1');
  }
  const separador = detectarSeparador(texto);

  const filas: string[][] = [];
  let fila: string[] = [];
  let celda = '';
  let enComillas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (enComillas) {
      if (ch === '"') {
        if (texto[i + 1] === '"') {
          celda += '"';
          i++;
        } else {
          enComillas = false;
        }
      } else {
        celda += ch;
      }
      continue;
    }
    if (ch === '"') {
      enComillas = true;
    } else if (ch === separador) {
      fila.push(celda);
      celda = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      fila.push(celda);
      filas.push(fila);
      fila = [];
      celda = '';
    } else {
      celda += ch;
    }
  }
  if (enComillas) {
    throw new BadRequestException(
      'El CSV tiene comillas sin cerrar; revise el archivo.',
    );
  }
  if (celda !== '' || fila.length > 0) {
    fila.push(celda);
    filas.push(fila);
  }
  return filas;
}

function detectarSeparador(texto: string): ',' | ';' | '\t' {
  // Se cuenta en la primera línea, fuera de comillas
  const candidatos: (',' | ';' | '\t')[] = [';', ',', '\t'];
  const conteo = new Map<string, number>(candidatos.map((c) => [c, 0]));
  let enComillas = false;
  for (const ch of texto) {
    if (ch === '"') enComillas = !enComillas;
    else if (!enComillas && (ch === '\n' || ch === '\r')) break;
    else if (!enComillas && conteo.has(ch)) conteo.set(ch, conteo.get(ch)! + 1);
  }
  let mejor: ',' | ';' | '\t' = ',';
  for (const c of candidatos) {
    if (conteo.get(c)! > conteo.get(mejor)!) mejor = c;
  }
  return mejor;
}

// Excel .xlsx: se lee la primera hoja con datos
export async function leerXlsx(buffer: Buffer): Promise<string[][]> {
  const libro = new ExcelJS.Workbook();
  try {
    await libro.xlsx.load(
      buffer as unknown as Parameters<typeof libro.xlsx.load>[0],
    );
  } catch {
    throw new BadRequestException(
      'No se pudo leer el archivo Excel. Verifique que sea un .xlsx válido.',
    );
  }
  const hoja = libro.worksheets.find((h) => h.actualRowCount > 0);
  if (!hoja) {
    throw new BadRequestException('La planilla no tiene datos.');
  }
  const filas: string[][] = [];
  hoja.eachRow({ includeEmpty: true }, (row, numero) => {
    const celdas: string[] = [];
    for (let c = 1; c <= hoja.columnCount; c++) {
      celdas.push(textoCelda(row.getCell(c).value));
    }
    filas[numero - 1] = celdas;
  });
  // eachRow no visita filas inexistentes al final/inicio: se rellenan vacías
  for (let i = 0; i < filas.length; i++) if (!filas[i]) filas[i] = [];
  return filas;
}

export function textoCelda(valor: ExcelJS.CellValue): string {
  if (valor === null || valor === undefined) return '';
  if (valor instanceof Date) {
    // Excel guarda fechas sin zona: exceljs las entrega como UTC
    return valor.toISOString().slice(0, 10);
  }
  if (typeof valor === 'number') {
    return Number.isInteger(valor) ? valor.toFixed(0) : String(valor);
  }
  if (typeof valor === 'string') return valor;
  if (typeof valor === 'boolean') return valor ? 'true' : 'false';
  if (typeof valor === 'object') {
    if ('richText' in valor && Array.isArray(valor.richText)) {
      return valor.richText.map((t) => t.text).join('');
    }
    if ('text' in valor && valor.text !== undefined) {
      return textoCelda(valor.text);
    }
    if ('result' in valor) {
      return textoCelda(valor.result);
    }
    if ('error' in valor) return '';
  }
  return '';
}
