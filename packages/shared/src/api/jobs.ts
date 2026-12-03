import { z } from 'zod';
import { qualitySchema } from '../media';
import { jobStatusSchema, jobTypeSchema } from '../jobs';
import { tokenOpSchema } from '../tokens';

export const jobDtoSchema = z.object({
  id: z.string(),
  type: jobTypeSchema,
  status: jobStatusSchema,
  progress: z.number(),
  input: z.unknown(),
  output: z.unknown().nullable(),
  error: z.object({ code: z.string(), message: z.string(), messageFa: z.string() }).nullable(),
  projectId: z.string().nullable(),
  tokensReserved: z.number().int(),
  tokensCharged: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type JobDto = z.infer<typeof jobDtoSchema>;

/** POST /v1/projects/:id/render (or /v1/jobs/render) */
export const createRenderBodySchema = z.object({
  quality: qualitySchema.default('720p'),
  /** Render a specific version; defaults to the project's current version. */
  versionId: z.string().optional(),
});
export type CreateRenderBody = z.input<typeof createRenderBodySchema>;

/** POST /v1/ai/estimate — shown before running any AI op. */
export const aiEstimateBodySchema = z.object({
  op: tokenOpSchema,
  seconds: z.number().min(0).optional(),
  count: z.number().int().min(1).optional(),
  teamId: z.string().optional(),
});
export type AiEstimateBody = z.infer<typeof aiEstimateBodySchema>;

export const aiEstimateResponseSchema = z.object({
  op: tokenOpSchema,
  tokens: z.number().int(),
  available: z.number().int(),
  sufficient: z.boolean(),
  requiresConfirmation: z.boolean(),
});
export type AiEstimateResponse = z.infer<typeof aiEstimateResponseSchema>;

/** Response of every `POST /v1/ai/<op>` and render request. */
export const jobCreatedResponseSchema = z.object({
  job: jobDtoSchema,
  /** Tokens reserved for the job (0 for free ops). */
  reservedTokens: z.number().int(),
});
export type JobCreatedResponse = z.infer<typeof jobCreatedResponseSchema>;

export const listJobsQuerySchema = z.object({
  projectId: z.string().optional(),
  type: jobTypeSchema.optional(),
  status: jobStatusSchema.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListJobsQuery = z.infer<typeof listJobsQuerySchema>;
