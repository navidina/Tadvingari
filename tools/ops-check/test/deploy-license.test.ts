import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { PLACEHOLDER_ENV, runAllChecks } from '../src/check-cli';
import {
  checkCompose,
  checkDockerfiles,
  checkK8s,
  dockerComposeConfig,
  knownEnvNames,
  loadManifests,
  REPO_ROOT,
  type Manifest,
} from '../src/deploy-check';
import { checkLicenses, findInstalledPackage } from '../src/license-check';

const K8S = path.join(REPO_ROOT, 'deploy', 'k8s');
const COMPOSE = path.join(REPO_ROOT, 'deploy', 'docker-compose.yml');
const clone = <T>(v: T): T => structuredClone(v);
const find = (ms: Manifest[], kind: string, name: string) => ms.find((m) => m.doc.kind === kind && m.doc.metadata?.name === name)!;

describe('kubernetes manifests', () => {
  const manifests = loadManifests(K8S);
  const kustomization = readFileSync(path.join(K8S, 'kustomization.yaml'), 'utf8');

  it('parse and pass all structural checks', () => {
    expect(manifests.length).toBeGreaterThan(15);
    expect(checkK8s(manifests, { kustomization })).toEqual([]);
  });

  it('scale render workers on queue load with a Tehran cron baseline and scale-to-zero', () => {
    const so = find(manifests, 'ScaledObject', 'worker-render').doc as any;
    expect(so.spec.scaleTargetRef.name).toBe('worker-render');
    expect(so.spec.minReplicaCount).toBe(0);
    const types = so.spec.triggers.map((t: any) => t.type).sort();
    expect(types).toEqual(['cron', 'metrics-api']);
    const api = so.spec.triggers.find((t: any) => t.type === 'metrics-api');
    expect(api.metadata.valueLocation).toBe('render.load');
    expect(api.metadata.url).toBe('http://metrics-exporter.tadvingari.svc.cluster.local:9464/scale');
    const cron = so.spec.triggers.find((t: any) => t.type === 'cron');
    expect(cron.metadata.timezone).toBe('Asia/Tehran');
    expect(so.spec.fallback.replicas).toBeGreaterThan(0);
  });

  it('detects broken wiring', () => {
    const broken = clone(manifests);
    (find(broken, 'Deployment', 'worker-render').doc.spec as any).replicas = 3;
    (find(broken, 'ScaledObject', 'worker-ai').doc.spec as any).scaleTargetRef.name = 'worker-gpu';
    const so = find(broken, 'ScaledObject', 'worker-render').doc.spec as any;
    so.minReplicaCount = 1;
    so.triggers = so.triggers.filter((t: any) => t.type !== 'cron');
    so.triggers[0].metadata.url = 'http://metrics-exporter.tadvingari.svc.cluster.local:9999/scale';
    (find(broken, 'Deployment', 'api').doc.spec as any).template.metadata.labels['app.kubernetes.io/name'] = 'apix';
    (find(broken, 'ConfigMap', 'tadvingari-config').doc.data as any).REDIS_ULR = 'typo';
    const web = (find(broken, 'Deployment', 'web').doc.spec as any).template.spec.containers[0];
    web.image = 'registry.example.ir/tadvingari/web:latest';
    const problems = checkK8s(broken).join('\n');
    expect(problems).toMatch(/worker-render sets spec.replicas/);
    expect(problems).toMatch(/targets missing Deployment worker-gpu/);
    expect(problems).toMatch(/minReplicaCount: 0/);
    expect(problems).toMatch(/no cron trigger/);
    expect(problems).toMatch(/port 9999 is not exposed/);
    expect(problems).toMatch(/Deployment\/api selector/);
    expect(problems).toMatch(/unknown env var REDIS_ULR/);
    expect(problems).toMatch(/:latest tag/);
  });

  it('detects a queue mismatch between ScaledObject and worker', () => {
    const broken = clone(manifests);
    const env = (find(broken, 'Deployment', 'worker-ai').doc.spec as any).template.spec.containers[0].env;
    env.find((e: any) => e.name === 'WORKER_QUEUES').value = 'render';
    expect(checkK8s(broken).join('\n')).toMatch(/scales on ai but worker-ai consumes WORKER_QUEUES=render/);
  });

  it('kustomization lists every manifest except the migrate job and the secret template', () => {
    const k = parseYaml(kustomization) as { resources: string[] };
    expect(k.resources).not.toContain('secrets.example.yaml');
    expect(k.resources).not.toContain('migrate-job.yaml');
    expect(checkK8s(manifests, { kustomization: 'resources: [api.yaml, gone.yaml]' }).join('\n')).toMatch(/lists missing gone.yaml/);
  });
});

describe('docker compose', () => {
  const text = readFileSync(COMPOSE, 'utf8');

  it('passes static checks and uses only known env vars', () => {
    expect(checkCompose(text)).toEqual([]);
    expect(knownEnvNames().has('HYPERFRAMES_BROWSER_PATH')).toBe(true);
  });

  it('detects missing services, wrong queues and a typo env var', () => {
    const broken = text
      .replace('WORKER_QUEUES: render', 'WORKER_QUEUES: ai')
      .replace('  REDIS_URL: redis://redis:6379', '  REDIS_URI: redis://redis:6379')
      .replace(/\n  stt-whisper:\n/, '\n  stt-whisper-old:\n');
    const problems = checkCompose(broken).join('\n');
    expect(problems).toMatch(/worker-render must set WORKER_QUEUES=render/);
    expect(problems).toMatch(/unknown env var REDIS_URI/);
    expect(problems).toMatch(/missing service stt-whisper/);
  });

  it('`docker compose config` accepts the file with secrets and refuses it without', () => {
    const ok = dockerComposeConfig(COMPOSE, PLACEHOLDER_ENV);
    if (ok === null) return; // docker CLI not installed: static checks above still ran
    expect(ok.output).toBe('');
    expect(ok.ok).toBe(true);
    const missing = { ...PLACEHOLDER_ENV, JWT_SECRET: '' };
    const bad = dockerComposeConfig(COMPOSE, missing)!;
    expect(bad.ok).toBe(false);
    expect(bad.output).toMatch(/JWT_SECRET/);
  });
});

describe('dockerfiles', () => {
  it('ship NOTICE, pin bases, keep telemetry off and install the render toolchain', () => {
    expect(checkDockerfiles(path.join(REPO_ROOT, 'deploy', 'docker'))).toEqual([]);
  });
});

describe('licences', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'opscheck-lic-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('third_party and NOTICE match the installed packages', () => {
    expect(findInstalledPackage('@hyperframes/core')).not.toBeNull();
    expect(checkLicenses()).toEqual([]);
  });

  it('flags a drifted licence, a stale NOTICE and a bundled commercial font', () => {
    // A fake repo root that reuses the real node_modules but has edited licence files.
    cpSync(path.join(REPO_ROOT, 'third_party'), path.join(tmp, 'third_party'), { recursive: true });
    writeFileSync(path.join(tmp, 'third_party', 'hyperframes', 'LICENSE'), 'MIT License\n');
    writeFileSync(path.join(tmp, 'NOTICE'), readFileSync(path.join(REPO_ROOT, 'NOTICE'), 'utf8').replace(/HyperFrames \d+\.\d+\.\d+/, 'HyperFrames 0.0.1'));
    cpSync(path.join(REPO_ROOT, 'node_modules', '.pnpm'), path.join(tmp, 'node_modules', '.pnpm'), {
      recursive: true,
      filter: (src) => !src.includes(`${path.sep}node_modules${path.sep}.pnpm${path.sep}`) || /\.pnpm[\\/](@hyperframes\+core|hyperframes|vazirmatn|sahel-font|samim-font|shabnam-font|gsap)@/.test(src),
      verbatimSymlinks: true,
    });
    const fontDir = path.join(tmp, 'packages', 'composer', 'assets');
    cpSync(path.join(REPO_ROOT, 'third_party', 'hyperframes', 'NOTICE'), path.join(fontDir, 'IRANYekanX-Bold.woff2'), { recursive: true });
    const problems = checkLicenses(tmp).join('\n');
    expect(problems).toMatch(/LICENSE differs/);
    expect(problems).toMatch(/HyperFrames version 0\.10\.10/);
    expect(problems).toMatch(/commercial font file must not be bundled: packages\/composer\/assets\/IRANYekanX-Bold.woff2/);
  });
});

describe('runAllChecks', () => {
  it('reports no problems for the repository', () => {
    const { problems } = runAllChecks();
    expect(problems).toEqual([]);
  });
});
