import { describe, expect, it, vi } from 'vitest';
import type { PlanId, TeamDto, UserDto } from '@tadvingari/shared';
import { ApiClient, createMemoryTokenStore } from '@/lib/api';
import { createEditorApi, type JobView } from '@/components/editor/api';
import { editorPlan } from '@/components/editor/plan';
import { listResumableJobs } from '@/components/editor/jobs';

function setup(items: (url: URL) => unknown[] = () => []) {
  const calls: { url: URL; headers: Record<string, string> }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    return new Response(JSON.stringify({ items: items(url), nextCursor: null, total: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  const client = new ApiClient({ baseUrl: 'http://api.test', fetch: fetchImpl, tokenStore: createMemoryTokenStore({ accessToken: 'a', refreshToken: 'r', expiresAt: 0 }) });
  return { api: createEditorApi(client), calls };
}

describe('resuming jobs of a team project', () => {
  it('lists running jobs in the project workspace (X-Team-Id) so team jobs are found', async () => {
    const job = { id: 'job-1', type: 'transcribe', status: 'running', tokensReserved: 3 } as unknown as JobView;
    const { api, calls } = setup((url) => (url.searchParams.get('status') === 'running' ? [job] : []));
    const jobs = await listResumableJobs(api, 'p1', 'team-1');
    expect(jobs).toEqual([job]);
    expect(calls).toHaveLength(3);
    for (const c of calls) {
      expect(c.url.pathname).toBe('/v1/jobs');
      expect(c.url.searchParams.get('projectId')).toBe('p1');
      expect(c.headers['x-team-id']).toBe('team-1');
    }
    expect(calls.map((c) => c.url.searchParams.get('status'))).toEqual(['running', 'queued', 'awaiting_confirmation']);
  });

  it('sends no team header for a personal project and survives a failing status query', async () => {
    const { api, calls } = setup();
    vi.spyOn(api, 'listJobs').mockRejectedValueOnce(new Error('boom'));
    await expect(listResumableJobs(api, 'p1', null)).resolves.toEqual([]);
    for (const c of calls) expect(c.headers['x-team-id']).toBeUndefined();
  });
});

describe('music library in a team project', () => {
  it('asks for the locks of the project workspace', async () => {
    const { api, calls } = setup();
    await api.listMusic({ kind: 'music' }, { teamId: 'team-1' });
    expect(calls[0]!.headers['x-team-id']).toBe('team-1');
    await api.listMusic({ kind: 'music' });
    expect(calls[1]!.headers['x-team-id']).toBeUndefined();
  });
});

describe('editorPlan', () => {
  const user = (plan: PlanId) => ({ plan }) as UserDto;
  const team = (id: string, plan: PlanId) => ({ id, plan }) as TeamDto;

  it('uses the plan of the project workspace, not the personal plan', () => {
    // A free member editing a business team's project: premium unlocked, no preview watermark.
    expect(editorPlan(user('free'), [team('t1', 'business')], 't1')).toBe('business');
    // A Pro user in a free team's project: the team's export rules apply.
    expect(editorPlan(user('pro'), [team('t1', 'free')], 't1')).toBe('free');
  });

  it('uses the personal plan for personal projects, free when unknown', () => {
    expect(editorPlan(user('pro'), [team('t1', 'business')], null)).toBe('pro');
    expect(editorPlan(null, [], null)).toBe('free');
    expect(editorPlan(user('pro'), [], 'unknown-team')).toBe('free');
  });
});
