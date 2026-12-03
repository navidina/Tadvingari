/* Markdown subset parser for the legal/docs pages (pure; rendered by markdown.tsx). */

export type MdBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'rule' };

const splitRow = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/** Parses the subset of Markdown used by the legal docs into blocks. */
export function parseMarkdown(src: string): MdBlock[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }
    const fence = /^```\s*([\w-]*)/.exec(trimmed);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        body.push(lines[i] ?? '');
        i++;
      }
      i++;
      out.push({ type: 'code', lang: fence[1] ?? '', text: body.join('\n') });
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (h) {
      out.push({ type: 'heading', level: h[1]!.length as 1 | 2 | 3 | 4, text: h[2]!.trim() });
      i++;
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      out.push({ type: 'rule' });
      i++;
      continue;
    }
    if (trimmed.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('|')) {
        const row = (lines[i] ?? '').trim();
        if (!/^\|?\s*:?-{2,}/.test(row)) rows.push(splitRow(row));
        i++;
      }
      const [header = [], ...body] = rows;
      out.push({ type: 'table', header, rows: body });
      continue;
    }
    if (trimmed.startsWith('>')) {
      const parts: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        parts.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i++;
      }
      out.push({ type: 'quote', text: parts.join(' ') });
      continue;
    }
    const listMatch = /^(-|\*|\d+[.)])\s+/.exec(trimmed);
    if (listMatch) {
      const ordered = /\d/.test(listMatch[1]!);
      const items: string[] = [];
      while (i < lines.length) {
        const l = (lines[i] ?? '').trim();
        const m = /^(-|\*|\d+[.)])\s+(.*)$/.exec(l);
        if (m) {
          items.push(m[2]!);
        } else if (l && !/^(#|>|\|)/.test(l) && items.length && /^\s+/.test(lines[i] ?? '')) {
          items[items.length - 1] += ` ${l}`;
        } else break;
        i++;
      }
      out.push({ type: 'list', ordered, items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length) {
      const l = (lines[i] ?? '').trim();
      if (!l || /^(#{1,4}\s|>|\||```|(-|\*|\d+[.)])\s)/.test(l)) break;
      para.push(l);
      i++;
    }
    out.push({ type: 'paragraph', text: para.join(' ') });
  }
  return out;
}

/** Maps a link target in docs/legal to a site route (other .md files → their page). */
export function mapDocHref(href: string, routes: Record<string, string>): string {
  const file = href.split('#')[0] ?? '';
  const base = file.split('/').pop() ?? '';
  return routes[base] ?? href;
}

export interface TextPart {
  text: string;
  /** A ‹…› blank of a draft legal text (filled in once the company is registered). */
  placeholder: boolean;
}

/** Splits text into plain parts and ‹…› placeholders (the brackets stay part of the text). */
export function splitPlaceholders(text: string): TextPart[] {
  const out: TextPart[] = [];
  const re = /‹[^›\n]*›/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), placeholder: false });
    out.push({ text: m[0], placeholder: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), placeholder: false });
  return out;
}
