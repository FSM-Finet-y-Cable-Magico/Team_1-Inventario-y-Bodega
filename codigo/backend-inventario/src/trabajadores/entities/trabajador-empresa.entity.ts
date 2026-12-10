import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { TIPO_TRABAJADOR } from '../trabajadores.constants';

// sc-119: trabajador de la empresa (Finet / Cable Mágico) al que se le
// entregan equipos y consumibles. Tabla propia de Inventario: no escribe en
// las tablas de clientes de Terreno/CRM. Pide los mismos datos que el alta
// de cliente (CU-65) y queda marcado con `tipo` = 'Trabajador de la empresa'.
@Entity('trabajador_empresa')
export class TrabajadorEmpresa {
  @PrimaryGeneratedColumn({ name: 'id_trabajador' })
  id_trabajador!: number;

  @Column({ type: 'integer', name: 'id_empresa' })
  id_empresa!: number;

  // XXXXXXXX-X, único por empresa, no editable
  @Column({ type: 'varchar', length: 12 })
  rut!: string;

  @Column({ type: 'varchar', length: 80, name: 'nombre_completo' })
  nombreCompleto!: string;

  @Column({ type: 'varchar', length: 100 })
  direccion!: string;

  @Column({ type: 'varchar', length: 60, nullable: true })
  comuna?: string | null;

  @Column({ type: 'varchar', length: 16 })
  telefono!: string;

  @Column({ type: 'varchar', length: 120, nullable: true })
  email?: string | null;

  @Column({ type: 'varchar', length: 30, default: TIPO_TRABAJADOR })
  tipo!: string;

  @Column({ type: 'boolean', default: true })
  activo!: boolean;

  @Column({ type: 'integer', name: 'id_usuario_registro', nullable: true })
  idUsuarioRegistro?: number | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'fecha_creacion' })
  fechaCreacion!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'fecha_actualizacion' })
  fechaActualizacion!: Date;
}
