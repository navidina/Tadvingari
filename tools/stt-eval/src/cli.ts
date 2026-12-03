#!/usr/bin/env -S tsx
/*
 * stt-eval — Persian STT evaluation CLI.
 *
 *   pnpm --filter @tadvingari/stt-eval start score --data <dir> [--out report.md] [--json result.json]
 *        [--providers a,b] [--zwnj join|space|keep] [--no-number-words] [--no-fold-hamza]
 *        [--drop-fillers] [--bootstrap 1000] [--seed 1405]
 *   pnpm --filter @tadvingari/stt-eval start transcribe --data <dir> --provider mock|whisper-service|openai-compatible
 *        [--url URL] [--model M] [--api-key-env VAR] [--label NAME] [--concurrency 2] [--force] [--prompt TEXT]
 *   pnpm --filter @tadvingari/stt-eval start normalize "<text>"
 */
import { writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { loadDataset } from './dataset';
import { evaluate } from './metrics';
import { normalizeForScoring, PERSIAN_FILLERS, type ScoringNormalizeOptions, type ZwnjPolicy } from './normalize';
import { renderMarkdownReport, toJsonReport } from './report';
import { createSttProvider, PROVIDER_KINDS, transcribeDataset, type ProviderKind } from './transcribe';

const USAGE = `usage:
  stt-eval score --data <dir> [--out report.md] [--json result.json] [--providers a,b]
                 [--zwnj join|space|keep] [--no-number-words] [--no-fold-hamza] [--drop-fillers]
                 [--bootstrap N] [--seed N] [--title TEXT]
  stt-eval transcribe --data <dir> --provider ${PROVIDER_KINDS.join('|')} [--url URL] [--model M]
                 [--api-key-env VAR] [--label NAME] [--concurrency N] [--force] [--prompt TEXT]
  stt-eval normalize "<text>" [--zwnj join|space|keep] [--no-number-words]`;

function normalizeOptions(v: Record<string, string | boolean | undefined>): ScoringNormalizeOptions {
  const zwnj = (v.zwnj as string | undefined) ?? 'join';
  if (!['join', 'space', 'keep'].includes(zwnj)) throw new Error(`--zwnj must be join|space|keep, got ${zwnj}`);
  return {
    zwnj: zwnj as ZwnjPolicy,
    numberWords: !v['no-number-words'],
    foldHamza: !v['no-fold-hamza'],
    dropTokens: v['drop-fillers'] ? PERSIAN_FILLERS : [],
  };
}

function intOption(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a non-negative integer`);
  return n;
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      data: { type: 'string' },
      out: { type: 'string' },
      json: { type: 'string' },
      providers: { type: 'string' },
      zwnj: { type: 'string' },
      'no-number-words': { type: 'boolean' },
      'no-fold-hamza': { type: 'boolean' },
      'drop-fillers': { type: 'boolean' },
      bootstrap: { type: 'string' },
      seed: { type: 'string' },
      title: { type: 'string' },
      provider: { type: 'string' },
      url: { type: 'string' },
      model: { type: 'string' },
      'api-key-env': { type: 'string' },
      label: { type: 'string' },
      concurrency: { type: 'string' },
      force: { type: 'boolean' },
      prompt: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (!command || values.help || command === 'help') {
    console.log(USAGE);
    return command ? 0 : 1;
  }

  if (command === 'normalize') {
    const text = positionals.join(' ');
    console.log(normalizeForScoring(text, normalizeOptions(values)));
    return 0;
  }

  if (!values.data) throw new Error('--data <dataset dir> is required');
  const root = resolve(values.data);

  if (command === 'score') {
    const providers = values.providers ? values.providers.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    const dataset = await loadDataset(root, providers ? { providers } : {});
    if (dataset.hyps.size === 0) throw new Error(`no hypothesis folders under ${root}/hyp`);
    const result = evaluate(dataset, {
      normalize: normalizeOptions(values),
      bootstrap: intOption(values.bootstrap, 'bootstrap', 1000),
      seed: intOption(values.seed, 'seed', 1405),
    });
    const md = renderMarkdownReport(result, values.title ? { title: values.title } : {});
    if (values.out) await writeFile(resolve(values.out), md);
    else process.stdout.write(md);
    if (values.json) await writeFile(resolve(values.json), `${JSON.stringify(toJsonReport(result), null, 2)}\n`);
    for (const p of result.providers) {
      console.error(`${p.provider}: WER ${(p.wer * 100).toFixed(1)}%  CER ${(p.cer * 100).toFixed(1)}%  missing ${p.missing}`);
    }
    return 0;
  }

  if (command === 'transcribe') {
    const kind = values.provider as ProviderKind | undefined;
    if (!kind || !PROVIDER_KINDS.includes(kind)) throw new Error(`--provider must be one of ${PROVIDER_KINDS.join(', ')}`);
    const apiKey = values['api-key-env'] ? process.env[values['api-key-env']] : undefined;
    if (values['api-key-env'] && !apiKey) throw new Error(`environment variable ${values['api-key-env']} is empty`);
    const provider = createSttProvider({ kind, url: values.url, model: values.model, apiKey });
    const label = values.label ?? (values.model ? `${kind}-${values.model}` : kind);
    const dataset = await loadDataset(root, { providers: [] });
    const summary = await transcribeDataset(dataset, provider, {
      label: label.replace(/[^\w.-]/g, '_'),
      concurrency: intOption(values.concurrency, 'concurrency', 2),
      force: values.force ?? false,
      prompt: values.prompt,
      onSample: (e) => console.error(`${e.status.padEnd(7)} ${e.id}${e.ms !== undefined ? ` ${e.ms} ms` : ''}${e.error ? ` — ${e.error}` : ''}`),
    });
    console.log(JSON.stringify(summary, null, 2));
    return summary.failed.length > 0 ? 2 : 0;
  }

  throw new Error(`unknown command "${command}"\n${USAGE}`);
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

const isEntry = isMainModule();
if (isEntry) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
