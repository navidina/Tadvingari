import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { encodeWav } from '../src/media/encode';

export interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: Buffer;
}

export type Handler = (req: RecordedRequest, res: ServerResponse) => unknown;

export interface FakeServer {
  url: string;
  requests: RecordedRequest[];
  close(): Promise<void>;
}

/** Local HTTP server on a random port that records every request and delegates to `handler`. */
export async function startFakeServer(handler: Handler): Promise<FakeServer> {
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const rec: RecordedRequest = { method: req.method ?? 'GET', url: req.url ?? '/', headers: req.headers, body: Buffer.concat(chunks) };
      requests.push(rec);
      Promise.resolve(handler(rec, res)).catch((err: unknown) => {
        res.statusCode = 500;
        res.end(String(err));
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

/** Parse a multipart/form-data body into fields (string) and files (Buffer). */
export function parseMultipart(req: RecordedRequest): { fields: Record<string, string[]>; files: Record<string, { filename: string; data: Buffer; type?: string }> } {
  const ct = String(req.headers['content-type'] ?? '');
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(ct);
  if (!boundary) throw new Error(`not multipart: ${ct}`);
  const b = `--${boundary[1] ?? boundary[2]}`;
  const fields: Record<string, string[]> = {};
  const files: Record<string, { filename: string; data: Buffer; type?: string }> = {};
  const raw = req.body.toString('latin1');
  for (const part of raw.split(b).slice(1, -1)) {
    const [head, ...rest] = part.replace(/^\r\n/, '').split('\r\n\r\n');
    const body = rest.join('\r\n\r\n').replace(/\r\n$/, '');
    const name = /name="([^"]+)"/.exec(head!)?.[1] ?? '';
    const filename = /filename="([^"]*)"/.exec(head!)?.[1];
    const type = /content-type:\s*(.+)/i.exec(head!)?.[1]?.trim();
    if (filename !== undefined) files[name] = { filename, data: Buffer.from(body, 'latin1'), type };
    else (fields[name] ??= []).push(Buffer.from(body, 'latin1').toString('utf8'));
  }
  return { fields, files };
}

export async function tempDir(prefix = 'tadv-ai-test-'): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/**
 * Write a 16 kHz mono WAV with "speech" (harmonic tone bursts) in `voiced` regions and digital
 * near-silence elsewhere.
 */
export async function writeSpeechLikeWav(file: string, durationSec: number, voiced: { start: number; end: number }[]): Promise<string> {
  const rate = 16_000;
  const samples = new Int16Array(Math.round(durationSec * rate));
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate;
    const inVoice = voiced.some((v) => t >= v.start && t < v.end);
    const syl = 0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t);
    const v = inVoice ? (Math.sin(2 * Math.PI * 180 * t) * 0.6 + Math.sin(2 * Math.PI * 360 * t) * 0.3) * (0.4 + 0.6 * syl) * 0.5 : ((i * 7919) % 13) / 13 * 0.0005;
    samples[i] = Math.round(v * 32767);
  }
  await writeFile(file, encodeWav(samples, rate));
  return file;
}
