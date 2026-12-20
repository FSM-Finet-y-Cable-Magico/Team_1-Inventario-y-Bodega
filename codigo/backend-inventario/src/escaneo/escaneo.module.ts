import { Module } from '@nestjs/common';
import { EscaneoController } from './escaneo.controller';
import { EscaneoService } from './escaneo.service';

@Module({
  controllers: [EscaneoController],
  providers: [EscaneoService],
})
export class EscaneoModule {}
