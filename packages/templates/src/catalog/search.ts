import type { Aspect, Occasion, TemplateCategory, TemplateKind } from '@tadvingari/shared';
import type { TemplateDef } from '../types';
import { CATALOG_CATEGORIES, inCollection, type CollectionKey } from './categories';
import { OCCASION_INFO } from './occasions';
import { compact, normalizeForSearch, stem, tokenize } from './normalize';
import { builtInTemplates } from './source';

export interface TemplateSearchFilters {
  kind?: TemplateKind;
  category?: TemplateCategory;
  occasion?: Occasion;
  /** Only templates that support this aspect. */
  aspect?: Aspect;
  premium?: boolean;
  /** Every tag must be present (Persian-normalized comparison). */
  tags?: string[];
  collection?: CollectionKey;
}

export interface TemplateSearchOptions {
  /** Template source; defaults to every built-in template. */
  templates?: readonly TemplateDef[];
  limit?: number;
}

export interface TemplateSearchHit {
  def: TemplateDef;
  score: number;
  /** Normalized query terms that matched. */
  matched: string[];
}

/**
 * Synonym groups: a query term in a group also searches the others. Covers colloquial spellings,
 * half-space variants and English/Finglish aliases people type in the search box.
 */
const SYNONYM_GROUPS: string[][] = [
  ['تخفیف', 'حراج', 'آف', 'off', 'sale', 'discount', 'فروش ویژه', 'ارزان'],
  ['محصول', 'کالا', 'جنس', 'product'],
  ['جدید', 'تازه', 'new', 'نو'],
  ['آموزش', 'آموزشی', 'درس', 'کلاس', 'tutorial', 'education', 'lesson'],
  ['اینترو', 'شروع', 'intro', 'opener'],
  ['اوترو', 'پایان', 'outro', 'ending', 'فالو', 'follow'],
  ['کوییز', 'کوئیز', 'quiz', 'مسابقه', 'سوال', 'سؤال', 'چالش'],
  ['نقل قول', 'quote', 'جمله', 'سخن'],
  ['تبریک', 'greeting', 'مبارک', 'شادباش'],
  ['زیرنویس', 'caption', 'subtitle', 'کپشن'],
  ['استوری', 'story'],
  ['ریلز', 'reels', 'reel'],
  ['لوگو', 'logo', 'برند', 'brand'],
  ['قیمت', 'price', 'تومان'],
  ['کد تخفیف', 'کوپن', 'coupon', 'promo code'],
  ['آنباکسینگ', 'آنباکس', 'unboxing', 'unbox'],
  ['اطلاعیه', 'رویداد', 'event', 'announcement', 'خبر'],
  ['نکته', 'ترفند', 'tip', 'trick'],
  ['مراحل', 'گام', 'step', 'steps', 'لیست'],
];

interface Indexed {
  def: TemplateDef;
  fields: { text: string; compact: string; tokens: Set<string>; weight: number }[];
  tags: Set<string>;
}

const WEIGHT = { name: 5, tag: 4, occasion: 4, category: 2, description: 1, id: 1 } as const;

function field(text: string, weight: number): Indexed['fields'][number] {
  const n = normalizeForSearch(text);
  const tokens = new Set<string>();
  for (const t of n.split(' ')) {
    if (!t) continue;
    tokens.add(t);
    tokens.add(stem(t));
  }
  return { text: n, compact: compact(n), tokens, weight };
}

const indexCache = new WeakMap<TemplateDef, Indexed>();

function indexOf(def: TemplateDef): Indexed {
  const hit = indexCache.get(def);
  if (hit) return hit;
  const m = def.meta;
  const cat = CATALOG_CATEGORIES[m.category];
  const occ = m.occasion ? OCCASION_INFO[m.occasion] : undefined;
  const idx: Indexed = {
    def,
    fields: [
      field(m.nameFa, WEIGHT.name),
      ...m.tags.map((t) => field(t, WEIGHT.tag)),
      ...(occ ? [occ.nameFa, ...occ.synonyms].map((t) => field(t, WEIGHT.occasion)) : []),
      ...(cat ? [cat.nameFa, ...cat.synonyms].map((t) => field(t, WEIGHT.category)) : []),
      field(m.descriptionFa, WEIGHT.description),
      field(m.id.replace(/[._-]+/g, ' '), WEIGHT.id),
    ],
    tags: new Set(m.tags.map(normalizeForSearch)),
  };
  indexCache.set(def, idx);
  return idx;
}

/**
 * Normalized synonym lookup: term → alternatives with a score factor. The first term of a group is
 * its canonical word and scores higher than looser associations later in the group.
 */
const SYNONYMS: Map<string, { term: string; factor: number }[]> = (() => {
  const map = new Map<string, { term: string; factor: number }[]>();
  const groups = [...SYNONYM_GROUPS, ...Object.values(OCCASION_INFO).map((o) => [o.nameFa, ...o.synonyms])];
  for (const g of groups) {
    const norm = [...new Set(g.map(normalizeForSearch).filter(Boolean))];
    for (const term of norm) {
      const alts = norm.filter((x) => x !== term).map((x) => ({ term: x, factor: x === norm[0] ? 0.85 : 0.75 }));
      for (const key of [term, compact(term), stem(term)]) {
        const prev = map.get(key) ?? [];
        const merged = new Map(prev.map((a) => [a.term, a]));
        for (const a of alts) if ((merged.get(a.term)?.factor ?? 0) < a.factor) merged.set(a.term, a);
        map.set(key, [...merged.values()]);
      }
    }
  }
  return map;
})();

/** Score one query term against a template: best weighted field match (0 = no match). */
function scoreTerm(idx: Indexed, term: string): number {
  const st = stem(term);
  const ct = compact(term);
  const isPhrase = term.includes(' ');
  let best = 0;
  for (const f of idx.fields) {
    let s = 0;
    if (f.text === term || f.compact === ct) s = f.weight * 1.6; // whole field (e.g. exact tag)
    else if (!isPhrase && (f.tokens.has(term) || f.tokens.has(st))) s = f.weight * 1.2; // whole word
    else if (isPhrase && (f.text.includes(term) || f.compact.includes(ct))) s = f.weight * 1.2;
    else if (term.length >= 2 && (f.text.includes(term) || (ct.length >= 3 && f.compact.includes(ct)))) s = f.weight * 0.7; // prefix/infix
    if (s > best) best = s;
  }
  return best;
}

/** Score a query token including its synonyms (synonym matches count a little less). */
function scoreToken(idx: Indexed, token: string): number {
  let best = scoreTerm(idx, token);
  const alts = SYNONYMS.get(token) ?? SYNONYMS.get(stem(token)) ?? SYNONYMS.get(compact(token)) ?? [];
  for (const alt of alts) best = Math.max(best, scoreTerm(idx, alt.term) * alt.factor);
  return best;
}

/** Group adjacent query tokens that form a known phrase (e.g. «شب یلدا», «black friday»). */
function phraseTokens(tokens: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const pair = i + 1 < tokens.length ? `${tokens[i]} ${tokens[i + 1]}` : '';
    if (pair && (SYNONYMS.has(pair) || SYNONYMS.has(compact(pair)))) {
      out.push(pair);
      i++;
    } else out.push(tokens[i]!);
  }
  return out;
}

function passesFilters(def: TemplateDef, f: TemplateSearchFilters): boolean {
  const m = def.meta;
  if (f.kind && m.kind !== f.kind) return false;
  if (f.category && m.category !== f.category) return false;
  if (f.occasion && m.occasion !== f.occasion) return false;
  if (f.aspect && !m.aspects.includes(f.aspect)) return false;
  if (f.premium !== undefined && m.premium !== f.premium) return false;
  if (f.collection && !inCollection(def, f.collection)) return false;
  if (f.tags?.length) {
    const tags = indexOf(def).tags;
    if (!f.tags.every((t) => tags.has(normalizeForSearch(t)))) return false;
  }
  return true;
}

/**
 * Ranked search with scores. Every query term must match (AND); if nothing matches all terms the
 * search falls back to templates matching any term (OR), ranked by how much of the query they hit.
 * An empty query returns the filtered templates in catalog order.
 */
export function searchTemplateHits(query: string, filters: TemplateSearchFilters = {}, opts: TemplateSearchOptions = {}): TemplateSearchHit[] {
  const pool = (opts.templates ?? builtInTemplates()).filter((d) => passesFilters(d, filters));
  const tokens = phraseTokens(tokenize(query));
  const limit = opts.limit ?? Infinity;
  if (!tokens.length) return pool.slice(0, limit).map((def) => ({ def, score: 0, matched: [] }));

  const full = normalizeForSearch(query);
  const scored = pool.map((def, order) => {
    const idx = indexOf(def);
    const per = tokens.map((t) => scoreToken(idx, t));
    let score = per.reduce((a, b) => a + b, 0);
    // Whole-query phrase in the name is the strongest signal.
    if (tokens.length > 1 && idx.fields[0] && (idx.fields[0].text.includes(full) || idx.fields[0].compact.includes(compact(full)))) score += WEIGHT.name * 2;
    return { def, score, order, hits: per.filter((s) => s > 0).length, matched: tokens.filter((_, i) => per[i]! > 0) };
  });
  const all = scored.filter((s) => s.hits === tokens.length);
  const chosen = all.length ? all : scored.filter((s) => s.hits > 0);
  return chosen
    .sort((a, b) => b.hits - a.hits || b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map(({ def, score, matched }) => ({ def, score: Math.round(score * 100) / 100, matched }));
}

/** Search templates by Persian (or English alias) query plus filters; best match first. */
export function searchTemplates(query: string, filters: TemplateSearchFilters = {}, opts: TemplateSearchOptions = {}): TemplateDef[] {
  return searchTemplateHits(query, filters, opts).map((h) => h.def);
}
