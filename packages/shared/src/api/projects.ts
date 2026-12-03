import { z } from 'zod';
import { aspectSchema } from '../media';
import { projectDocSchema } from '../project';

export const projectDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  aspect: aspectSchema,
  ownerType: z.enum(['user', 'team']),
  teamId: z.string().nullable(),
  currentVersionId: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  durationSec: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProjectDto = z.infer<typeof projectDtoSchema>;

export const projectVersionDtoSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  label: z.string().nullable(),
  autosave: z.boolean(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
});
export type ProjectVersionDto = z.infer<typeof projectVersionDtoSchema>;

/** POST /v1/projects */
export const createProjectBodySchema = z.object({
  title: z.string().trim().min(1).max(120).default('پروژهٔ بی‌نام'),
  aspect: aspectSchema.default('9:16'),
  teamId: z.string().optional(),
  /** Start from a scene template. */
  templateId: z.string().optional(),
  /** Start from a given document (e.g. duplicated or generated). */
  doc: projectDocSchema.optional(),
  /** Pre-place an uploaded video on the timeline. */
  assetId: z.string().optional(),
});
export type CreateProjectBody = z.input<typeof createProjectBodySchema>;

/** PATCH /v1/projects/:id */
export const updateProjectBodySchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  thumbnailAssetId: z.string().nullable().optional(),
});
export type UpdateProjectBody = z.infer<typeof updateProjectBodySchema>;

/** POST /v1/projects/:id/versions — save (autosave or named snapshot). */
export const saveVersionBodySchema = z.object({
  doc: projectDocSchema,
  label: z.string().trim().max(80).optional(),
  autosave: z.boolean().default(true),
  /** Optimistic concurrency: the version the client edited from. 409 VERSION_CONFLICT if stale. */
  baseVersionId: z.string().nullable().optional(),
});
export type SaveVersionBody = z.input<typeof saveVersionBodySchema>;

/** GET /v1/projects/:id */
export const projectDetailResponseSchema = z.object({
  project: projectDtoSchema,
  version: projectVersionDtoSchema.nullable(),
  doc: projectDocSchema,
});
export type ProjectDetailResponse = z.infer<typeof projectDetailResponseSchema>;

export const listProjectsQuerySchema = z.object({
  teamId: z.string().optional(),
  q: z.string().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>;
