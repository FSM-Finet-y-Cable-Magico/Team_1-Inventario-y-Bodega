// sc-205: el CRM guarda el RUT de las cuentas compacto ('12345678K'); Inventario
// y sus integraciones usan XXXXXXXX-X. Se formatea al mostrarlo, nunca al guardar.

function partirRut(rut: string): { cuerpo: string; dv: string } | null {
  const limpio = rut.trim().replace(/\./g, '').toUpperCase();
  const partes = /^(\d{7,8})-?([\dK])$/.exec(limpio);
  return partes ? { cuerpo: partes[1], dv: partes[2] } : null;
}

// Devuelve XXXXXXXX-X si el valor tiene forma de RUT; si no, lo deja igual.
export function formatearRut(rut: string | null | undefined): string | null {
  if (rut === null || rut === undefined) return null;
  const partes = partirRut(rut);
  return partes ? `${partes.cuerpo}-${partes.dv}` : rut;
}

// Formas en que el mismo RUT puede estar guardado, sin repetir:
// tal cual, sin puntos, compacto y con guion.
export function variantesRut(rut: string): string[] {
  const partes = partirRut(rut);
  return [
    ...new Set([
      rut,
      rut.replace(/\./g, '').toUpperCase(),
      ...(partes
        ? [`${partes.cuerpo}${partes.dv}`, `${partes.cuerpo}-${partes.dv}`]
        : []),
    ]),
  ];
}
