/* Profile, sessions and account deletion (`/v1/users/me`, `/v1/auth/sessions`). */
import type { InvoiceBuyer, MeResponse, UpdateMeBody, UserDto } from '@tadvingari/shared';
import type { ApiClient } from '../api';
import type { ItemsResponse } from './common';

export interface MeExtended extends MeResponse {
  legalInfo: InvoiceBuyer | null;
  deletionRequestedAt: string | null;
  deletionScheduledFor: string | null;
}

export interface SessionInfo {
  id: string;
  userAgent: string | null;
  ip: string | null;
  lastUsedAt: string;
  expiresAt?: string;
  current: boolean;
}

/** Opt-in donation of caption corrections (privacy policy §3.4). */
export interface DataConsent {
  captionCorrections: boolean;
  grantedAt: string | null;
}

export function createAccountApi(client: ApiClient) {
  return {
    me: () => client.get<MeExtended>('/v1/users/me'),
    updateMe: (body: UpdateMeBody) => client.patch<{ user: UserDto }>('/v1/users/me', body),
    sessions: () => client.get<ItemsResponse<SessionInfo>>('/v1/auth/sessions'),
    revokeSession: (id: string) => client.delete<{ ok: true }>(`/v1/auth/sessions/${encodeURIComponent(id)}`),
    logoutAll: () => client.post<{ ok: true; revoked: number }>('/v1/auth/logout-all', {}),
    requestDeletion: (reason?: string) =>
      client.post<{ deletionRequestedAt: string; deletionScheduledFor: string; messageFa: string }>('/v1/users/me/deletion-request', reason ? { reason } : {}),
    cancelDeletion: () => client.delete<{ ok: true }>('/v1/users/me/deletion-request'),
    dataConsent: () => client.get<DataConsent>('/v1/users/me/data-consent'),
    setDataConsent: (captionCorrections: boolean) =>
      client.put<DataConsent & { erasedTranscripts: number; messageFa: string }>('/v1/users/me/data-consent', { captionCorrections }),
  };
}

/** Short Persian label for a session's user agent ("کروم روی اندروید"). */
export function describeUserAgent(ua: string | null): string {
  if (!ua) return 'دستگاه ناشناس';
  const s = ua.toLowerCase();
  const browser = s.includes('edg/') ? 'اج' : s.includes('firefox') ? 'فایرفاکس' : s.includes('chrome') || s.includes('crios') ? 'کروم' : s.includes('safari') ? 'سافاری' : 'مرورگر';
  const os = s.includes('android') ? 'اندروید' : s.includes('iphone') || s.includes('ipad') ? 'iOS' : s.includes('windows') ? 'ویندوز' : s.includes('mac os') ? 'مک' : s.includes('linux') ? 'لینوکس' : null;
  return os ? `${browser} روی ${os}` : browser;
}
