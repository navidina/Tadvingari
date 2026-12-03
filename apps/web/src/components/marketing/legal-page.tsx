import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ReactNode } from 'react';
import { LEGAL_DOCS } from '@/content/legal/generated';
import { Markdown } from './markdown';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';

export type LegalDocFile = keyof typeof LEGAL_DOCS;

/** Links between the legal documents (and to the licences inventory) become site routes. */
export const LEGAL_ROUTES: Record<string, string> = {
  'terms-fa.md': '/terms',
  'privacy-fa.md': '/privacy',
  'content-policy-fa.md': '/content-policy',
  'licenses.md': '/licenses',
};

/** Reads a file under the repo's docs/ (works when the server runs from apps/web or the repo root). */
export function readRepoDoc(...segments: string[]): string {
  const candidates = [path.join(process.cwd(), '..', '..', 'docs', ...segments), path.join(process.cwd(), 'docs', ...segments)];
  for (const c of candidates) if (existsSync(c)) return readFileSync(c, 'utf8');
  throw new Error(`document not found: docs/${segments.join('/')}`);
}

/** Header + footer frame shared by the legal and licence pages. */
export function LegalFrame({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <article data-testid={testId} className="rounded-[1.5rem] border border-border bg-surface p-5 shadow-[var(--shadow-card)] sm:p-10">
          {children}
        </article>
      </main>
      <SiteFooter />
    </>
  );
}

/**
 * A legal document from the app's own copy of docs/legal (src/content/legal/generated.ts). The
 * drafts' ‹…› blanks stay visible and are highlighted so nobody mistakes them for final text.
 */
export function LegalPage({ file }: { file: LegalDocFile }) {
  const source = LEGAL_DOCS[file];
  return (
    <LegalFrame testId="legal-doc">
      {source.includes('‹') ? (
        <p className="mb-6 rounded-xl border border-dashed border-accent-500 bg-accent-50 px-4 py-3 text-sm leading-7 text-accent-900 dark:bg-accent-900/20 dark:text-accent-100" data-testid="legal-draft-note">
          این متن پیش‌نویس است. بخش‌های داخل <mark className="rounded bg-transparent px-0.5 text-inherit">‹…›</mark> پس از ثبت رسمی شرکت تکمیل می‌شوند.
        </p>
      ) : null}
      <Markdown source={source} routes={LEGAL_ROUTES} />
    </LegalFrame>
  );
}
