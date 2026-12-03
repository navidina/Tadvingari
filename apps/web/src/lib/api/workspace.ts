/*
 * Dashboard endpoints: projects grid, jobs list (+ SSE stream token), template catalog, AI ops
 * started from the dashboard (director, text/product → video, long → shorts) and uploads.
 */
import type {
  AiJobType,
  Aspect,
  AssetDto,
  CreateAssetResponse,
  JobDto,
  JobStatus,
  Occasion,
  ParamDef,
  ProjectDoc,
  ProjectDto,
  TemplateCategory,
  TemplateKind,
  TokenOp,
} from '@tadvingari/shared';
import type { ApiClient } from '../api';
import { teamHeaders, type CursorPage } from './common';

export interface JobListItem extends JobDto {
  typeLabelFa: string;
  statusLabelFa: string;
  download: { url: string; expiresAt: string; filename: string } | null;
}

export interface TemplateLock {
  locked: boolean;
  reason: 'premium' | 'purchase' | null;
  messageFa: string | null;
}

export interface TemplateSummary {
  id: string;
  kind: TemplateKind;
  category: TemplateCategory;
  occasion: Occasion | null;
  nameFa: string;
  descriptionFa: string;
  tags: string[];
  premium: boolean;
  aspects: Aspect[];
  defaultDurationSec: number;
  previewUrl: string | null;
  source: 'builtin' | 'marketplace';
  priceTokens: number;
  marketplaceId: string | null;
  lock: TemplateLock;
}

export interface TemplateDetail extends TemplateSummary {
  params: ParamDef[];
  defaults: Record<string, string | number | boolean>;
}

export interface TemplateCategoriesResponse {
  categories: { key: TemplateCategory; nameFa: string; count: number }[];
  occasions: { key: Occasion; nameFa: string; active: boolean; count: number }[];
  collections: { key: string; nameFa: string }[];
}

export interface FeaturedResponse {
  jalali: unknown;
  monthNameFa: string;
  season: string;
  occasions: { key: Occasion; nameFa: string; daysLeft: number }[];
  sections: { key: string; titleFa: string; templates: TemplateSummary[] }[];
}

export interface TemplateQuery {
  q?: string;
  kind?: TemplateKind;
  category?: TemplateCategory;
  occasion?: Occasion;
  aspect?: Aspect;
  premium?: boolean;
  limit?: number;
  offset?: number;
}

export interface AiEstimate {
  op: TokenOp;
  tokens: number;
  priceRial?: number;
  labelFa?: string;
  unitLabelFa?: string;
  requiresConfirmation: boolean;
  available: number;
  sufficient: boolean;
}

export interface ProjectDetailLite {
  project: ProjectDto;
}

export function createWorkspaceApi(client: ApiClient) {
  return {
    projects: (teamId: string | null, opts: { q?: string; cursor?: string | null; limit?: number } = {}) =>
      client.get<CursorPage<ProjectDto>>('/v1/projects', { q: opts.q || undefined, cursor: opts.cursor ?? undefined, limit: opts.limit ?? 24 }, { headers: teamHeaders(teamId) }),
    createProject: (teamId: string | null, body: { title?: string; aspect?: Aspect; templateId?: string; assetId?: string }) =>
      client.post<ProjectDetailLite>('/v1/projects', body, { headers: teamHeaders(teamId) }),
    renameProject: (id: string, title: string) => client.patch<{ project: ProjectDto }>(`/v1/projects/${encodeURIComponent(id)}`, { title }),
    duplicateProject: (id: string) => client.post<ProjectDetailLite>(`/v1/projects/${encodeURIComponent(id)}/duplicate`, {}),
    deleteProject: (id: string) => client.delete<{ ok: true }>(`/v1/projects/${encodeURIComponent(id)}`),

    jobs: (teamId: string | null, opts: { status?: JobStatus; limit?: number; cursor?: string | null } = {}) =>
      client.get<CursorPage<JobListItem>>('/v1/jobs', { status: opts.status, limit: opts.limit ?? 20, cursor: opts.cursor ?? undefined }, { headers: teamHeaders(teamId) }),
    job: (id: string) => client.get<{ job: JobListItem }>(`/v1/jobs/${encodeURIComponent(id)}`),
    cancelJob: (id: string) => client.post<{ job: JobListItem }>(`/v1/jobs/${encodeURIComponent(id)}/cancel`, {}),
    confirmJob: (id: string) => client.post<{ job: JobListItem; reservedTokens: number }>(`/v1/jobs/${encodeURIComponent(id)}/confirm`, {}),
    streamToken: (id: string) => client.post<{ streamToken: string; expiresAt: string; url: string }>(`/v1/jobs/${encodeURIComponent(id)}/stream-token`, {}),

    templates: (q: TemplateQuery = {}, teamId: string | null = null) =>
      client.get<{ items: TemplateSummary[]; total: number; nextOffset: number | null }>('/v1/templates', {
        q: q.q || undefined,
        kind: q.kind,
        category: q.category,
        occasion: q.occasion,
        aspect: q.aspect,
        premium: q.premium === undefined ? undefined : String(q.premium),
        limit: q.limit ?? 48,
        offset: q.offset ?? 0,
      }, { headers: teamHeaders(teamId) }),
    templateCategories: () => client.get<TemplateCategoriesResponse>('/v1/templates/categories', undefined, { anonymous: true }),
    featured: () => client.get<FeaturedResponse>('/v1/templates/featured', { perSection: 8 }),
    template: (id: string) => client.get<{ template: TemplateDetail }>(`/v1/templates/${encodeURIComponent(id)}`),
    templateDoc: (id: string, aspect?: Aspect) => client.get<{ doc: ProjectDoc }>(`/v1/templates/${encodeURIComponent(id)}/doc`, { aspect }, { anonymous: true }),

    estimateAi: (teamId: string | null, op: AiJobType, body: Record<string, unknown>) =>
      client.post<AiEstimate>(`/v1/ai/${op}/estimate`, body, { headers: teamHeaders(teamId) }),
    runAi: (teamId: string | null, op: AiJobType, body: Record<string, unknown>) =>
      client.post<{ job: JobListItem; reservedTokens: number }>(`/v1/ai/${op}`, body, { headers: teamHeaders(teamId) }),

    createAsset: (teamId: string | null, body: { kind: AssetDto['kind']; filename: string; mime: string; sizeBytes: number }) =>
      client.post<CreateAssetResponse>('/v1/assets', body, { headers: teamHeaders(teamId) }),
    completeAsset: (id: string) => client.post<{ asset: AssetDto }>(`/v1/assets/${encodeURIComponent(id)}/complete`, {}),
  };
}

export type WorkspaceApi = ReturnType<typeof createWorkspaceApi>;
