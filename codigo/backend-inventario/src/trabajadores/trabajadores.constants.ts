// sc-119 · Trabajadores de la empresa (constantes compartidas)
//
// Estado de unidad para el equipo entregado a un trabajador de la propia
// empresa (no técnico de terreno ni cliente). Cabe en VARCHAR(30) de
// unidad_equipo.estado / historial_estado_equipo y debe coincidir exacto
// (mayúsculas y tildes) entre backend y frontend.
export const ESTADO_ASIGNADO_TRABAJADOR = 'Asignado a trabajador';

// Marca que distingue al trabajador de un cliente: los datos se piden igual
// que en el alta de cliente (CU-65 de G3), pero el "tipo" es este.
export const TIPO_TRABAJADOR = 'Trabajador de la empresa';

// tipo_movimiento de movimiento_inventario (VARCHAR(30))
export const MOVIMIENTO_ASIGNACION_TRABAJADOR = 'ASIGNACION_TRABAJADOR';
export const MOVIMIENTO_DEVOLUCION_TRABAJADOR = 'DEVOLUCION_TRABAJADOR';
