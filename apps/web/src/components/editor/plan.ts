import type { PlanId, TeamDto, UserDto } from '@tadvingari/shared';

/**
 * Plan that governs a project in the editor: the plan of the project's workspace. The server
 * gates export (watermark, premium templates/music) on the team's plan for team projects
 * (`contextPlan` with `project.teamId`), so the editor's locks and the preview watermark must too.
 */
export function editorPlan(user: Pick<UserDto, 'plan'> | null | undefined, teams: readonly Pick<TeamDto, 'id' | 'plan'>[], teamId: string | null | undefined): PlanId {
  if (teamId) return teams.find((t) => t.id === teamId)?.plan ?? 'free';
  return user?.plan ?? 'free';
}
