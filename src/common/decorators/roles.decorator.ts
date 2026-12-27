import { SetMetadata } from '@nestjs/common';
import type { AuthUser } from '../auth-user.js';

export const ROLES_KEY = 'roles';

/** Restricts a route to the given roles (used with RolesGuard). */
export const Roles = (...roles: AuthUser['role'][]) => SetMetadata(ROLES_KEY, roles);
