import { z } from 'zod';

/** Platform-level role of a user account. */
export const USER_ROLES = ['user', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];
export const userRoleSchema = z.enum(USER_ROLES);

/** Role of a member inside a team (business plan). Ordered from most to least privileged. */
export const TEAM_ROLES = ['owner', 'admin', 'editor', 'viewer'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];
export const teamRoleSchema = z.enum(TEAM_ROLES);

export const TEAM_ROLE_LABELS_FA: Record<TeamRole, string> = {
  owner: 'مالک',
  admin: 'مدیر',
  editor: 'ویرایشگر',
  viewer: 'بیننده',
};

/** True if `role` has at least the privileges of `min` (owner > admin > editor > viewer). */
export function teamRoleAtLeast(role: TeamRole, min: TeamRole): boolean {
  return TEAM_ROLES.indexOf(role) <= TEAM_ROLES.indexOf(min);
}

export type TeamPermission =
  | 'team.manage'
  | 'team.billing'
  | 'members.manage'
  | 'projects.edit'
  | 'projects.view'
  | 'wallet.spend'
  | 'brandkit.manage'
  | 'apikeys.manage';

const PERMISSION_MIN_ROLE: Record<TeamPermission, TeamRole> = {
  'team.manage': 'owner',
  'team.billing': 'admin',
  'members.manage': 'admin',
  'apikeys.manage': 'admin',
  'brandkit.manage': 'admin',
  'wallet.spend': 'editor',
  'projects.edit': 'editor',
  'projects.view': 'viewer',
};

export function teamCan(role: TeamRole, permission: TeamPermission): boolean {
  return teamRoleAtLeast(role, PERMISSION_MIN_ROLE[permission]);
}

/** Scopes for business API keys (`X-Api-Key`, `/v1/public/*`). */
export const API_KEY_SCOPES = ['render', 'templates:read', 'assets:write', 'jobs:read'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];
export const apiKeyScopeSchema = z.enum(API_KEY_SCOPES);
