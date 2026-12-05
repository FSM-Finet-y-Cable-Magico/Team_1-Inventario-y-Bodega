import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

// sc-119: saldo de consumibles en poder de un trabajador de la empresa.
// saldo = entregado desde bodega − devuelto a bodega. Una fila por
// (trabajador, tipo de equipo).
@Entity('inventario_trabajador')
export class InventarioTrabajador {
  @PrimaryGeneratedColumn({ name: 'id_inventario' })
  id_inventario!: number;

  @Column({ type: 'integer', name: 'id_trabajador' })
  id_trabajador!: number;

  @Column({ type: 'integer', name: 'id_tipo_equipo' })
  id_tipo_equipo!: number;

  @Column({ type: 'numeric', precision: 10, scale: 2, default: 0 })
  cantidad!: string;

  @Column({
    type: 'timestamptz',
    name: 'fecha_actualizacion',
    default: () => 'CURRENT_TIMESTAMP',
  })
  fecha_actualizacion!: Date;
}
