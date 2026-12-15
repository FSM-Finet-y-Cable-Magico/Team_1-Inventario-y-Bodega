import { codigoRol } from '../common/roles-equivalencia';
import {
  Injectable,
  UnauthorizedException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Usuario } from 'src/usuarios/entities/usuario.entity';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { LoginDto } from './dto/login.dto';
import { JwtService } from '@nestjs/jwt';
import { AuditoriaService } from 'src/auditoria/auditoria.service';
import { EMPRESAS } from 'src/companies/companies.service';
import {
  incrementarVersionSesion,
  MSG_SIN_ACCESO,
  resolverAcceso,
} from './acceso-modulo';

const MAX_INTENTOS = 5;
const MINUTOS_BLOQUEO = 15;
const MSG_GENERICO = 'Usuario o contraseña incorrectos.';
const MSG_BLOQUEADO =
  'Cuenta bloqueada temporalmente. Intente nuevamente en 15 minutos.';

// BDD global: G3 y G1 identifican por nombre_usuario y G8 por email (G8 crea
// usuarios sin nombre_usuario). Con '@' se busca por email; ambos sin
// mayúsculas ni espacios, como los guardan los otros grupos.
function criterioIdentificador(valor: string) {
  const limpio = (valor ?? '').trim().toLowerCase();
  return limpio.includes('@') ? { email: limpio } : { nombre_usuario: limpio };
}

// Autenticación · AuthService (servicio)
// CU-01 · Iniciando sesión en el sistema
// CU-10 · Restableciendo contraseña de usuario
// CU-11 · Cerrando sesión automáticamente por inactividad
// CU-12 · Cerrando sesión del sistema
// CU-13 · Cargando contexto de empresa Finet al iniciar sesión
// CU-14 · Cargando contexto de empresa Cable Mágico al iniciar sesión
// Entidades: Usuario
@Injectable()
export class AuthService {
  private readonly tokenBlacklist = new Set<string>();

  constructor(
    @InjectRepository(Usuario)
    private readonly usuarioRepository: Repository<Usuario>,
    private readonly jwtService: JwtService,
    private readonly auditoriaService: AuditoriaService,
  ) {}

  // CU-01 · Iniciando sesión en el sistema
  // CU-13 · Cargando contexto de empresa Finet al iniciar sesión
  // CU-14 · Cargando contexto de empresa Cable Mágico al iniciar sesión
  async login(loginDto: LoginDto) {
    const usuario = await this.usuarioRepository.findOne({
      where: criterioIdentificador(loginDto.nombre_usuario),
      relations: { usuarioRoles: { rol: true } },
    });

    // CU-01 E1 y 2: mensaje genérico sin revelar cuál campo falló
    if (!usuario) throw new UnauthorizedException(MSG_GENERICO);

    // CU-01 E3: cuenta bloqueada por intentos fallidos
    if (usuario.bloqueado_hasta && usuario.bloqueado_hasta > new Date()) {
      throw new UnauthorizedException(MSG_BLOQUEADO);
    }

    if (!usuario.activo)
      throw new UnauthorizedException(
        'Cuenta desactivada. Contacte al administrador.',
      );

    const match = await bcrypt.compare(
      loginDto.password,
      usuario.password_hash,
    );

    if (!match) {
      const nuevosIntentos = (usuario.intentos_fallidos ?? 0) + 1;
      const actualizacion: Partial<Usuario> = {
        intentos_fallidos: nuevosIntentos,
      };

      if (nuevosIntentos >= MAX_INTENTOS) {
        const bloqueadoHasta = new Date();
        bloqueadoHasta.setMinutes(
          bloqueadoHasta.getMinutes() + MINUTOS_BLOQUEO,
        );
        actualizacion.bloqueado_hasta = bloqueadoHasta;
        actualizacion.intentos_fallidos = 0;
        await this.usuarioRepository.update(usuario.id_usuario, actualizacion);
        throw new UnauthorizedException(MSG_BLOQUEADO);
      }

      await this.usuarioRepository.update(usuario.id_usuario, actualizacion);
      throw new UnauthorizedException(MSG_GENERICO);
    }

    // Login exitoso: resetear contador
    await this.usuarioRepository.update(usuario.id_usuario, {
      intentos_fallidos: 0,
      bloqueado_hasta: null,
    });

    // sc-205: estado, empresa y perfil vigentes (cuentas gestionadas por el CRM
    // usan solo su concesión de INVENTARIO)
    const acceso = await resolverAcceso(
      this.usuarioRepository.manager,
      usuario.id_usuario,
    );
    if (!acceso.permitido) {
      throw new UnauthorizedException(
        acceso.motivo === 'SIN_ACCESO'
          ? MSG_SIN_ACCESO
          : 'Cuenta desactivada. Contacte al administrador.',
      );
    }

    // CU-10: con la bandera activa se impide el acceso hasta establecer una nueva contraseña
    if (usuario.debe_cambiar_password) {
      return { debe_cambiar_password: true };
    }

    // CU-13/CU-14 E1: usuario sin empresa asignada
    if (acceso.id_empresa === null || acceso.id_empresa === undefined) {
      throw new UnauthorizedException(
        'Su cuenta no tiene empresa asignada. Contacte al administrador.',
      );
    }

    const payload = {
      sub: usuario.id_usuario,
      nombre_usuario: usuario.nombre_usuario,
      id_empresa: acceso.id_empresa,
      roles: acceso.roles,
      version_sesion: acceso.version_sesion,
    };
    const access_token = await this.jwtService.signAsync(payload);

    await this.auditoriaService.create({
      id_usuario: usuario.id_usuario,
      accion: 'LOGIN',
      entidad_afectada: 'usuario',
      id_entidad_afectada: usuario.id_usuario,
      valor_anterior: null,
      valor_nuevo: { nombre_usuario: usuario.nombre_usuario },
    });

    // El frontend necesita los datos del usuario (sin hash) para el contexto de empresa
    const { password_hash, usuarioRoles, ...usuarioSeguro } = usuario;
    return {
      access_token,
      usuario: {
        ...usuarioSeguro,
        id_empresa: acceso.id_empresa,
        // sc-205: el perfil de una cuenta gestionada no es una fila de rol.
        // sc-121: superusuario se traduce a ADMIN; se deja un rol por código
        roles: acceso.gestionada
          ? acceso.roles.map((perfil) => ({
              id_rol: null,
              nombre_rol: perfil,
              descripcion: null,
            }))
          : (
              usuario.usuarioRoles?.map((ur) => ({
                ...ur.rol,
                nombre_rol: codigoRol(ur.rol.nombre_rol),
              })) ?? []
            ).filter(
              (r, i, todos) =>
                todos.findIndex((x) => x.nombre_rol === r.nombre_rol) === i,
            ),
        empresa: EMPRESAS.find((e) => e.id === acceso.id_empresa) ?? null,
      },
    };
  }

  // CU-11 · Cerrando sesión automáticamente por inactividad
  // CU-12 · Cerrando sesión del sistema
  async logout(token: string, usuarioId: number, motivo?: string) {
    this.tokenBlacklist.add(token);
    await this.auditoriaService.create({
      id_usuario: usuarioId,
      accion: 'LOGOUT',
      entidad_afectada: 'usuario',
      id_entidad_afectada: usuarioId,
      valor_anterior: null,
      valor_nuevo: {
        motivo: motivo === 'inactividad' ? 'inactividad' : 'manual',
      },
    });
    return { message: 'Sesión cerrada correctamente.' };
  }

  // CU-10 · Restableciendo contraseña de usuario
  async cambiarPassword(dto: {
    nombre_usuario: string;
    password_actual: string;
    nueva_password: string;
  }) {
    const usuario = await this.usuarioRepository.findOne({
      where: criterioIdentificador(dto.nombre_usuario),
    });
    if (!usuario || !usuario.activo)
      throw new UnauthorizedException(MSG_GENERICO);

    if (usuario.bloqueado_hasta && usuario.bloqueado_hasta > new Date()) {
      throw new UnauthorizedException(MSG_BLOQUEADO);
    }

    const match = await bcrypt.compare(
      dto.password_actual,
      usuario.password_hash,
    );
    if (!match) throw new UnauthorizedException(MSG_GENERICO);

    const salt = await bcrypt.genSalt(12);
    const hash = await bcrypt.hash(dto.nueva_password, salt);
    // sc-205: una sola sentencia para que la clave, las marcas temporales y la
    // versión de sesión cambien juntas (cierra las sesiones abiertas)
    await this.usuarioRepository.manager.query(
      `UPDATE usuario
       SET password_hash = $1,
           debe_cambiar_password = false,
           es_password_temporal = false,
           version_sesion = COALESCE(version_sesion, 0) + 1
       WHERE id_usuario = $2`,
      [hash, usuario.id_usuario],
    );

    await this.auditoriaService.create({
      id_usuario: usuario.id_usuario,
      accion: 'CAMBIAR_PASSWORD',
      entidad_afectada: 'usuario',
      id_entidad_afectada: usuario.id_usuario,
      valor_anterior: null,
      valor_nuevo: { nombre_usuario: usuario.nombre_usuario },
    });

    return {
      message:
        'Contraseña actualizada correctamente. Inicie sesión con su nueva contraseña.',
    };
  }

  // CU-12 · Cerrando sesión del sistema
  isTokenBlacklisted(token: string): boolean {
    return this.tokenBlacklist.has(token);
  }

  // CU-10 · Restableciendo contraseña de usuario
  async restablecerPassword(
    targetId: number,
    actorId: number,
  ): Promise<{ password_temporal: string }> {
    const usuario = await this.usuarioRepository.findOne({
      where: { id_usuario: targetId },
    });

    // CU-10 E1: usuario inactivo o inexistente → mensaje unificado
    if (!usuario || !usuario.activo) {
      throw new NotFoundException(
        'No es posible restablecer la contraseña de un usuario inactivo o inexistente.',
      );
    }

    const chars =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let passwordTemporal = '';
    for (let i = 0; i < 10; i++) {
      passwordTemporal += chars.charAt(
        Math.floor(Math.random() * chars.length),
      );
    }

    const salt = await bcrypt.genSalt(12);
    const hash = await bcrypt.hash(passwordTemporal, salt);

    await this.usuarioRepository.update(targetId, {
      password_hash: hash,
      debe_cambiar_password: true,
    });
    // sc-205: las sesiones abiertas con la clave anterior dejan de valer
    await incrementarVersionSesion(this.usuarioRepository.manager, targetId);

    await this.auditoriaService.create({
      id_usuario: actorId,
      accion: 'RESTABLECER_PASSWORD',
      entidad_afectada: 'usuario',
      id_entidad_afectada: targetId,
      valor_anterior: null,
      valor_nuevo: { accion: 'password temporal generado' },
    });

    return { password_temporal: passwordTemporal };
  }
}
