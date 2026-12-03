import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { ZodError } from 'zod';
import { AppError, ERRORS, errorBody, isAppError, type ApiErrorResponse, type ErrorCode } from '@tadvingari/shared';
import { formatZodIssues } from '../lib/validate';

/** Map Fastify/plugin error codes to our error codes. */
const FASTIFY_CODE_MAP: Record<string, ErrorCode> = {
  FST_ERR_CTP_INVALID_MEDIA_TYPE: 'UNSUPPORTED_MEDIA',
  FST_ERR_CTP_BODY_TOO_LARGE: 'UPLOAD_TOO_LARGE',
  FST_REQ_FILE_TOO_LARGE: 'UPLOAD_TOO_LARGE',
  FST_FILES_LIMIT: 'UPLOAD_TOO_LARGE',
  FST_PARTS_LIMIT: 'UPLOAD_TOO_LARGE',
  FST_ERR_CTP_EMPTY_JSON_BODY: 'BAD_REQUEST',
  FST_ERR_CTP_INVALID_JSON_BODY: 'BAD_REQUEST',
  FST_INVALID_MULTIPART_CONTENT_TYPE: 'BAD_REQUEST',
  FST_ERR_VALIDATION: 'VALIDATION_ERROR',
};

function statusToCode(status: number): ErrorCode {
  if (status === 400) return 'BAD_REQUEST';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 402) return 'INSUFFICIENT_TOKENS';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 413) return 'UPLOAD_TOO_LARGE';
  if (status === 415) return 'UNSUPPORTED_MEDIA';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 501) return 'NOT_IMPLEMENTED';
  if (status === 503) return 'SERVICE_UNAVAILABLE';
  return 'INTERNAL';
}

/** Normalize any thrown value into `{ status, body }` with our error envelope. */
export function toErrorResponse(err: unknown): { status: number; body: ApiErrorResponse } {
  if (isAppError(err)) {
    const e = err as AppError;
    return { status: e.status, body: e.toJSON() };
  }
  if (err instanceof ZodError) {
    return { status: 400, body: { error: errorBody('VALIDATION_ERROR', { details: { issues: formatZodIssues(err) } }) } };
  }
  const fe = err as Partial<FastifyError> & { statusCode?: number };
  const mapped = fe.code ? FASTIFY_CODE_MAP[fe.code] : undefined;
  const status = typeof fe.statusCode === 'number' && fe.statusCode >= 400 ? fe.statusCode : mapped ? ERRORS[mapped].status : 500;
  const code = mapped ?? statusToCode(status);
  if (status >= 500) return { status, body: { error: errorBody(code) } };
  const details = fe.validation ? { issues: fe.validation } : undefined;
  return { status, body: { error: errorBody(code, { message: fe.message || ERRORS[code].message, details }) } };
}

async function errorsPlugin(app: FastifyInstance): Promise<void> {
  app.setErrorHandler((err: unknown, req: FastifyRequest, reply: FastifyReply) => {
    const { status, body } = toErrorResponse(err);
    if (status >= 500) req.log.error({ err }, 'request failed');
    else req.log.debug({ code: body.error.code }, 'request rejected');
    return reply.status(status).send(body);
  });

  app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
    return reply.status(404).send({
      error: errorBody('NOT_FOUND', { message: `Route ${req.method} ${req.url.split('?')[0]} not found` }),
    } satisfies ApiErrorResponse);
  });
}

export default fp(errorsPlugin, { name: 'tadvingari-errors' });
