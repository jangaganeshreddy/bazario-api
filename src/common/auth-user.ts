import type { Request } from 'express';

/** Shape attached to the request after JWT auth. */
export interface AuthUser {
  sub: string; // user id
  email: string;
  role: 'BUYER' | 'SELLER' | 'ADMIN';
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  requestId?: string;
}
