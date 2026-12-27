import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthUser } from '../common/auth-user.js';
import { UsersService } from '../users/users.service.js';
import type { LoginDto, RegisterDto } from './dto/auth.dto.js';
import { PasswordService } from './password.service.js';
import { TokenService, type TokenPair } from './token.service.js';

export interface AuthResult {
  user: { id: string; email: string; role: AuthUser['role'] };
  tokens: TokenPair;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResult> {
    const existing = await this.users.findByEmail(dto.email);
    if (existing) throw new ConflictException('Email already registered');

    const passwordHash = await this.passwords.hash(dto.password);
    const user = await this.users.create({
      email: dto.email,
      passwordHash,
      role: 'BUYER',
    });
    return this.buildResult(user);
  }

  async login(dto: LoginDto): Promise<AuthResult> {
    const user = await this.users.findByEmail(dto.email);
    // Always run verify to reduce user-enumeration timing differences.
    const ok = user
      ? await this.passwords.verify(user.passwordHash, dto.password)
      : await this.passwords.verify('$argon2id$v=19$m=19456,t=2,p=1$aaaaaaaaaaaaaaaa$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', dto.password);
    if (!user || !ok) throw new UnauthorizedException('Invalid credentials');
    return this.buildResult(user);
  }

  async refresh(refreshToken: string): Promise<AuthResult> {
    let payload: AuthUser;
    try {
      payload = await this.tokens.verifyRefresh(refreshToken);
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    const user = await this.users.findById(payload.sub);
    if (!user) throw new UnauthorizedException('User no longer exists');
    return this.buildResult(user);
  }

  private async buildResult(user: {
    id: string;
    email: string;
    role: AuthUser['role'];
  }): Promise<AuthResult> {
    const authUser: AuthUser = { sub: user.id, email: user.email, role: user.role };
    const tokens = await this.tokens.issue(authUser);
    return { user: { id: user.id, email: user.email, role: user.role }, tokens };
  }
}
