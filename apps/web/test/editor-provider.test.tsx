import { act, localStorage, render, wait } from './dom';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyProjectDoc, type ProjectDoc } from '@tadvingari/shared';
import { ApiClient, createMemoryTokenStore } from '@/lib/api';
import { AuthProvider, useAuth, type AuthContextValue } from '@/lib/auth-context';
import { createEditorApi, type EditorApi, type ProjectDetail } from '@/components/editor/api';
import { draftKey } from '@/components/editor/draft';
import { EditorProvider, useEditor, type EditorContextValue } from '@/components/editor/editor-context';
import { ToastProvider } from '@/components/editor/ui';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const userDto = (plan: string) => ({ id: 'u1', phone: '09121234567', name: null, email: null, role: 'user', plan, avatarUrl: null, referralCode: null, createdAt: '2026-01-01T00:00:00Z' });
const teamDto = { id: 'team-1', name: 'تیم', plan: 'business', role: 'editor', memberCount: 2, createdAt: '2026-01-01T00:00:00Z' };
const brandKitView = {
  id: 'kit-1',
  name: 'برند',
  ownerType: 'team',
  teamId: 'team-1',
  logo: { assetId: 'logo-1', url: 'http://api.test/logo.png', thumbnailUrl: null },
  colors: ['#ff0055'],
  fonts: { heading: { family: 'Sahel', url: null }, body: null },
  introTemplateId: null,
  outroTemplateId: null,
  logoPosition: 'top-right',
  isDefault: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

interface Server {
  revoked: boolean;
  plan: string;
  calls: { url: URL; method: string; headers: Record<string, string>; body: unknown }[];
}

function setup(opts: { teamId?: string | null; brandKitId?: string | null; plan?: string } = {}) {
  const server: Server = { revoked: false, plan: opts.plan ?? 'free', calls: [] };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    server.calls.push({ url, method, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body });
    const p = url.pathname;
    if (p === '/v1/auth/refresh') return json(401, { error: { code: 'TOKEN_INVALID', message: 'revoked', messageFa: 'نامعتبر' } });
    if (server.revoked) return json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired', messageFa: 'منقضی' } });
    if (p === '/v1/users/me') return json(200, { user: userDto(server.plan), teams: [teamDto] });
    if (p === '/v1/assets' || p === '/v1/jobs') return json(200, { items: [], nextCursor: null });
    if (p === '/v1/assets/urls') return json(200, { assets: {} });
    if (p === '/v1/wallet') return json(200, { id: 'w', balance: 0, reserved: 0, available: 0 });
    if (p.startsWith('/v1/brandkits/')) return json(200, { brandKit: brandKitView });
    if (p.endsWith('/doc') && method === 'PUT') return json(503, { error: { code: 'INTERNAL', message: 'down', messageFa: 'خطا' } });
    return json(404, { error: { code: 'NOT_FOUND', message: 'nf', messageFa: 'پیدا نشد' } });
  }) as unknown as typeof fetch;
  const tokens = createMemoryTokenStore({ accessToken: 'acc', refreshToken: 'ref', expiresAt: 0 });
  const client = new ApiClient({ baseUrl: 'http://api.test', fetch: fetchImpl, tokenStore: tokens, locks: null });
  const api: EditorApi = createEditorApi(client);
  const doc: ProjectDoc = { ...emptyProjectDoc('9:16'), duration: 5, brandKitId: opts.brandKitId ?? null };
  const detail: ProjectDetail = {
    project: { id: 'p1', title: 'پروژه', aspect: '9:16', ownerType: opts.teamId ? 'team' : 'user', teamId: opts.teamId ?? null, currentVersionId: 'v1', thumbnailUrl: null, durationSec: 5, createdAt: '', updatedAt: '' },
    version: { id: 'v1', projectId: 'p1', label: null, autosave: true, createdBy: 'u1', createdAt: '' },
    doc,
    permissions: { canEdit: true, role: 'owner' },
  };
  const lastBody = (path: string) => server.calls.filter((c) => c.url.pathname === path).at(-1)?.body;
  return { server, client, tokens, api, detail, lastBody };
}

async function mount(s: ReturnType<typeof setup>) {
  const ref: { editor: EditorContextValue | null; auth: AuthContextValue | null } = { editor: null, auth: null };
  function EditorProbe() {
    ref.editor = useEditor();
    return null;
  }
  function Gate() {
    const auth = useAuth();
    ref.auth = auth;
    // Like AuthGate: the editor exists only while signed in.
    return auth.status === 'authenticated' ? (
      <EditorProvider detail={s.detail} api={s.api}>
        <EditorProbe />
      </EditorProvider>
    ) : null;
  }
  const view = await render(
    <AuthProvider client={s.client}>
      <ToastProvider>
        <Gate />
      </ToastProvider>
    </AuthProvider>,
  );
  await wait(20);
  return { ref, view };
}

describe('EditorProvider', () => {
  afterEach(() => localStorage.clear());

  it('keeps unsaved edits locally when the session ends, and restores them on reopen', async () => {
    const s = setup();
    const { ref, view } = await mount(s);
    expect(ref.auth!.status).toBe('authenticated');
    const edited: ProjectDoc = { ...s.detail.doc, duration: 9 };
    await act(async () => ref.editor!.apply(edited, 'ویرایش'));

    // Refresh token revoked elsewhere: the next request's refresh fails.
    s.server.revoked = true;
    await act(async () => {
      await s.client.get('/v1/wallet').catch(() => undefined);
    });
    expect(ref.auth!.status).toBe('anonymous');
    const stored = JSON.parse(localStorage.getItem(draftKey('p1'))!);
    expect(stored).toMatchObject({ projectId: 'p1', baseVersionId: 'v1', doc: { duration: 9 } });
    await view.unmount();

    // Signed in again, project reopened on the same version: the edits come back (undoable).
    const again = setup();
    const second = await mount(again);
    expect(second.ref.editor!.doc.duration).toBe(9);
    expect(second.ref.editor!.canUndo).toBe(true);
    expect(localStorage.getItem(draftKey('p1'))).toBeNull();
    await second.view.unmount();
  });

  it('team project: team plan, team job resume and the brand kit in the preview', async () => {
    const s = setup({ teamId: 'team-1', brandKitId: 'kit-1', plan: 'free' });
    const { ref, view } = await mount(s);
    const editor = ref.editor!;
    // Free member of a business team: no watermark, premium unlocked.
    expect(editor.plan).toBe('business');
    expect(editor.watermark).toBe(false);
    // Running jobs are looked up in the team's context.
    const jobCalls = s.server.calls.filter((c) => c.url.pathname === '/v1/jobs');
    expect(jobCalls.length).toBe(3);
    for (const c of jobCalls) expect(c.headers['x-team-id']).toBe('team-1');
    // The kit is fetched and handed to the preview; its logo URL is requested.
    expect(editor.brandKit).toEqual({ colors: ['#ff0055'], fonts: brandKitView.fonts, logoAssetId: 'logo-1', logoPosition: 'top-right' });
    const urlCalls = () => s.server.calls.filter((c) => c.url.pathname === '/v1/assets/urls');
    expect(JSON.parse(String(s.lastBody('/v1/assets/urls')))).toEqual({ ids: ['logo-1'] });
    // The fake server has no URL for it (e.g. a deleted logo): asked once, not in a loop.
    await wait(50);
    expect(urlCalls()).toHaveLength(1);
    await view.unmount();
  });
});

