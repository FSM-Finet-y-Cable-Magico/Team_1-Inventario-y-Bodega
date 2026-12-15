import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { DataSource } from 'typeorm';
import { MSG_SIN_ACCESO, resolverAcceso } from './acceso-modulo';

interface JwtPayload {
  sub: number;
  nombre_usuario: string;
  id_empresa: number;
  roles: string[];
  version_sesion?: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    private readonly dataSource: DataSource,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_SECRET'),
    });
  }

  // sc-205: cada petición revalida cuenta, empresa, perfil y versión de sesión
  // en la base; la empresa y los roles del token no se usan.
  async validate(payload: JwtPayload) {
    const acceso = await resolverAcceso(this.dataSource, payload.sub);

    // 401 (no 403) a propósito: el frontend cierra la sesión con 401
    if (!acceso.permitido && acceso.motivo === 'SIN_ACCESO') {
      throw new UnauthorizedException(MSG_SIN_ACCESO);
    }
    // Un token anterior a sc-205 no trae versión y equivale a la versión 0
    if (
      !acceso.permitido ||
      (payload.version_sesion ?? 0) !== acceso.version_sesion
    ) {
      throw new UnauthorizedException(
        'Su sesión ya no es válida. Inicie sesión nuevamente.',
      );
    }

    return {
      id_usuario: payload.sub,
      nombre_usuario: payload.nombre_usuario,
      id_empresa: acceso.id_empresa,
      roles: acceso.roles,
    };
  }
}
