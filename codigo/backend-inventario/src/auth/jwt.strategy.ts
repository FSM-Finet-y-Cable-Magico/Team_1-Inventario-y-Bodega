import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { codigoRol } from '../common/roles-equivalencia';

interface JwtPayload {
  sub: number;
  nombre_usuario: string;
  id_empresa: number;
  roles: string[];
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private configService: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_SECRET'),
    });
  }
  validate(payload: JwtPayload) {
    return {
      id_usuario: payload.sub,
      nombre_usuario: payload.nombre_usuario,
      id_empresa: payload.id_empresa,
      // sc-121: un token emitido antes de quitar el rol SUPERUSUARIO se lee como ADMIN
      roles: [...new Set((payload.roles ?? []).map((r) => codigoRol(r)))],
    };
  }
}
