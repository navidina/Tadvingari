import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Markdown } from './markdown';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';

export const LEGAL_ROUTES: Record<string, string> = {
  'terms-fa.md': '/terms',
  'privacy-fa.md': '/privacy',
  'content-policy-fa.md': '/content-policy',
};

/** Reads a file under the repo's docs/ (works when the server runs from apps/web or the repo root). */
export function readRepoDoc(...segments: string[]): string {
  const candidates = [path.join(process.cwd(), '..', '..', 'docs', ...segments), path.join(process.cwd(), 'docs', ...segments)];
  for (const c of candidates) if (existsSync(c)) return readFileSync(c, 'utf8');
  throw new Error(`document not found: docs/${segments.join('/')}`);
}

export const readLegalDoc = (file: string): string => readRepoDoc('legal', file);

export function LegalPage({ file }: { file: string }) {
  const source = readLegalDoc(file);
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <article className="rounded-[1.5rem] border border-border bg-surface p-5 shadow-[var(--shadow-card)] sm:p-10">
          <Markdown source={source} routes={LEGAL_ROUTES} />
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
