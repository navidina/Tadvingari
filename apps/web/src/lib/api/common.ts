/* Shared bits of the area API helpers (team context header, list envelopes). */

/** Header that selects the team workspace (ARCHITECTURE.md: `X-Team-Id`). */
export const TEAM_HEADER = 'x-team-id';

/** Request headers for a workspace: personal when `teamId` is null. */
export function teamHeaders(teamId: string | null | undefined): Record<string, string> {
  return teamId ? { [TEAM_HEADER]: teamId } : {};
}

export interface ItemsResponse<T> {
  items: T[];
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}
