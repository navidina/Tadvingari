import { z } from 'zod';

/** ISO-8601 timestamp string as sent over the wire. */
export const isoDateSchema = z.string();

export const idParamSchema = z.object({ id: z.string().min(1) });
export type IdParam = z.infer<typeof idParamSchema>;

/** Cursor pagination query: `?cursor=<opaque>&limit=20`. */
export const paginationQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}

/** Wrap an item schema into a paginated response schema. */
export function paginatedSchema<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}

export const okResponseSchema = z.object({ ok: z.literal(true) });
export type OkResponse = z.infer<typeof okResponseSchema>;

/** Owner scope for resources that may belong to a user or a team. */
export const ownerScopeQuerySchema = z.object({ teamId: z.string().optional() });
export type OwnerScopeQuery = z.infer<typeof ownerScopeQuerySchema>;
