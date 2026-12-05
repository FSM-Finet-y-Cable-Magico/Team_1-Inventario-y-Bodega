import { BadRequestException } from '@nestjs/common';

// sc-119 · Validación de los datos del trabajador.
// Mismas reglas que el alta de cliente de G3 (CU-65): RUT XXXXXXXX-X con
// dígito verificador, nombre 2–80, dirección principal 5–100, teléfono de
// 8–15 dígitos y correo opcional.

export interface DatosTrabajadorEntrada {
  rut?: unknown;
  nombre_completo?: unknown;
  direccion?: unknown;
  comuna?: unknown;
  telefono?: unknown;
  email?: unknown;
}

export interface DatosTrabajador {
  rut: string;
  nombreCompleto: string;
  direccion: string;
  comuna: string | null;
  telefono: string;
  email: string | null;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function texto(v: unknown): string {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
}

export function digitoVerificador(cuerpo: number): string {
  let suma = 0;
  let multiplo = 2;
  let n = cuerpo;
  while (n > 0) {
    suma += (n % 10) * multiplo;
    n = Math.floor(n / 10);
    multiplo = multiplo === 7 ? 2 : multiplo + 1;
  }
  const resto = 11 - (suma % 11);
  if (resto === 11) return '0';
  if (resto === 10) return 'K';
  return String(resto);
}

// Acepta "12.345.678-5", "12345678-5" o "123456785"; devuelve "12345678-5"
// o null si el formato no corresponde.
export function normalizarRut(valor: unknown): string | null {
  const limpio = texto(valor).replace(/[.\s]/g, '').toUpperCase();
  const m = /^(\d{7,8})-?([0-9K])$/.exec(limpio);
  return m ? `${m[1]}-${m[2]}` : null;
}

export function rutValido(rut: string): boolean {
  const [cuerpo, dv] = rut.split('-');
  return digitoVerificador(parseInt(cuerpo, 10)) === dv;
}

// Teléfono: se aceptan espacios, guiones y un "+" inicial; se guardan solo
// los dígitos (con el "+" si venía).
export function normalizarTelefono(valor: unknown): string | null {
  const t = texto(valor).replace(/[\s()-]/g, '');
  const m = /^(\+?)(\d{8,15})$/.exec(t);
  return m ? `${m[1]}${m[2]}` : null;
}

// Devuelve los datos normalizados o lanza 400 con un error por campo
// (CU-65 E1: "errores específicos por campo").
export function validarDatosTrabajador(
  dto: DatosTrabajadorEntrada,
  opciones: { exigirRut: boolean } = { exigirRut: true },
): DatosTrabajador {
  const errores: Record<string, string> = {};

  let rut = '';
  if (opciones.exigirRut) {
    const normalizado = normalizarRut(dto.rut);
    if (!normalizado) {
      errores.rut = 'El RUT debe tener el formato XXXXXXXX-X.';
    } else if (!rutValido(normalizado)) {
      errores.rut = 'El dígito verificador del RUT no es válido.';
    } else {
      rut = normalizado;
    }
  }

  const nombreCompleto = texto(dto.nombre_completo);
  if (nombreCompleto.length < 2 || nombreCompleto.length > 80) {
    errores.nombre_completo = 'El nombre debe tener entre 2 y 80 caracteres.';
  }

  const direccion = texto(dto.direccion);
  if (direccion.length < 5 || direccion.length > 100) {
    errores.direccion = 'La dirección debe tener entre 5 y 100 caracteres.';
  }

  const comuna = texto(dto.comuna) || null;
  if (comuna && comuna.length > 60) {
    errores.comuna = 'La comuna no puede superar los 60 caracteres.';
  }

  const telefono = normalizarTelefono(dto.telefono);
  if (!telefono) {
    errores.telefono = 'El teléfono debe tener entre 8 y 15 dígitos.';
  }

  const email = texto(dto.email).toLowerCase() || null;
  if (email && (email.length > 120 || !EMAIL_REGEX.test(email))) {
    errores.email = 'El correo electrónico no tiene un formato válido.';
  }

  if (Object.keys(errores).length > 0) {
    throw new BadRequestException({
      success: false,
      message: Object.values(errores).join(' '),
      errores,
    });
  }

  return {
    rut,
    nombreCompleto,
    direccion,
    comuna,
    telefono: telefono!,
    email,
  };
}

// Cantidad de consumible: > 0 y como máximo 2 decimales (numeric(10,2))
export function validarCantidad(valor: unknown): number {
  const cantidad = Number(valor);
  if (!Number.isFinite(cantidad) || cantidad <= 0) {
    throw new BadRequestException('La cantidad debe ser mayor a cero.');
  }
  if (Math.round(cantidad * 100) !== cantidad * 100) {
    throw new BadRequestException(
      'La cantidad admite como máximo 2 decimales.',
    );
  }
  if (cantidad >= 100000000) {
    throw new BadRequestException('La cantidad es demasiado grande.');
  }
  return cantidad;
}

export function redondear2(n: number): number {
  return Math.round(n * 100) / 100;
}
