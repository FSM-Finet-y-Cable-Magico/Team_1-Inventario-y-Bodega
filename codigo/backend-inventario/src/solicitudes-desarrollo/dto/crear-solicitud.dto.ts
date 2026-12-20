import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import {
  TIPOS_SOLICITUD,
  URGENCIAS,
} from '../solicitudes-desarrollo.constantes';

export class CrearSolicitudDto {
  @IsIn(Object.keys(TIPOS_SOLICITUD), {
    message: 'Tipo de solicitud no válido',
  })
  tipo: string;

  @IsString({ message: 'El título es obligatorio' })
  @Length(5, 120, { message: 'El título debe tener entre 5 y 120 caracteres' })
  titulo: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  seccion?: string;

  @IsIn(URGENCIAS, { message: 'Urgencia no válida' })
  urgencia: string;

  @IsObject({ message: 'Faltan los datos de la solicitud' })
  detalle: Record<string, string>;

  @IsOptional()
  @IsObject()
  contexto?: Record<string, string>;
}

export class ComentarSolicitudDto {
  @IsString({ message: 'El comentario es obligatorio' })
  @Length(1, 2000, {
    message: 'El comentario debe tener entre 1 y 2000 caracteres',
  })
  texto: string;
}
