import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BajasService } from './bajas.service';
import { BajasController } from './bajas.controller';
import { SolicitudBaja } from './entities/solicitud-baja.entity';
import { UnidadEquipo } from '../inventario/entities/unidad-equipo.entity';
import { Usuario } from '../usuarios/entities/usuario.entity';
import { MovimientoInventario } from '../transferencias/entities/movimiento-inventario.entity';
import { InventarioModule } from '../inventario/inventario.module';
import { AuditoriaModule } from '../auditoria/auditoria.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SolicitudBaja,
      UnidadEquipo,
      Usuario,
      // sc-129: para no aceptar bajas de unidades en transferencia pendiente
      MovimientoInventario,
    ]),
    InventarioModule,
    AuditoriaModule,
  ],
  controllers: [BajasController],
  providers: [BajasService],
})
export class BajasModule {}
