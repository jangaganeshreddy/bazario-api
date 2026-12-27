import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { tap } from 'rxjs';
import type { AuthedRequest } from '../auth-user.js';

/** Assigns a request id, echoes it in a header, and logs method/url/status/time. */
@Injectable()
export class RequestIdInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const id = (req.headers['x-request-id'] as string) || randomUUID();
    req.requestId = id;
    res.setHeader('x-request-id', id);
    const start = Date.now();

    return next.handle().pipe(
      tap(() =>
        this.logger.log(
          `${req.method} ${req.url} ${res.statusCode} ${Date.now() - start}ms [${id}]`,
        ),
      ),
    );
  }
}
