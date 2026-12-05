import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TrabajadorEmpresa } from './entities/trabajador-empresa.entity';
import { InventarioTrabajador } from './entities/inventario-trabajador.entity';
import { TrabajadoresController } from './trabajadores.controller';
import { TrabajadoresService } from './trabajadores.service';

// sc-119 · Trabajadores de la empresa (asignación de equipos y consumibles)
@Module({
  imports: [
    TypeOrmModule.forFeature([TrabajadorEmpresa, InventarioTrabajador]),
  ],
  controllers: [TrabajadoresController],
  providers: [TrabajadoresService],
  exports: [TrabajadoresService, TypeOrmModule],
})
export class TrabajadoresModule {}
