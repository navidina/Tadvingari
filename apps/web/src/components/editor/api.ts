/*
 * Editor endpoints on top of the shared `ApiClient` (projects, versions, assets, jobs, AI ops,
 * export, templates, music, wallet). Wire types mirror the API route modules.
 */
import type {
  AiJobType,
  AssetDto,
  AssetKind,
  Aspect,
  CreateAssetResponse,
  JobDto,
  JobStatus,
  Language,
  PlanId,
  ProjectDoc,
  ProjectDto,
  ProjectVersionDto,
  Quality,
  TokenOp,
} from '@tadvingari/shared';
import type { ApiClient } from '@/lib/api';
import type { BrandKitView } from '@/lib/api/teams';
import type { PreviewBrandKit } from '@/lib/preview';

export interface ProjectPermissions {
  canEdit: boolean;
  role: string | null;
}

export interface ProjectDetail {
  project: ProjectDto;
  version: ProjectVersionDto | null;
  doc: ProjectDoc;
  permissions: ProjectPermissions;
}

export interface SaveDocResponse {
  project: ProjectDto;
  version: ProjectVersionDto;
  coalesced: boolean;
}

export interface JobDownload {
  url: string;
  expiresAt: string;
  filename: string;
}

/** `JobDto` + labels and the signed download of a finished render. */
export interface JobView extends JobDto {
  typeLabelFa: string;
  statusLabelFa: string;
  download: JobDownload | null;
}

export interface OpEstimate {
  op: TokenOp;
  tokens: number;
  priceRial?: number;
  labelFa?: string;
  unitLabelFa?: string;
  requiresConfirmation: boolean;
  available: number;
  sufficient: boolean;
  seconds?: number | null;
  count?: number | null;
  /** Charged for a generated preview before confirmation (video_gen without a start image); 0 = free. */
  previewTokens?: number;
}

export interface RunOpResponse {
  job: JobView;
  reservedTokens: number;
  estimate: OpEstimate;
}

export interface ExportQuote {
  quality: Quality;
  watermark: boolean;
  tokens: number;
  requiresTokens: boolean;
  allowed: boolean;
  plan: PlanId;
  durationSec: number;
  available: number;
  quota: { limitSec: number; usedSec: number; remainingSec: number; enough: boolean };
  messageFa: string;
}

export interface ExportResponse {
  job: JobView;
  reservedTokens: number;
  watermark: boolean;
  quality: Quality;
}

export interface AssetUrlInfo {
  url: string | null;
  thumbnailUrl: string | null;
  mime: string;
  kind: AssetKind;
  durationSec: number | null;
  width: number | null;
  height: number | null;
}

export interface MusicTrack {
  id: string;
  title: string;
  titleFa: string | null;
  artist: string;
  kind: 'music' | 'sfx';
  mood: string | null;
  moodLabelFa: string | null;
  genre: string | null;
  bpm: number | null;
  durationSec: number | null;
  tags: string[];
  premium: boolean;
  locked: boolean;
  license: string;
  attribution: string | null;
  assetId: string | null;
  previewUrl: string | null;
}

export interface WalletSummary {
  id: string;
  balance: number;
  reserved: number;
  available: number;
}

export interface SpellFixResponse {
  corrections: { index: number; text: string }[];
}

/** Optional workspace (team) of the project; sent as `teamId` so team wallets/permissions apply. */
type Ctx = { teamId?: string | null };
const team = (ctx?: Ctx) => (ctx?.teamId ? { teamId: ctx.teamId } : {});
const teamHeaders = (ctx?: Ctx): Record<string, string> => (ctx?.teamId ? { 'x-team-id': ctx.teamId } : {});

export function createEditorApi(client: ApiClient) {
  return {
    client,
    // ------------------------------------------------------------- projects
    getProject: (id: string) => client.get<ProjectDetail>(`/v1/projects/${id}`),
    createProject: (body: { title?: string; aspect?: Aspect; assetId?: string; templateId?: string; teamId?: string }) => client.post<ProjectDetail>('/v1/projects', body),
    renameProject: (id: string, title: string) => client.patch<{ project: ProjectDto }>(`/v1/projects/${id}`, { title }),
    setThumbnail: (id: string, thumbnailAssetId: string | null) => client.patch<{ project: ProjectDto }>(`/v1/projects/${id}`, { thumbnailAssetId }),
    saveDoc: (id: string, body: { doc: ProjectDoc; baseVersionId: string | null; label?: string; autosave?: boolean }, signal?: AbortSignal) =>
      client.put<SaveDocResponse>(`/v1/projects/${id}/doc`, body, signal ? { signal } : {}),
    saveNamedVersion: (id: string, body: { doc: ProjectDoc; label: string; baseVersionId: string | null }) =>
      client.post<SaveDocResponse>(`/v1/projects/${id}/versions`, { ...body, autosave: false }),
    listVersions: (id: string, cursor?: string) =>
      client.get<{ items: ProjectVersionDto[]; nextCursor: string | null; currentVersionId: string | null }>(`/v1/projects/${id}/versions`, { cursor, limit: 30 }),
    restoreVersion: (id: string, versionId: string, baseVersionId: string | null) =>
      client.post<{ project: ProjectDto; version: ProjectVersionDto; doc: ProjectDoc }>(`/v1/projects/${id}/versions/${versionId}/restore`, { baseVersionId }),
    changeAspect: (id: string, aspect: Aspect, baseVersionId: string | null) =>
      client.post<ProjectDetail & { warnings: string[]; changed: boolean }>(`/v1/projects/${id}/aspect`, { aspect, baseVersionId }),
    exportEstimate: (id: string, quality: Quality, versionId?: string) => client.get<ExportQuote>(`/v1/projects/${id}/export/estimate`, { quality, versionId }),
    startExport: (id: string, body: { quality: Quality; versionId?: string; payWithTokens?: boolean }) => client.post<ExportResponse>(`/v1/projects/${id}/export`, body),
    listExports: (id: string) => client.get<{ items: JobView[]; nextCursor: string | null }>(`/v1/projects/${id}/exports`, { limit: 10 }),

    // ------------------------------------------------------------- assets
    createAsset: (body: { kind: AssetKind; filename: string; mime: string; sizeBytes: number }, ctx?: Ctx) =>
      client.post<CreateAssetResponse>('/v1/assets', { ...body, ...team(ctx) }),
    completeAsset: (id: string) => client.post<{ asset: AssetDto }>(`/v1/assets/${id}/complete`),
    getAsset: (id: string) => client.get<{ asset: AssetDto }>(`/v1/assets/${id}`),
    listAssets: (q: { kind?: AssetKind; cursor?: string } = {}, ctx?: Ctx) =>
      client.get<{ items: AssetDto[]; nextCursor: string | null }>('/v1/assets', { ...q, limit: 40 }, { headers: teamHeaders(ctx) }),
    assetUrls: (ids: string[]) => client.post<{ assets: Record<string, AssetUrlInfo> }>('/v1/assets/urls', { ids }),
    uploadLimits: (ctx?: Ctx) =>
      client.get<{ usedBytes: number; limitBytes: number; maxUploadBytes: number; maxUploadSeconds: number; plan: PlanId }>('/v1/assets/usage', undefined, { headers: teamHeaders(ctx) }),

    // ------------------------------------------------------------- jobs
    getJob: (id: string) => client.get<{ job: JobView }>(`/v1/jobs/${id}`),
    /** Jobs of the workspace in `ctx` (a team project's jobs are only listed with its team). */
    listJobs: (q: { projectId?: string; type?: AiJobType | 'render'; status?: JobStatus }, ctx?: Ctx) =>
      client.get<{ items: JobView[]; nextCursor: string | null }>('/v1/jobs', { ...q, limit: 20 }, { headers: teamHeaders(ctx) }),
    cancelJob: (id: string) => client.post<{ job: JobView }>(`/v1/jobs/${id}/cancel`),
    confirmJob: (id: string) => client.post<{ job: JobView; reservedTokens: number }>(`/v1/jobs/${id}/confirm`),
    streamToken: (id: string) => client.post<{ streamToken: string; expiresAt: string; url: string }>(`/v1/jobs/${id}/stream-token`),
    jobDownload: (id: string) => client.get<JobDownload>(`/v1/jobs/${id}/download`),

    // ------------------------------------------------------------- AI ops
    estimateOp: (op: AiJobType, body: Record<string, unknown>, ctx?: Ctx) => client.post<OpEstimate>(`/v1/ai/${op}/estimate`, { ...body, ...team(ctx) }),
    runOp: (op: AiJobType, body: Record<string, unknown>, ctx?: Ctx) => client.post<RunOpResponse>(`/v1/ai/${op}`, { ...body, ...team(ctx) }),
    spellFix: (body: { words: string[]; context?: string }, ctx?: Ctx) => client.post<SpellFixResponse>('/v1/ai/spellfix', { ...body, ...team(ctx) }),
    /** TTS voices of the configured provider (public endpoint; one `default` per language). */
    listVoices: (language: Language) => client.get<{ voices: VoiceOption[] }>('/v1/ai/voices', { language }),

    // ------------------------------------------------------------- library
    /** `locked` follows the plan of the workspace in `ctx` (the project's team). */
    listMusic: (q: { kind?: 'music' | 'sfx'; q?: string; mood?: string }, ctx?: Ctx) =>
      client.get<{ items: MusicTrack[]; total: number }>('/v1/music', { ...q, limit: 50 }, { headers: teamHeaders(ctx) }),
    wallet: (ctx?: Ctx) => client.get<WalletSummary>('/v1/wallet', undefined, { headers: teamHeaders(ctx) }),

    // ------------------------------------------------------------- brand kit
    /** The project's kit (`doc.brandKitId`), for the WYSIWYG preview. */
    getBrandKit: (id: string) => client.get<{ brandKit: BrandKitView }>(`/v1/brandkits/${encodeURIComponent(id)}`),
  };
}

/**
 * Preview values of a kit, or null when the export would not use it either (the worker ignores a
 * team kit outside its team).
 */
export function toPreviewBrandKit(kit: BrandKitView, projectTeamId: string | null): PreviewBrandKit | null {
  if (kit.teamId && kit.teamId !== projectTeamId) return null;
  return { colors: kit.colors, fonts: kit.fonts, logoAssetId: kit.logo?.assetId ?? null, logoPosition: kit.logoPosition ?? null };
}

export type EditorApi = ReturnType<typeof createEditorApi>;

/** `GET /v1/ai/voices` item. */
export interface VoiceOption {
  id: string;
  nameFa: string;
  language: Language;
  gender: 'female' | 'male' | 'neutral';
  /** The provider's default voice for this language (used when a request names none). */
  default: boolean;
}
