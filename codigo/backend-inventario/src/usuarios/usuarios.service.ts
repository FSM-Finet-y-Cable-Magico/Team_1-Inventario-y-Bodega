import { codigoRol, esRolRetirado } from '../common/roles-equivalencia';
import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, In, Repository } from 'typeorm';
import { Usuario } from './entities/usuario.entity';
import { UsuarioRol } from './entities/usuario-rol.entity';
import { Rol } from '../roles/entities/rol.entity';
import { CreateUsuarioDto } from './dto/create-usuario.dto';
import { UpdateUsuarioDto } from './dto/update-usuario.dto';
import * as bcrypt from 'bcrypt';
import { AuditoriaService } from 'src/auditoria/auditoria.service';
import { EMPRESAS } from 'src/companies/companies.service';
import { formatearRut } from '../common/rut';
import {
  incrementarVersionSesion,
  leerConcesiones,
  perfilGestionado,
} from '../auth/acceso-modulo';

// Usuarios · UsuariosService (servicio)
// CU-04 · Creando cuenta de usuario
// CU-05 · Consultando listado de usuarios
// CU-06 · Editando cuenta de usuario
// CU-07 · Desactivando cuenta de usuario
// Entidades: Usuario, UsuarioRol, Rol
@Injectable()
export class UsuariosService {
  constructor(
    @InjectRepository(Usuario)
    private readonly usuarioRepository: Repository<Usuario>,
    @InjectRepository(UsuarioRol)
    private readonly usuarioRolRepository: Repository<UsuarioRol>,
    @InjectRepository(Rol)
    private readonly rolRepository: Repository<Rol>,
    private readonly auditoriaService: AuditoriaService,
  ) {}

  // CU-05 · Consultando listado de usuarios
  async findAll(
    filtros: { rol?: string; activo?: boolean; buscar?: string },
    idEmpresaActor: number,
  ): Promise<Usuario[]> {
    // Aislamiento: solo usuarios de la empresa del actor (sc-121)
    const base: any = { id_empresa: idEmpresaActor };

    if (filtros.activo !== undefined) {
      base.activo = filtros.activo;
    }

    // La búsqueda aplica sobre nombre completo O nombre de usuario
    const where = filtros.buscar
      ? [
          { ...base, nombre_completo: ILike(`%${filtros.buscar}%`) },
          { ...base, nombre_usuario: ILike(`%${filtros.buscar}%`) },
        ]
      : base;

    const usuarios = await this.usuarioRepository.find({
      where,
      relations: { usuarioRoles: { rol: true } },
      order: { nombre_completo: 'ASC' },
    });

    // sc-205: las cuentas gestionadas por el CRM muestran su perfil efectivo en
    // Inventario, no sus roles globales
    const concesiones = new Map(
      (
        await leerConcesiones(
          this.usuarioRepository.manager,
          usuarios.map((u) => u.id_usuario),
        )
      )?.map((c) => [c.id_usuario, c]),
    );
    let resultado = usuarios.map((u) => {
      const seguro = this.conRoles(u);
      const concesion = concesiones.get(u.id_usuario);
      if (!concesion) return seguro;
      const perfil = perfilGestionado(concesion, idEmpresaActor);
      return {
        ...seguro,
        roles: (perfil
          ? [{ id_rol: null, nombre_rol: perfil, descripcion: null }]
          : []) as unknown as Rol[],
      };
    });

    if (filtros.rol) {
      resultado = resultado.filter((u) =>
        u.roles.some((r) => r.nombre_rol === codigoRol(filtros.rol)),
      );
    }

    // Agregamos el nombre de la empresa. El RUT se formatea solo aquí (sc-205):
    // en conRoles, update() reescribiría el RUT compacto que guarda el CRM.
    const mapaEmpresas = new Map(EMPRESAS.map((e) => [e.id, e.nombre]));
    resultado = resultado.map((u) => ({
      ...u,
      rut: formatearRut(u.rut),
      empresa_nombre: mapaEmpresas.get(u.id_empresa ?? -1) ?? null,
    }));

    // CU-05 Excepción 1: sin coincidencias se retorna el listado vacío;
    // el frontend muestra el mensaje correspondiente
    return resultado;
  }

  // CU-06 · Editando cuenta de usuario
  // Con idEmpresa, un usuario de otra empresa se trata como inexistente.
  async findOne(
    id: number,
    idEmpresa?: number,
  ): Promise<(Usuario & { roles: Rol[] }) | null> {
    const usuario = await this.usuarioRepository.findOne({
      where:
        idEmpresa === undefined
          ? { id_usuario: id }
          : { id_usuario: id, id_empresa: idEmpresa },
      relations: { usuarioRoles: { rol: true } },
    });
    return usuario ? this.conRoles(usuario) : null;
  }

  // Apoyo de CU-05, CU-06
  private conRoles(usuario: Usuario): Usuario & { roles: Rol[] } {
    const { password_hash, ...usuarioSeguro } = usuario;
    return {
      ...usuarioSeguro,
      roles:
        usuario.usuarioRoles
          ?.map((ur) => ur.rol)
          .filter(Boolean)
          .map((r) => ({ ...r, nombre_rol: codigoRol(r.nombre_rol) })) ?? [],
    } as Usuario & { roles: Rol[] };
  }

  // CU-04 · Creando cuenta de usuario
  async create(
    createUsuarioDto: CreateUsuarioDto,
    actor: {
      sub?: number;
      id_usuario?: number;
      id_empresa: number;
      roles?: string[];
    },
  ): Promise<Usuario> {
    const actorId = actor.id_usuario ?? actor.sub;

    // El usuario nuevo hereda la empresa del actor (sc-121: nadie crea en otra)
    const idEmpresa = actor.id_empresa;
    const idEmpresaExplicita = createUsuarioDto.id_empresa;
    if (
      idEmpresaExplicita !== undefined &&
      idEmpresaExplicita !== null &&
      idEmpresaExplicita !== 0 &&
      idEmpresaExplicita !== actor.id_empresa
    ) {
      throw new ForbiddenException('No puede crear usuarios en otra empresa.');
    }

    // Validar roles solicitados
    let rolesAsignar: Rol[] = [];
    if (createUsuarioDto.roles?.length) {
      const idsRoles = [...new Set(createUsuarioDto.roles)];
      rolesAsignar = await this.rolRepository.findBy({ id_rol: In(idsRoles) });
      if (rolesAsignar.length !== idsRoles.length) {
        throw new BadRequestException(
          'Uno o más roles seleccionados no existen.',
        );
      }
      // sc-121: el rol Superusuario ya no se asigna
      if (rolesAsignar.some((r) => esRolRetirado(r.nombre_rol))) {
        throw new BadRequestException(
          'El rol Superusuario ya no existe en Inventario.',
        );
      }
    }

    // CU-04 E3: nombre de usuario ya existe
    const existe = await this.usuarioRepository.findOne({
      where: { nombre_usuario: createUsuarioDto.nombre_usuario },
    });
    if (existe) {
      throw new ConflictException(
        `El nombre de usuario '${createUsuarioDto.nombre_usuario}' no está disponible.`,
      );
    }

    const salt = await bcrypt.genSalt(12);
    const hash = await bcrypt.hash(createUsuarioDto.password, salt);
    const nuevoUsuario = await this.usuarioRepository.save({
      nombre_usuario: createUsuarioDto.nombre_usuario,
      nombre_completo: createUsuarioDto.nombre_completo,
      email: createUsuarioDto.email,
      id_empresa: idEmpresa,
      password_hash: hash,
      // CU-04: estado inicial seleccionado en el formulario (Activo por defecto)
      activo: createUsuarioDto.activo ?? true,
    });

    if (rolesAsignar.length) {
      await this.usuarioRolRepository.save(
        rolesAsignar.map((r) =>
          this.usuarioRolRepository.create({
            id_usuario: nuevoUsuario.id_usuario,
            id_rol: r.id_rol,
          }),
        ),
      );
    }

    if (actorId) {
      await this.auditoriaService.create({
        id_usuario: actorId,
        accion: 'CREAR',
        entidad_afectada: 'usuario',
        id_entidad_afectada: nuevoUsuario.id_usuario,
        valor_anterior: null,
        valor_nuevo: {
          nombre_completo: nuevoUsuario.nombre_completo,
          nombre_usuario: nuevoUsuario.nombre_usuario,
          id_empresa: nuevoUsuario.id_empresa,
          roles: rolesAsignar.map((r) => r.nombre_rol),
        },
      });
    }

    const { password_hash, ...usuarioSeguro } = nuevoUsuario;
    return usuarioSeguro as Usuario;
  }

  // CU-07 · Desactivando cuenta de usuario
  async remove(
    id: number,
    actorId: number,
    idEmpresaActor?: number,
  ): Promise<void> {
    // CU-07 E1: el actor no puede desactivar su propia cuenta
    if (id === actorId) {
      throw new BadRequestException(
        'No es posible desactivar su propia cuenta.',
      );
    }

    const usuario = await this.findOne(id, idEmpresaActor);
    if (!usuario) throw new NotFoundException('Usuario no encontrado.');

    await this.usuarioRepository.update(id, { activo: false });
    await incrementarVersionSesion(this.usuarioRepository.manager, id);

    if (actorId) {
      await this.auditoriaService.create({
        id_usuario: actorId,
        accion: 'DESACTIVAR',
        entidad_afectada: 'usuario',
        id_entidad_afectada: id,
        valor_anterior: { activo: true },
        valor_nuevo: { activo: false },
      });
    }
  }

  // CU-06 · Editando cuenta de usuario
  async update(
    id: number,
    updateUsuarioDto: UpdateUsuarioDto,
    actorId: number,
    idEmpresaActor?: number,
  ): Promise<Usuario> {
    const usuario = await this.findOne(id, idEmpresaActor);
    if (!usuario) throw new NotFoundException('Usuario no encontrado.');

    // CU-07 E1: tampoco por edición se puede desactivar la cuenta propia
    if (updateUsuarioDto.activo === false && id === actorId) {
      throw new BadRequestException(
        'No es posible desactivar su propia cuenta.',
      );
    }

    // password no se actualiza por esta vía; la empresa no se cambia (sc-121)
    const { roles, password, id_empresa, ...cambios } = updateUsuarioDto;
    const idEmpresaExplicita = id_empresa;
    if (
      idEmpresaExplicita !== undefined &&
      idEmpresaExplicita !== null &&
      idEmpresaExplicita !== 0 &&
      idEmpresaExplicita !== usuario.id_empresa
    ) {
      throw new ForbiddenException(
        'No se puede cambiar la empresa de un usuario.',
      );
    }

    // CU-06: el rol es editable
    let rolesAsignar: Rol[] | null = null;
    if (roles !== undefined) {
      const idsRoles = [...new Set(roles)];
      rolesAsignar = idsRoles.length
        ? await this.rolRepository.findBy({ id_rol: In(idsRoles) })
        : [];
      if (rolesAsignar.length !== idsRoles.length) {
        throw new BadRequestException(
          'Uno o más roles seleccionados no existen.',
        );
      }
      // sc-121: el rol Superusuario ya no se asigna
      if (rolesAsignar.some((r) => esRolRetirado(r.nombre_rol))) {
        throw new BadRequestException(
          'El rol Superusuario ya no existe en Inventario.',
        );
      }
    }

    const anterior = { ...usuario };
    const {
      usuarioRoles: _ur,
      roles: _roles,
      ...datosUsuario
    } = usuario as any;
    const usuarioActualizado = await this.usuarioRepository.save({
      ...datosUsuario,
      ...cambios,
      ...(idEmpresaExplicita !== undefined &&
      idEmpresaExplicita !== null &&
      idEmpresaExplicita !== 0
        ? { id_empresa: idEmpresaExplicita }
        : {}),
    });

    if (rolesAsignar !== null) {
      await this.usuarioRolRepository.delete({ id_usuario: id });
      if (rolesAsignar.length) {
        await this.usuarioRolRepository.save(
          rolesAsignar.map((r) =>
            this.usuarioRolRepository.create({
              id_usuario: id,
              id_rol: r.id_rol,
            }),
          ),
        );
      }
    }

    // sc-205: un cambio de roles, estado o empresa cierra las sesiones abiertas
    const idsAnteriores = new Set(usuario.roles.map((r) => r.id_rol));
    const cambianRoles =
      rolesAsignar !== null &&
      (rolesAsignar.length !== idsAnteriores.size ||
        rolesAsignar.some((r) => !idsAnteriores.has(r.id_rol)));
    if (
      cambianRoles ||
      usuarioActualizado.activo !== usuario.activo ||
      usuarioActualizado.id_empresa !== usuario.id_empresa
    ) {
      await incrementarVersionSesion(this.usuarioRepository.manager, id);
    }

    if (actorId) {
      await this.auditoriaService.create({
        id_usuario: actorId,
        accion: 'ACTUALIZAR',
        entidad_afectada: 'usuario',
        id_entidad_afectada: id,
        valor_anterior: anterior,
        valor_nuevo: {
          ...usuarioActualizado,
          ...(rolesAsignar !== null
            ? { roles: rolesAsignar.map((r) => r.nombre_rol) }
            : {}),
        },
      });
    }

    return usuarioActualizado;
  }
}
