'use client';

/*
 * Workspace context of the dashboard: personal or a team (business). The selected team id is
 * sent as `X-Team-Id` by the area API helpers; it is remembered per browser.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { TeamDto } from '@tadvingari/shared';
import { useAuth } from '@/lib/auth-context';
import { createAccountApi } from '@/lib/api/account';
import { createAdminApi } from '@/lib/api/admin';
import { createBillingApi } from '@/lib/api/billing';
import { createGrowthApi } from '@/lib/api/growth';
import { createMarketplaceApi } from '@/lib/api/marketplace';
import { createApiKeysApi, createBrandKitsApi, createTeamsApi } from '@/lib/api/teams';
import { createWorkspaceApi } from '@/lib/api/workspace';

export const WORKSPACE_STORAGE_KEY = 'tadv.workspace';

export interface WorkspaceContextValue {
  /** Selected team id, or null for the personal workspace. */
  teamId: string | null;
  team: TeamDto | null;
  teams: TeamDto[];
  setTeamId(teamId: string | null): void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function readStored(): string | null {
  try {
    return localStorage.getItem(WORKSPACE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { teams, status } = useAuth();
  const [teamId, setTeamIdState] = useState<string | null>(null);

  useEffect(() => {
    if (status !== 'authenticated') return;
    const stored = readStored();
    setTeamIdState(stored && teams.some((t) => t.id === stored) ? stored : null);
  }, [teams, status]);

  const setTeamId = useCallback((id: string | null) => {
    setTeamIdState(id);
    try {
      if (id) localStorage.setItem(WORKSPACE_STORAGE_KEY, id);
      else localStorage.removeItem(WORKSPACE_STORAGE_KEY);
    } catch {
      // storage unavailable — selection lasts for this page view
    }
  }, []);

  const value = useMemo<WorkspaceContextValue>(
    () => ({ teamId, team: teams.find((t) => t.id === teamId) ?? null, teams, setTeamId }),
    [teamId, teams, setTeamId],
  );
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) return { teamId: null, team: null, teams: [], setTeamId: () => undefined };
  return ctx;
}

/** Area API helpers bound to the shared client. */
export function useApis() {
  const { client } = useAuth();
  return useMemo(
    () => ({
      billing: createBillingApi(client),
      growth: createGrowthApi(client),
      workspace: createWorkspaceApi(client),
      teams: createTeamsApi(client),
      brandKits: createBrandKitsApi(client),
      apiKeys: createApiKeysApi(client),
      marketplace: createMarketplaceApi(client),
      admin: createAdminApi(client),
      account: createAccountApi(client),
      client,
    }),
    [client],
  );
}

export type Apis = ReturnType<typeof useApis>;
