/* Teams (business workspace), brand kits and API keys endpoints. */
import type { ApiKeyScope, PlanId, TeamDto, TeamRole } from '@tadvingari/shared';
import type { ApiClient } from '../api';
import { teamHeaders, type ItemsResponse } from './common';

export type InvitableRole = Exclude<TeamRole, 'owner'>;

export interface TeamMemberView {
  userId: string;
  name: string | null;
  phoneMasked: string;
  role: TeamRole;
  roleLabelFa: string;
  joinedAt: string;
}

export interface TeamInviteView {
  id: string;
  teamId: string;
  phoneMasked: string;
  role: TeamRole;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresAt: string;
  createdAt: string;
}

export interface MyInviteView extends TeamInviteView {
  teamName: string;
  roleLabelFa: string;
}

export interface TeamCapacity {
  plan: PlanId;
  teamsEnabled: boolean;
  maxMembers: number;
  members: number;
  pendingInvites: number;
}

export interface TeamDetail {
  team: TeamDto;
  role: TeamRole;
  roleLabelFa: string;
  ownerId: string;
  capacity: TeamCapacity;
  members: TeamMemberView[];
  invites: TeamInviteView[];
}

export interface TeamWallet {
  teamId: string;
  walletId: string;
  balance: number;
  reserved: number;
  available: number;
  bySource: Record<string, number>;
  nextExpiry: { tokens: number; expiresAt: string } | null;
  canSpend: boolean;
  canTopUp: boolean;
}

export const LOGO_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type LogoPosition = (typeof LOGO_POSITIONS)[number];

export interface BrandFontRef {
  family: string;
  assetId?: string | null;
}

export interface BrandKitView {
  id: string;
  name: string;
  ownerType: 'user' | 'team';
  teamId: string | null;
  logo: { assetId: string; url: string | null; thumbnailUrl: string | null } | null;
  colors: string[];
  fonts: { heading: (BrandFontRef & { url: string | null }) | null; body: (BrandFontRef & { url: string | null }) | null };
  introTemplateId: string | null;
  outroTemplateId: string | null;
  logoPosition: LogoPosition | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BrandKitBody {
  name: string;
  logoAssetId?: string | null;
  colors: string[];
  fonts: { heading?: BrandFontRef; body?: BrandFontRef };
  introTemplateId?: string | null;
  outroTemplateId?: string | null;
  logoPosition?: LogoPosition | null;
  isDefault?: boolean;
}

export interface ApiKeyView {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  teamId: string;
  createdById: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface CreatedApiKey {
  apiKey: ApiKeyView;
  key: string;
  webhookSecret: string;
  messageFa: string;
}

export function createTeamsApi(client: ApiClient) {
  const t = (id: string) => `/v1/teams/${encodeURIComponent(id)}`;
  return {
    list: () => client.get<ItemsResponse<TeamDto>>('/v1/teams'),
    create: (name: string) => client.post<{ team: TeamDto }>('/v1/teams', { name }),
    detail: (id: string) => client.get<TeamDetail>(t(id)),
    rename: (id: string, name: string) => client.patch<{ team: TeamDto }>(t(id), { name }),
    remove: (id: string) => client.delete<{ ok: true }>(t(id)),
    invite: (id: string, phone: string, role: InvitableRole) =>
      client.post<{ invite: TeamInviteView; token: string; inviteUrl: string; smsSent: boolean }>(`${t(id)}/invites`, { phone, role }),
    revokeInvite: (id: string, inviteId: string) => client.delete<{ ok: true }>(`${t(id)}/invites/${encodeURIComponent(inviteId)}`),
    changeRole: (id: string, userId: string, role: InvitableRole) => client.patch<ItemsResponse<TeamMemberView>>(`${t(id)}/members/${encodeURIComponent(userId)}`, { role }),
    removeMember: (id: string, userId: string) => client.delete<{ ok: true }>(`${t(id)}/members/${encodeURIComponent(userId)}`),
    leave: (id: string) => client.post<{ ok: true }>(`${t(id)}/leave`, {}),
    transferOwnership: (id: string, userId: string) => client.post<ItemsResponse<TeamMemberView>>(`${t(id)}/transfer-ownership`, { userId }),
    wallet: (id: string) => client.get<TeamWallet>(`${t(id)}/wallet`),
    myInvites: () => client.get<ItemsResponse<MyInviteView>>('/v1/teams/invites/mine'),
    acceptInviteToken: (token: string) => client.post<{ team: TeamDto }>('/v1/teams/invites/accept', { token }),
    acceptInvite: (inviteId: string) => client.post<{ team: TeamDto }>(`/v1/teams/invites/${encodeURIComponent(inviteId)}/accept`, {}),
    declineInvite: (inviteId: string) => client.post<{ ok: true }>(`/v1/teams/invites/${encodeURIComponent(inviteId)}/decline`, {}),
  };
}

export function createBrandKitsApi(client: ApiClient) {
  return {
    list: (teamId: string | null) => client.get<ItemsResponse<BrandKitView>>('/v1/brandkits', undefined, { headers: teamHeaders(teamId) }),
    create: (teamId: string | null, body: BrandKitBody) => client.post<{ brandKit: BrandKitView }>('/v1/brandkits', body, { headers: teamHeaders(teamId) }),
    update: (id: string, body: Partial<BrandKitBody>) => client.patch<{ brandKit: BrandKitView }>(`/v1/brandkits/${encodeURIComponent(id)}`, body),
    remove: (id: string) => client.delete<{ ok: true }>(`/v1/brandkits/${encodeURIComponent(id)}`),
  };
}

export function createApiKeysApi(client: ApiClient) {
  return {
    scopes: () => client.get<ItemsResponse<{ scope: ApiKeyScope; labelFa: string; default: boolean }>>('/v1/apikeys/scopes', undefined, { anonymous: true }),
    list: (teamId: string, includeRevoked = false) => client.get<ItemsResponse<ApiKeyView>>('/v1/apikeys', { includeRevoked: includeRevoked ? 'true' : undefined }, { headers: teamHeaders(teamId) }),
    create: (teamId: string, body: { name: string; scopes: ApiKeyScope[]; expiresInDays?: number }) => client.post<CreatedApiKey>('/v1/apikeys', body, { headers: teamHeaders(teamId) }),
    revoke: (teamId: string, id: string) => client.delete<{ ok: true }>(`/v1/apikeys/${encodeURIComponent(id)}`, { headers: teamHeaders(teamId) }),
  };
}
