import { Injectable } from '@nestjs/common';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { Repository } from 'typeorm';
import { Rol } from './entities/rol.entity';
import { InjectRepository } from '@nestjs/typeorm';
import { AuditoriaService } from 'src/auditoria/auditoria.service';
import { esRolRetirado } from '../common/roles-equivalencia';

// Roles · RolesService (servicio)
// Administración de roles (apoyo de CU-02)
// Entidades: Rol
@Injectable()
export class RolesService {
  constructor(
    @InjectRepository(Rol)
    private readonly rolRepository: Repository<Rol>,
    private readonly auditoriaService: AuditoriaService, //??
  ) {}

  // Administración de roles (apoyo de CU-02)
  async create(createRoleDto: CreateRoleDto): Promise<Rol> {
    const rol = new Rol();
    rol.nombre_rol = createRoleDto.nombre_rol;
    rol.descripcion = createRoleDto.descripcion;
    return this.rolRepository.save(rol);
  }

  // Administración de roles (apoyo de CU-02)
  // sc-121: el rol "superusuario" sigue en la tabla compartida, pero no se ofrece
  async findAll(): Promise<Rol[]> {
    const roles = await this.rolRepository.find();
    return roles.filter((r) => !esRolRetirado(r.nombre_rol));
  }

  // Administración de roles (apoyo de CU-02)
  async findOne(id: number): Promise<Rol | null> {
    return this.rolRepository.findOne({ where: { id_rol: id } });
  }

  // Administración de roles (apoyo de CU-02)
  async update(id: number, updateRoleDto: UpdateRoleDto): Promise<Rol> {
    const rol = await this.findOne(id);
    if (!rol) {
      throw new Error(`Rol with id ${id} not found`);
    }
    rol.nombre_rol = updateRoleDto.nombre_rol ?? rol.nombre_rol;
    rol.descripcion = updateRoleDto.descripcion ?? rol.descripcion;
    return this.rolRepository.save(rol);
  }

  // Administración de roles (apoyo de CU-02)
  async remove(id: number): Promise<void> {
    const rol = await this.findOne(id);
    if (!rol) {
      throw new Error(`Rol with id ${id} not found`);
    }
    await this.rolRepository.remove(rol);
  }
}
