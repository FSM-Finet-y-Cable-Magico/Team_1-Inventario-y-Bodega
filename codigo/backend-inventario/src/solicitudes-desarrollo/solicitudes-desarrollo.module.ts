import { Module } from '@nestjs/common';
import { SolicitudesDesarrolloController } from './solicitudes-desarrollo.controller';
import { SolicitudesDesarrolloService } from './solicitudes-desarrollo.service';
import { ShortcutClient } from './shortcut.client';

@Module({
  controllers: [SolicitudesDesarrolloController],
  providers: [SolicitudesDesarrolloService, ShortcutClient],
})
export class SolicitudesDesarrolloModule {}
