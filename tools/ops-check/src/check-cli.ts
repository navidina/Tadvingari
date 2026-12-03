/*
 * `pnpm --filter @tadvingari/ops-check check` — static deploy + licence checks (exit 1 on problems).
 * Also runs `docker compose config -q` with placeholder secrets when the docker CLI is installed.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkCompose, checkDockerfiles, checkK8s, dockerComposeConfig, loadManifests, REPO_ROOT } from './deploy-check';
import { checkLicenses } from './license-check';

export const PLACEHOLDER_ENV: Record<string, string> = {
  POSTGRES_PASSWORD: 'placeholder',
  JWT_SECRET: 'placeholder-placeholder-placeholder-0000',
  S3_ACCESS_KEY_ID: 'placeholder',
  S3_SECRET_ACCESS_KEY: 'placeholder',
  PUBLIC_BASE_URL: 'https://api.example.ir',
  WEB_BASE_URL: 'https://app.example.ir',
};

export function runAllChecks(root = REPO_ROOT): { problems: string[]; notes: string[] } {
  const deploy = path.join(root, 'deploy');
  const k8sDir = path.join(deploy, 'k8s');
  const problems: string[] = [];
  const notes: string[] = [];
  const composeFile = path.join(deploy, 'docker-compose.yml');
  problems.push(...checkCompose(readFileSync(composeFile, 'utf8'), root));
  problems.push(...checkK8s(loadManifests(k8sDir), { kustomization: readFileSync(path.join(k8sDir, 'kustomization.yaml'), 'utf8') }));
  problems.push(...checkDockerfiles(path.join(deploy, 'docker')));
  problems.push(...checkLicenses(root));
  const dc = dockerComposeConfig(composeFile, PLACEHOLDER_ENV);
  if (dc === null) notes.push('docker CLI not found: skipped `docker compose config`');
  else if (!dc.ok) problems.push(`docker compose config failed: ${dc.output.trim()}`);
  else notes.push('docker compose config: OK');
  return { problems, notes };
}

function isMain(): boolean {
  return process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
}

if (isMain()) {
  const { problems, notes } = runAllChecks();
  for (const n of notes) console.log(`note: ${n}`);
  for (const p of problems) console.error(`problem: ${p}`);
  console.log(problems.length === 0 ? 'ops-check: all deploy and licence checks passed' : `ops-check: ${problems.length} problem(s)`);
  process.exit(problems.length === 0 ? 0 : 1);
}
