import type { JobPayload } from '@tadvingari/queue';
import { AppError } from '@tadvingari/shared';

/** Who a job acts for: a user, optionally inside a team (team resources/wallet). */
export interface JobOwner {
  userId: string | null;
  teamId: string | null;
}

export function ownerOf(p: Pick<JobPayload, 'userId' | 'teamId'> | JobOwner): JobOwner {
  return { userId: p.userId ?? null, teamId: p.teamId ?? null };
}

/** Jobs that create projects need a user (projects.user_id is NOT NULL). */
export function requireUserId(p: Pick<JobPayload, 'userId'>): string {
  if (!p.userId) throw new AppError('VALIDATION_ERROR', { message: 'job has no user', messageFa: 'این کار به حساب کاربری متصل نیست.' });
  return p.userId;
}
