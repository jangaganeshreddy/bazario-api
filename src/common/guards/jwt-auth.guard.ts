import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import type { Env } from '../../config/env.js';
import type { AuthedRequest, AuthUser } from '../auth-user.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';

/** Verifies the Bearer access token and attaches `req.user`. Honours @Public(). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = this.extract(req);

    if (!token) {
      if (isPublic) return true;
      throw new UnauthorizedException('Missing access token');
    }

    try {
      const payload = await this.jwt.verifyAsync<AuthUser & { type?: string }>(token, {
        secret: this.config.get('JWT_SECRET', { infer: true }),
      });
      if (payload.type && payload.type !== 'access') {
        throw new Error('wrong token type');
      }
      req.user = { sub: payload.sub, email: payload.email, role: payload.role };
      return true;
    } catch {
      if (isPublic) return true; // optional auth on public routes
      throw new UnauthorizedException('Invalid or expired token');
    }
  }

  private extract(req: AuthedRequest): string | undefined {
    const header = req.headers.authorization;
    if (!header) return undefined;
    const [scheme, value] = header.split(' ');
    return scheme === 'Bearer' && value ? value : undefined;
  }
}
