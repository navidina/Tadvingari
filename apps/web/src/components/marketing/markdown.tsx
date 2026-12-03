/*
 * Minimal, dependency-free Markdown → React renderer for the legal documents in docs/legal
 * (headings, paragraphs, ordered/unordered lists, blockquotes, pipe tables, bold, code, links).
 * Content is trusted repo text, but nothing is injected as HTML: every node is a React element.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { mapDocHref, parseMarkdown, splitPlaceholders, type MdBlock } from './markdown-parse';

export { mapDocHref, parseMarkdown, type MdBlock };

/** Plain text with the ‹…› blanks of draft documents kept visible and marked as such. */
function textWithPlaceholders(text: string, key: string): ReactNode[] {
  return splitPlaceholders(text).map((p, i) =>
    p.placeholder ? (
      <mark
        key={`${key}-p${i}`}
        data-placeholder=""
        title="جای خالی پیش‌نویس؛ پیش از انتشار نهایی تکمیل می‌شود"
        className="box-decoration-clone rounded border border-dashed border-accent-500 bg-accent-50 px-1 text-accent-900 dark:bg-accent-900/30 dark:text-accent-100"
      >
        {p.text}
      </mark>
    ) : (
      p.text
    ),
  );
}

function inline(text: string, routes: Record<string, string>, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const re = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    const key = `${keyPrefix}-${n++}`;
    if (m.index > last) nodes.push(...textWithPlaceholders(text.slice(last, m.index), `${key}-t`));
    if (m[2] !== undefined) nodes.push(<strong key={key}>{textWithPlaceholders(m[2], key)}</strong>);
    else if (m[3] !== undefined)
      nodes.push(
        <code key={key} className="rounded bg-surface-muted px-1 py-0.5 text-[0.85em]" dir="ltr">
          {m[3]}
        </code>,
      );
    else if (m[4] !== undefined && m[5] !== undefined) {
      const href = mapDocHref(m[5], routes);
      nodes.push(
        href.startsWith('/') ? (
          <Link key={key} href={href} className="font-medium text-brand-600 underline underline-offset-4 dark:text-brand-300">
            {m[4]}
          </Link>
        ) : (
          <a key={key} href={href} className="font-medium text-brand-600 underline underline-offset-4 dark:text-brand-300" rel="noopener noreferrer">
            {m[4]}
          </a>
        ),
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(...textWithPlaceholders(text.slice(last), `${keyPrefix}-end`));
  return nodes;
}

/** Header text without inline markup, for the stacked-card labels on phones. */
function plainLabel(cell: string | undefined): string | undefined {
  const t = (cell ?? '').replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
  return t || undefined;
}

export function Markdown({ source, routes = {} }: { source: string; routes?: Record<string, string> }) {
  const blocks = parseMarkdown(source);
  return (
    <div className="flex flex-col gap-4 leading-8">
      {blocks.map((b, i) => {
        const k = `b${i}`;
        switch (b.type) {
          case 'heading':
            if (b.level === 1) return <h1 key={k} className="text-3xl font-black leading-[1.5]">{inline(b.text, routes, k)}</h1>;
            if (b.level === 2) return <h2 key={k} className="mt-6 text-xl font-black">{inline(b.text, routes, k)}</h2>;
            return <h3 key={k} className="mt-3 text-lg font-bold">{inline(b.text, routes, k)}</h3>;
          case 'paragraph':
            return <p key={k}>{inline(b.text, routes, k)}</p>;
          case 'quote':
            return (
              <blockquote key={k} className="rounded-xl border-s-4 border-accent-400 bg-accent-50 px-4 py-3 text-sm text-accent-900 dark:bg-accent-900/20 dark:text-accent-100">
                {inline(b.text, routes, k)}
              </blockquote>
            );
          case 'list': {
            const Tag = b.ordered ? 'ol' : 'ul';
            return (
              <Tag key={k} className={b.ordered ? 'list-decimal ps-6 marker:font-bold' : 'list-disc ps-6 marker:text-brand-500'}>
                {b.items.map((it, j) => (
                  <li key={j} className="py-0.5 ps-1">
                    {inline(it, routes, `${k}-${j}`)}
                  </li>
                ))}
              </Tag>
            );
          }
          case 'table':
            return (
              <div key={k} className="relative overflow-x-auto rounded-xl border border-border max-sm:rounded-none max-sm:border-0">
                <table className="table-stack w-full min-w-[32rem] text-sm">
                  <thead className="bg-surface-muted">
                    <tr>
                      {b.header.map((c, j) => (
                        <th key={j} className="px-3 py-2 text-start font-bold">
                          {inline(c, routes, `${k}-h${j}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, ri) => (
                      <tr key={ri} className="border-t border-border/70 align-top">
                        {r.map((c, j) => (
                          <td key={j} data-label={plainLabel(b.header[j])} className="px-3 py-2 leading-7">
                            {inline(c, routes, `${k}-${ri}-${j}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'code':
            return (
              <pre key={k} dir="ltr" className="overflow-x-auto rounded-xl bg-[#140b33] p-4 text-start text-[0.8rem] leading-6 text-slate-100">
                <code>{b.text}</code>
              </pre>
            );
          case 'rule':
            return <hr key={k} className="border-border" />;
        }
      })}
    </div>
  );
}
