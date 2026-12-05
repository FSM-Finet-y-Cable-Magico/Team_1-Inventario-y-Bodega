import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Req,
  Query,
} from '@nestjs/common';
import { BodegasService } from './bodegas.service';
import { CreateBodegaDto } from './dto/create-bodega.dto';
import { UpdateBodegaDto } from './dto/update-bodega.dto';
import { ConfigurarUmbralDto } from './dto/configurar-umbral.dto';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

// Bodegas · BodegasController (controlador)
// CU-41 · Creando bodega
// CU-42 · Editando bodega
// CU-43 · Desactivando bodega
// CU-44 · Consultando listado de bodegas
// CU-45 · Consultando stock de bodega
// CU-46 · Configurando umbral de stock mínimo
@Controller('bodegas')
@UseGuards(AuthGuard('jwt'), RolesGuard)
export class BodegasController {
  constructor(private readonly bodegasService: BodegasService) {}

  // CU-41 · Creando bodega
  @Post()
  @Roles('ADMIN')
  create(@Body() dto: CreateBodegaDto, @Req() req) {
    const actorId = req.user.id_usuario ?? req.user.sub;
    // CU-17/CU-41: la bodega pertenece siempre a la empresa del actor
    // (sc-121: sin SUPERUSUARIO nadie la crea en otra empresa)
    const idEmpresa = req.user.id_empresa;
    return this.bodegasService.create(
      { ...dto, id_empresa: idEmpresa },
      actorId,
    );
  }

  // CU-42 · Editando bodega
  @Patch(':id')
  @Roles('ADMIN')
  update(@Param('id') id: string, @Body() dto: UpdateBodegaDto, @Req() req) {
    const actorId = req.user.id_usuario ?? req.user.sub;
    // CU-18: solo se editan bodegas de la propia empresa
    return this.bodegasService.update(+id, dto, actorId, req.user.id_empresa);
  }

  // CU-43 · Desactivando bodega
  @Delete(':id/desactivar')
  @Roles('ADMIN')
  deactivate(@Param('id') id: string, @Req() req) {
    const actorId = req.user.id_usuario ?? req.user.sub;
    // CU-19: solo se desactivan bodegas de la propia empresa
    return this.bodegasService.deactivate(+id, actorId, req.user.id_empresa);
  }

  // CU-44 · Consultando listado de bodegas
  @Get()
  @Roles('ADMIN', 'ADMIN_BODEGA', 'TECNICO_TERRENO')
  findAll(
    @Query('activa') activa: string,
    @Query('activo') activo: string,
    @Query('nombre') nombre: string,
    @Req() req,
  ) {
    const userEmpresaId = req.user.id_empresa ?? 1;
    const valor = activa ?? activo;
    const parseActiva =
      valor === 'true' ? true : valor === 'false' ? false : undefined;
    return this.bodegasService.findAll(
      { activa: parseActiva, nombre },
      userEmpresaId,
    );
  }

  // CU-44 · Consultando listado de bodegas
  @Get('empresa/:idEmpresa')
  @Roles('ADMIN')
  findActivasByEmpresa(@Param('idEmpresa') idEmpresa: string) {
    return this.bodegasService.findActivasByEmpresa(+idEmpresa);
  }

  // CU-44 · Consultando listado de bodegas
  @Get(':id')
  @Roles('ADMIN', 'ADMIN_BODEGA', 'TECNICO_TERRENO')
  findOne(@Param('id') id: string, @Req() req) {
    const userEmpresaId = req.user.id_empresa ?? 1;
    const actorId = req.user.id_usuario ?? req.user.sub;
    return this.bodegasService.findOne(+id, userEmpresaId, actorId);
  }

  // CU-45 · Consultando stock de bodega
  @Get(':id/stock')
  @Roles('ADMIN', 'ADMIN_BODEGA', 'TECNICO_TERRENO')
  getStock(@Param('id') id: string, @Req() req) {
    const userEmpresaId = req.user.id_empresa ?? 1;
    const actorId = req.user.id_usuario ?? req.user.sub;
    return this.bodegasService.getStock(+id, userEmpresaId, actorId);
  }

  // CU-46 · Configurando umbral de stock mínimo
  @Post(':id/umbral')
  @Roles('ADMIN', 'ADMIN_BODEGA')
  configurarUmbral(
    @Param('id') id: string,
    @Body() dto: ConfigurarUmbralDto,
    @Req() req,
  ) {
    const actorId = req.user.id_usuario ?? req.user.sub;
    // CU-18: el umbral solo se configura en bodegas de la propia empresa
    return this.bodegasService.configurarUmbral(
      +id,
      dto,
      actorId,
      req.user.id_empresa,
    );
  }
}
