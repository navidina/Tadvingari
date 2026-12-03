import { z } from 'zod';
import { assetKindSchema, assetStatusSchema } from '../media';

export const assetDtoSchema = z.object({
  id: z.string(),
  kind: assetKindSchema,
  status: assetStatusSchema,
  filename: z.string(),
  mime: z.string(),
  sizeBytes: z.number().int(),
  durationSec: z.number().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  /** Signed or public URL for playback/download (absent while pending). */
  url: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  teamId: z.string().nullable(),
  createdAt: z.string(),
});
export type AssetDto = z.infer<typeof assetDtoSchema>;

/** POST /v1/assets — create the row and get upload instructions. */
export const createAssetBodySchema = z.object({
  kind: assetKindSchema,
  filename: z.string().trim().min(1).max(255),
  mime: z.string().min(3).max(127),
  sizeBytes: z.number().int().positive(),
  teamId: z.string().optional(),
});
export type CreateAssetBody = z.infer<typeof createAssetBodySchema>;

export const uploadInstructionsSchema = z.object({
  /** `PUT` = presigned S3 PUT of the raw bytes; `POST` = multipart form to our API (local driver). */
  method: z.enum(['PUT', 'POST']),
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  /** Multipart field name for the file when method is POST. */
  fileField: z.string().optional(),
  expiresAt: z.string(),
});
export type UploadInstructions = z.infer<typeof uploadInstructionsSchema>;

export const createAssetResponseSchema = z.object({
  asset: assetDtoSchema,
  upload: uploadInstructionsSchema,
});
export type CreateAssetResponse = z.infer<typeof createAssetResponseSchema>;

/** POST /v1/assets/:id/complete — probe, validate limits, make thumbnail. */
export const completeAssetResponseSchema = z.object({ asset: assetDtoSchema });
export type CompleteAssetResponse = z.infer<typeof completeAssetResponseSchema>;

export const listAssetsQuerySchema = z.object({
  kind: assetKindSchema.optional(),
  teamId: z.string().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ListAssetsQuery = z.infer<typeof listAssetsQuerySchema>;
