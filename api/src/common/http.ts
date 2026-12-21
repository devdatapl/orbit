import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NestMiddleware,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import type { AppRequest } from './decorators';

/** Attaches a request id (or reuses X-Request-Id) for logs, audit entries and error bodies. */
@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: AppRequest, res: Response, next: NextFunction) {
    const incoming = req.header('x-request-id');
    req.requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    next();
  }
}

const PG_ERRORS: Record<string, { status: number; message: string }> = {
  '23505': { status: HttpStatus.CONFLICT, message: 'Resource already exists' },
  '23503': { status: HttpStatus.BAD_REQUEST, message: 'Referenced resource does not exist' },
  '22P02': { status: HttpStatus.BAD_REQUEST, message: 'Invalid input syntax' },
};

function pgCode(err: unknown): string | undefined {
  // drizzle wraps driver errors; the pg error is on .cause
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.cause?.code ?? e?.code;
}

/**
 * One error shape for the whole API: { statusCode, error, message, requestId }.
 * Database constraint violations become 4xx instead of leaking SQL as 500.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<AppRequest>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      message =
        typeof body === 'string' ? body : ((body as { message?: string | string[] }).message ?? message);
    } else {
      const code = pgCode(exception);
      const mapped = code ? PG_ERRORS[code] : undefined;
      if (mapped) ({ status, message } = mapped);
      else this.logger.error(`[${req.requestId}] ${String(exception)}`, (exception as Error)?.stack);
    }

    res.status(status).json({
      statusCode: status,
      error: HttpStatus[status] ?? 'Error',
      message,
      requestId: req.requestId,
    });
  }
}
