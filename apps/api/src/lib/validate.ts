import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError } from '@tadvingari/shared';

export interface ValidationIssue {
  path: string;
  message: string;
  code: string;
}

/** Convert zod issues into a compact, client-friendly list. */
export function formatZodIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message, code: i.code }));
}

/** Parse `data` with `schema` or throw AppError VALIDATION_ERROR (HTTP 400) with issue details. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new AppError('VALIDATION_ERROR', { details: { issues: formatZodIssues(result.error) } });
  }
  return result.data;
}

export interface RequestSchemas<B extends z.ZodType | undefined, Q extends z.ZodType | undefined, P extends z.ZodType | undefined> {
  body?: B;
  query?: Q;
  params?: P;
}

type Out<S> = S extends z.ZodType ? z.output<S> : undefined;

/**
 * Validate a request's body/query/params in one call:
 *   const { body, params } = validate(req, { body: createProjectBodySchema, params: idParamSchema });
 */
export function validate<
  B extends z.ZodType | undefined = undefined,
  Q extends z.ZodType | undefined = undefined,
  P extends z.ZodType | undefined = undefined,
>(req: FastifyRequest, schemas: RequestSchemas<B, Q, P>): { body: Out<B>; query: Out<Q>; params: Out<P> } {
  return {
    body: (schemas.body ? parse(schemas.body, req.body ?? {}) : undefined) as Out<B>,
    query: (schemas.query ? parse(schemas.query, req.query ?? {}) : undefined) as Out<Q>,
    params: (schemas.params ? parse(schemas.params, req.params ?? {}) : undefined) as Out<P>,
  };
}
