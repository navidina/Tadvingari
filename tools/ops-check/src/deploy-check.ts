/*
 * Static checks for deploy/ (compose + Kubernetes manifests) and third_party/ licence files.
 *
 * They catch the mistakes that only show up at deploy time: a ScaledObject pointing at a missing
 * Deployment, a worker Deployment with hard-coded replicas fighting KEDA, a selector that does not
 * match its pod labels, an env var name that the app does not read (typo), a licence file that
 * drifted from the installed package. `pnpm --filter @tadvingari/ops-check check` runs them all.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { envSchema } from '@tadvingari/shared';
import { parseAllDocuments, parse as parseYaml } from 'yaml';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const NAMESPACE = 'tadvingari';

/** Env vars read by something other than packages/shared envSchema (images, exporter, services). */
export const EXTRA_ENV = new Set([
  // tools/metrics-exporter
  'METRICS_PORT',
  'METRICS_DB_CACHE_SEC',
  'METRICS_DISABLE_DB',
  'RENDER_NODE_RIAL_PER_HOUR',
  'RENDER_SLOTS_PER_NODE',
  // packages/renderer ffmpeg helpers, HyperFrames container detection
  'FFMPEG_PATH',
  'FFPROBE_PATH',
  'CONTAINER',
  // Next.js standalone server
  'PORT',
  'HOSTNAME',
  'NEXT_TELEMETRY_DISABLED',
  // services/stt-whisper
  'WHISPER_MODEL',
  'WHISPER_DEVICE',
  'WHISPER_COMPUTE_TYPE',
  // services/tts-piper
  'PIPER_VOICES_DIR',
  'PIPER_PRELOAD',
  // Node runtime
  'NODE_OPTIONS',
]);

/**
 * Manifests kustomization.yaml deliberately leaves out: the secrets template, the migration Job
 * (applied before each rollout) and opt-in components (self-hosted TTS, enabled with TTS_PROVIDER=http).
 */
export const UNLISTED_MANIFESTS = new Set(['secrets.example.yaml', 'migrate-job.yaml', 'tts-piper.yaml']);

export function knownEnvNames(): Set<string> {
  return new Set([...Object.keys(envSchema.shape), ...EXTRA_ENV]);
}

export interface Manifest {
  file: string;
  doc: K8sObject;
}

/** Loose structural type for the parts of Kubernetes objects the checks read. */
export interface K8sObject {
  apiVersion?: string;
  kind?: string;
  metadata?: { name?: string; namespace?: string; labels?: Record<string, string> };
  spec?: Record<string, unknown>;
  data?: Record<string, unknown>;
  stringData?: Record<string, unknown>;
  [k: string]: unknown;
}

const CLUSTER_SCOPED = new Set(['Namespace', 'ClusterRole', 'ClusterRoleBinding', 'StorageClass']);

/** Parse every *.yaml file of a directory (multi-document aware). Throws on YAML syntax errors. */
export function loadManifests(dir: string): Manifest[] {
  const out: Manifest[] = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.yaml') || f.endsWith('.yml')).sort()) {
    if (name === 'kustomization.yaml') continue;
    const file = path.join(dir, name);
    for (const d of parseAllDocuments(readFileSync(file, 'utf8'))) {
      if (d.errors.length) throw new Error(`${name}: ${d.errors[0]!.message}`);
      const doc = d.toJS() as K8sObject | null;
      if (doc) out.push({ file: name, doc });
    }
  }
  return out;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function at(v: unknown, ...keys: string[]): unknown {
  let cur = v;
  for (const k of keys) cur = obj(cur)[k];
  return cur;
}

interface PodSpecRef {
  owner: Manifest;
  podSpec: Record<string, unknown>;
}

function podSpecs(manifests: Manifest[]): PodSpecRef[] {
  const out: PodSpecRef[] = [];
  for (const m of manifests) {
    const kind = m.doc.kind;
    if (kind === 'Deployment' || kind === 'StatefulSet' || kind === 'Job') out.push({ owner: m, podSpec: obj(at(m.doc, 'spec', 'template', 'spec')) });
    if (kind === 'CronJob') out.push({ owner: m, podSpec: obj(at(m.doc, 'spec', 'jobTemplate', 'spec', 'template', 'spec')) });
  }
  return out;
}

const id = (m: Manifest) => `${m.file}: ${m.doc.kind}/${m.doc.metadata?.name ?? '?'}`;

/** Structural checks across all manifests. Returns human-readable problems (empty = OK). */
export function checkK8s(manifests: Manifest[], opts: { kustomization?: string; secretTemplate?: boolean } = {}): string[] {
  const problems: string[] = [];
  const byKind = (kind: string) => manifests.filter((m) => m.doc.kind === kind);
  const names = (kind: string) => new Set(byKind(kind).map((m) => m.doc.metadata?.name));
  const known = knownEnvNames();

  for (const m of manifests) {
    if (!m.doc.apiVersion || !m.doc.kind || !m.doc.metadata?.name) problems.push(`${m.file}: object without apiVersion/kind/metadata.name`);
    if (m.doc.kind && !CLUSTER_SCOPED.has(m.doc.kind) && m.doc.metadata?.namespace !== NAMESPACE) {
      problems.push(`${id(m)} must be in namespace ${NAMESPACE}`);
    }
  }

  // Workload selectors must match their pod template labels.
  for (const m of [...byKind('Deployment'), ...byKind('StatefulSet')]) {
    const sel = obj(at(m.doc, 'spec', 'selector', 'matchLabels'));
    const labels = obj(at(m.doc, 'spec', 'template', 'metadata', 'labels'));
    if (Object.keys(sel).length === 0) problems.push(`${id(m)} has no selector.matchLabels`);
    for (const [k, v] of Object.entries(sel)) if (labels[k] !== v) problems.push(`${id(m)} selector ${k}=${String(v)} does not match the pod labels`);
  }

  // Services must select an existing workload's pods and target a declared port.
  const workloadLabels = [...byKind('Deployment'), ...byKind('StatefulSet')].map((m) => ({
    labels: obj(at(m.doc, 'spec', 'template', 'metadata', 'labels')),
    ports: arr(at(m.doc, 'spec', 'template', 'spec', 'containers')).flatMap((c) => arr(obj(c).ports).map((p) => obj(p))),
  }));
  for (const s of byKind('Service')) {
    const sel = obj(at(s.doc, 'spec', 'selector'));
    const target = workloadLabels.find((w) => Object.entries(sel).every(([k, v]) => w.labels[k] === v));
    if (!target) {
      problems.push(`${id(s)} selects no workload`);
      continue;
    }
    for (const p of arr(at(s.doc, 'spec', 'ports')).map(obj)) {
      const tp = p.targetPort;
      const ok = typeof tp === 'number' ? target.ports.some((cp) => cp.containerPort === tp) : target.ports.some((cp) => cp.name === tp);
      if (!ok) problems.push(`${id(s)} targetPort ${String(tp)} is not a container port of the selected pods`);
    }
  }

  // Pod specs: images, env names, referenced ConfigMaps/Secrets/PVCs.
  const configMaps = names('ConfigMap');
  const secrets = new Set([...names('Secret')]);
  const pvcs = new Set([
    ...names('PersistentVolumeClaim'),
    ...byKind('StatefulSet').flatMap((m) => arr(at(m.doc, 'spec', 'volumeClaimTemplates')).map((t) => String(at(t, 'metadata', 'name')))),
  ]);
  for (const { owner, podSpec } of podSpecs(manifests)) {
    const containers = [...arr(podSpec.containers), ...arr(podSpec.initContainers)].map(obj);
    if (containers.length === 0) problems.push(`${id(owner)} has no containers`);
    const claimTemplates = owner.doc.kind === 'StatefulSet' ? arr(at(owner.doc, 'spec', 'volumeClaimTemplates')).map((t) => String(at(t, 'metadata', 'name'))) : [];
    const volumes = new Set([...arr(podSpec.volumes).map((v) => String(obj(v).name)), ...claimTemplates]);
    for (const v of arr(podSpec.volumes).map(obj)) {
      const claim = at(v, 'persistentVolumeClaim', 'claimName');
      if (typeof claim === 'string' && !pvcs.has(claim)) problems.push(`${id(owner)} mounts missing PVC ${claim}`);
    }
    for (const c of containers) {
      if (typeof c.image !== 'string' || c.image.length === 0) problems.push(`${id(owner)} container ${String(c.name)} has no image`);
      else if (/:latest$/.test(c.image)) problems.push(`${id(owner)} container ${String(c.name)} uses a :latest tag`);
      for (const e of arr(c.env).map(obj)) {
        const name = String(e.name);
        const isOurImage = typeof c.image === 'string' && c.image.includes('/tadvingari/');
        if (isOurImage && !known.has(name)) problems.push(`${id(owner)} sets unknown env var ${name}`);
        const cm = at(e, 'valueFrom', 'configMapKeyRef', 'name');
        const sec = at(e, 'valueFrom', 'secretKeyRef', 'name');
        if (typeof cm === 'string' && !configMaps.has(cm)) problems.push(`${id(owner)} references missing ConfigMap ${cm}`);
        if (typeof sec === 'string' && !secrets.has(sec) && !opts.secretTemplate) problems.push(`${id(owner)} references missing Secret ${sec}`);
      }
      for (const ef of arr(c.envFrom).map(obj)) {
        const cm = at(ef, 'configMapRef', 'name');
        const sec = at(ef, 'secretRef', 'name');
        if (typeof cm === 'string' && !configMaps.has(cm)) problems.push(`${id(owner)} references missing ConfigMap ${cm}`);
        if (typeof sec === 'string' && !secrets.has(sec)) problems.push(`${id(owner)} references missing Secret ${sec}`);
      }
      for (const vm of arr(c.volumeMounts).map(obj)) {
        if (!volumes.has(String(vm.name))) problems.push(`${id(owner)} mounts undeclared volume ${String(vm.name)}`);
      }
    }
  }

  // ConfigMap/Secret keys must be env vars the app actually reads.
  for (const m of [...byKind('ConfigMap'), ...byKind('Secret')]) {
    for (const key of Object.keys({ ...obj(m.doc.data), ...obj(m.doc.stringData) })) {
      if (!known.has(key)) problems.push(`${id(m)} defines unknown env var ${key}`);
    }
  }

  // KEDA: targets exist, KEDA owns replicas, scale-to-zero + Tehran cron + queue-load trigger.
  const deployments = new Map(byKind('Deployment').map((m) => [m.doc.metadata?.name, m]));
  const services = new Map(byKind('Service').map((m) => [m.doc.metadata?.name, m]));
  for (const so of byKind('ScaledObject')) {
    const target = String(at(so.doc, 'spec', 'scaleTargetRef', 'name'));
    const dep = deployments.get(target);
    if (!dep) problems.push(`${id(so)} targets missing Deployment ${target}`);
    else if (at(dep.doc, 'spec', 'replicas') !== undefined) problems.push(`${id(dep)} sets spec.replicas although KEDA scales it`);
    if (at(so.doc, 'spec', 'minReplicaCount') !== 0) problems.push(`${id(so)} must allow scale to zero (minReplicaCount: 0)`);
    const triggers = arr(at(so.doc, 'spec', 'triggers')).map(obj);
    const cron = triggers.find((t) => t.type === 'cron');
    if (!cron) problems.push(`${id(so)} has no cron trigger`);
    else if (at(cron, 'metadata', 'timezone') !== 'Asia/Tehran') problems.push(`${id(so)} cron trigger must use timezone Asia/Tehran`);
    const load = triggers.find((t) => t.type === 'metrics-api' || t.type === 'prometheus');
    if (!load) problems.push(`${id(so)} has no queue-length trigger`);
    if (load?.type === 'metrics-api') {
      const url = String(at(load, 'metadata', 'url'));
      const m = /^http:\/\/([a-z0-9-]+)\.([a-z0-9-]+)\.svc(?:\.cluster\.local)?:(\d+)\/scale$/.exec(url);
      if (!m) problems.push(`${id(so)} metrics-api url ${url} is not an in-cluster /scale URL`);
      else {
        const svc = services.get(m[1]);
        if (!svc || m[2] !== NAMESPACE) problems.push(`${id(so)} metrics-api url points at missing Service ${m[1]}.${m[2]}`);
        else if (!arr(at(svc.doc, 'spec', 'ports')).some((p) => obj(p).port === Number(m[3]))) problems.push(`${id(so)} metrics-api port ${m[3]} is not exposed by Service ${m[1]}`);
      }
      const loc = String(at(load, 'metadata', 'valueLocation'));
      if (!/^(render|ai)\.load$/.test(loc)) problems.push(`${id(so)} valueLocation ${loc} must be <queue>.load`);
      const queue = loc.split('.')[0];
      const env = arr(at(dep?.doc, 'spec', 'template', 'spec', 'containers'))
        .flatMap((c) => arr(obj(c).env).map(obj))
        .find((e) => e.name === 'WORKER_QUEUES');
      if (dep && env?.value !== queue) problems.push(`${id(so)} scales on ${queue} but ${target} consumes WORKER_QUEUES=${String(env?.value)}`);
    }
  }

  if (opts.kustomization !== undefined) {
    const k = obj(parseYaml(opts.kustomization));
    const listed = new Set(arr(k.resources).map(String));
    const files = new Set(manifests.map((m) => m.file));
    for (const f of files) {
      if (UNLISTED_MANIFESTS.has(f)) continue;
      if (!listed.has(f)) problems.push(`kustomization.yaml does not list ${f}`);
    }
    for (const f of listed) if (!files.has(f)) problems.push(`kustomization.yaml lists missing ${f}`);
  }
  return problems;
}

export interface ComposeFile {
  services: Record<string, Record<string, unknown>>;
  'x-node-env'?: Record<string, unknown>;
  [k: string]: unknown;
}

export const REQUIRED_COMPOSE_SERVICES = ['postgres', 'redis', 'minio', 'api', 'worker-render', 'worker-ai', 'web', 'stt-whisper'] as const;

/** Static checks for deploy/docker-compose.yml (no Docker needed). */
export function checkCompose(text: string, root = REPO_ROOT): string[] {
  const problems: string[] = [];
  const compose = parseYaml(text, { merge: true }) as ComposeFile;
  const services = obj(compose.services) as Record<string, Record<string, unknown>>;
  for (const s of REQUIRED_COMPOSE_SERVICES) if (!services[s]) problems.push(`compose: missing service ${s}`);
  const known = knownEnvNames();
  for (const key of Object.keys(obj(compose['x-node-env']))) if (!known.has(key)) problems.push(`compose: x-node-env defines unknown env var ${key}`);

  const queues: Record<string, string> = { 'worker-render': 'render', 'worker-ai': 'ai' };
  for (const [svc, q] of Object.entries(queues)) {
    const env = obj(services[svc]?.environment);
    if (env.WORKER_QUEUES !== q) problems.push(`compose: ${svc} must set WORKER_QUEUES=${q}`);
  }
  for (const [name, svc] of Object.entries(services)) {
    const build = obj(svc.build);
    if (typeof build.dockerfile === 'string') {
      const ctx = path.resolve(root, 'deploy', String(build.context ?? '.'));
      if (!existsSync(path.join(ctx, build.dockerfile))) problems.push(`compose: ${name} dockerfile ${build.dockerfile} not found`);
    }
    for (const dep of Object.keys(obj(svc.depends_on))) if (!services[dep]) problems.push(`compose: ${name} depends on missing ${dep}`);
  }
  const redisCmd = arr(services.redis?.command).map(String);
  if (!redisCmd.includes('noeviction')) problems.push('compose: redis must run with maxmemory-policy noeviction (BullMQ)');
  return problems;
}

/** `docker compose config -q` with placeholder secrets; returns null when docker is unavailable. */
export function dockerComposeConfig(file: string, env: Record<string, string>): { ok: boolean; output: string } | null {
  try {
    execFileSync('docker', ['compose', 'version'], { stdio: 'ignore' });
  } catch {
    return null;
  }
  try {
    const output = execFileSync('docker', ['compose', '-f', file, '--profile', 'monitoring', 'config', '-q'], {
      env: { ...process.env, ...env },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, output };
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    return { ok: false, output: err.stderr || err.message };
  }
}

/** Every Dockerfile must ship the licence notices and keep HyperFrames telemetry off. */
export function checkDockerfiles(dir: string): string[] {
  const problems: string[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.Dockerfile'))) {
    const text = readFileSync(path.join(dir, f), 'utf8');
    if (!/COPY[^\n]*\bNOTICE\b/.test(text)) problems.push(`${f}: does not copy NOTICE into the image`);
    if (/\bhyperframes\s+(share|publish|auth|telemetry)\b/.test(text)) problems.push(`${f}: invokes a forbidden hyperframes command`);
    if (!existsSync(path.join(dir, `${f}.dockerignore`))) problems.push(`${f}: missing ${f}.dockerignore`);
    if (/FROM\s+\S+:latest\b/.test(text)) problems.push(`${f}: unpinned base image`);
  }
  for (const f of ['api.Dockerfile', 'worker.Dockerfile']) {
    const text = readFileSync(path.join(dir, f), 'utf8');
    if (!text.includes('HYPERFRAMES_NO_TELEMETRY=1')) problems.push(`${f}: must set HYPERFRAMES_NO_TELEMETRY=1`);
  }
  const worker = readFileSync(path.join(dir, 'worker.Dockerfile'), 'utf8');
  for (const needle of ['HYPERFRAMES_BROWSER_PATH=', 'chrome-headless-shell', 'ffmpeg', 'vazirmatn', 'fc-cache']) {
    if (!worker.includes(needle)) problems.push(`worker.Dockerfile: missing ${needle}`);
  }
  return problems;
}
