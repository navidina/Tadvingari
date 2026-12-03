import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Workspace packages are consumed as TypeScript source (package.json "exports" → src/*.ts).
  transpilePackages: ['@tadvingari/shared', '@tadvingari/templates', '@tadvingari/composer'],
  turbopack: { root: repoRoot },
  outputFileTracingRoot: repoRoot,
  // Container builds (deploy/docker/web.Dockerfile) set NEXT_OUTPUT_STANDALONE=1.
  ...(process.env.NEXT_OUTPUT_STANDALONE === '1' ? { output: 'standalone' as const } : {}),
  // Do not let `next dev` write AGENTS.md files into the repo.
  experimental: { agentUpgrade: false },
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
  },
};

export default nextConfig;
