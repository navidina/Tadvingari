import { z } from 'zod';
import { planIdSchema } from '../plans';
import { userRoleSchema, teamRoleSchema } from '../roles';

export const userDtoSchema = z.object({
  id: z.string(),
  phone: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  role: userRoleSchema,
  plan: planIdSchema,
  avatarUrl: z.string().nullable(),
  referralCode: z.string().nullable(),
  createdAt: z.string(),
});
export type UserDto = z.infer<typeof userDtoSchema>;

/** PATCH /v1/users/me */
export const updateMeBodySchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  email: z.email().optional(),
  avatarAssetId: z.string().nullable().optional(),
});
export type UpdateMeBody = z.infer<typeof updateMeBodySchema>;

/** Team summary as seen by a member. */
export const teamDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: teamRoleSchema,
  plan: planIdSchema,
  memberCount: z.number().int(),
  createdAt: z.string(),
});
export type TeamDto = z.infer<typeof teamDtoSchema>;

/** GET /v1/users/me */
export const meResponseSchema = z.object({
  user: userDtoSchema,
  teams: z.array(teamDtoSchema),
});
export type MeResponse = z.infer<typeof meResponseSchema>;
