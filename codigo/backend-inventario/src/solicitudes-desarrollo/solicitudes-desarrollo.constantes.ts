// Solicitudes de desarrollo: tipos, campos por tipo y estados visibles para el usuario.

export interface CampoSolicitud {
  clave: string;
  etiqueta: string;
  obligatorio: boolean;
}

export const TIPOS_SOLICITUD: Record<
  string,
  { nombre: string; storyType: 'bug' | 'feature'; campos: CampoSolicitud[] }
> = {
  error: {
    nombre: 'Error del sistema',
    storyType: 'bug',
    campos: [
      {
        clave: 'que_hacia',
        etiqueta: '¿Qué estaba haciendo?',
        obligatorio: true,
      },
      { clave: 'que_paso', etiqueta: '¿Qué pasó?', obligatorio: true },
      {
        clave: 'que_esperaba',
        etiqueta: '¿Qué esperaba que pasara?',
        obligatorio: true,
      },
      {
        clave: 'frecuencia',
        etiqueta: '¿Con qué frecuencia ocurre?',
        obligatorio: false,
      },
    ],
  },
  regla: {
    nombre: 'Cambio de regla de negocio',
    storyType: 'feature',
    campos: [
      {
        clave: 'regla_actual',
        etiqueta: '¿Cómo funciona hoy?',
        obligatorio: true,
      },
      {
        clave: 'regla_nueva',
        etiqueta: '¿Cómo debería funcionar?',
        obligatorio: true,
      },
      {
        clave: 'motivo',
        etiqueta: '¿Por qué se necesita el cambio?',
        obligatorio: true,
      },
      {
        clave: 'desde_cuando',
        etiqueta: '¿Desde cuándo debe aplicar?',
        obligatorio: false,
      },
    ],
  },
  funcionalidad: {
    nombre: 'Nueva funcionalidad',
    storyType: 'feature',
    campos: [
      {
        clave: 'necesidad',
        etiqueta: '¿Qué necesita poder hacer?',
        obligatorio: true,
      },
      {
        clave: 'propuesta',
        etiqueta: '¿Cómo se lo imagina?',
        obligatorio: false,
      },
      {
        clave: 'beneficio',
        etiqueta: '¿Qué gana la empresa con esto?',
        obligatorio: true,
      },
    ],
  },
};

export const URGENCIAS = ['Baja', 'Media', 'Alta', 'Bloquea mi trabajo'];

export const ESTADO_PENDIENTE_ENVIO = 'Pendiente de envío';
export const ESTADO_CERRADA = 'Cerrada sin cambios';
export const ESTADOS_FINALES = ['Resuelta', ESTADO_CERRADA];

// Estado del workflow de Shortcut → estado que ve el usuario en Inventario
export const ESTADOS_POR_WORKFLOW: Record<string, string> = {
  backlog: 'Recibida',
  unscheduled: 'Recibida',
  'to do': 'Planificada',
  'ready for development': 'Planificada',
  'in progress': 'En desarrollo',
  'in development': 'En desarrollo',
  'in review': 'En revisión',
  'ready for review': 'En revisión',
  done: 'Resuelta',
  completed: 'Resuelta',
};

export function estadoDesdeShortcut(
  nombreEstado: string | null,
  archivada: boolean,
): string {
  if (archivada) return ESTADO_CERRADA;
  return (
    ESTADOS_POR_WORKFLOW[(nombreEstado ?? '').trim().toLowerCase()] ??
    'Recibida'
  );
}

// Los comentarios del equipo que se muestran al usuario empiezan con este prefijo
export const PREFIJO_CLIENTE = /^\s*\[cliente\]\s*/i;
