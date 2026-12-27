import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Env } from '../config/env.js';
import type { AuthUser } from '../common/auth-user.js';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

/** Issues and verifies short-lived access and long-lived refresh JWTs. */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async issue(user: AuthUser): Promise<TokenPair> {
    const payload = { sub: user.sub, email: user.email, role: user.role };
    const accessToken = await this.jwt.signAsync(
      { ...payload, type: 'access' },
      {
        secret: this.config.get('JWT_SECRET', { infer: true }),
        expiresIn: this.config.get('JWT_ACCESS_TTL', { infer: true }),
      },
    );
    const refreshToken = await this.jwt.signAsync(
      { ...payload, type: 'refresh' },
      {
        secret: this.config.get('JWT_REFRESH_SECRET', { infer: true }),
        expiresIn: this.config.get('JWT_REFRESH_TTL', { infer: true }),
      },
    );
    return { accessToken, refreshToken };
  }

  async verifyRefresh(token: string): Promise<AuthUser> {
    const payload = await this.jwt.verifyAsync<AuthUser & { type: string }>(token, {
      secret: this.config.get('JWT_REFRESH_SECRET', { infer: true }),
    });
    if (payload.type !== 'refresh') throw new Error('Not a refresh token');
    return { sub: payload.sub, email: payload.email, role: payload.role };
  }
}
