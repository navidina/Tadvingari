import type { Aspect, TemplateKind, TemplateMeta } from '@tadvingari/shared';

/** Compact template description sent to the LLM (keeps prompts small; ids are what it returns). */
export interface TemplateCatalogEntry {
  id: string;
  kind: TemplateKind;
  category: string;
  occasion?: string;
  nameFa: string;
  descriptionFa: string;
  tags: string[];
  defaultDuration: number;
  premium: boolean;
  aspects: Aspect[];
  params: CatalogParam[];
}

export interface CatalogParam {
  key: string;
  type: string;
  labelFa: string;
  default: string | number | boolean;
  options?: string[];
  min?: number;
  max?: number;
  maxLength?: number;
}

export interface CatalogOptions {
  aspect?: Aspect;
  /** Include premium templates (user plan allows them). Default true. */
  allowPremium?: boolean;
  kinds?: TemplateKind[];
  /** Hard cap on entries (keeps the prompt bounded). Default 80. */
  maxEntries?: number;
}

/** Turn registry metadata into prompt-sized catalog entries. */
export function summarizeTemplateCatalog(metas: readonly TemplateMeta[], opts: CatalogOptions = {}): TemplateCatalogEntry[] {
  const allowPremium = opts.allowPremium ?? true;
  return metas
    .filter((m) => (opts.aspect ? m.aspects.includes(opts.aspect) : true))
    .filter((m) => allowPremium || !m.premium)
    .filter((m) => (opts.kinds ? opts.kinds.includes(m.kind) : true))
    .slice(0, opts.maxEntries ?? 80)
    .map((m) => ({
      id: m.id,
      kind: m.kind,
      category: m.category,
      ...(m.occasion ? { occasion: m.occasion } : {}),
      nameFa: m.nameFa,
      descriptionFa: m.descriptionFa.slice(0, 160),
      tags: m.tags.slice(0, 8),
      defaultDuration: m.defaultDuration,
      premium: m.premium,
      aspects: m.aspects,
      params: m.params
        .filter((p) => p.type !== 'font')
        .map((p) => {
          const out: CatalogParam = { key: p.key, type: p.type, labelFa: p.labelFa, default: p.default };
          if (p.type === 'select') out.options = p.options.map((o) => o.value);
          if (p.type === 'number') {
            if (p.min !== undefined) out.min = p.min;
            if (p.max !== undefined) out.max = p.max;
          }
          if ((p.type === 'text' || p.type === 'textarea') && p.maxLength) out.maxLength = p.maxLength;
          return out;
        }),
    }));
}

type ParamValue = string | number | boolean;

/**
 * Coerce LLM-provided params to the template's declared types: unknown keys dropped, numbers
 * clamped, selects restricted to options, colors validated, text trimmed to maxLength; missing
 * keys fall back to defaults. Image params accept only `allowedAssetIds`.
 */
export function coerceParams(
  entry: TemplateCatalogEntry,
  params: Record<string, unknown> | undefined,
  allowedAssetIds: ReadonlySet<string> = new Set(),
): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const p of entry.params) {
    const v = params?.[p.key];
    out[p.key] = coerceOne(p, v, allowedAssetIds);
  }
  return out;
}

function coerceOne(p: CatalogParam, v: unknown, assets: ReadonlySet<string>): ParamValue {
  switch (p.type) {
    case 'number': {
      const n = typeof v === 'number' ? v : typeof v === 'string' ? Number.parseFloat(v) : Number.NaN;
      if (!Number.isFinite(n)) return p.default;
      return Math.min(p.max ?? Number.POSITIVE_INFINITY, Math.max(p.min ?? Number.NEGATIVE_INFINITY, n));
    }
    case 'boolean':
      return typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : p.default;
    case 'select':
      return typeof v === 'string' && p.options?.includes(v) ? v : p.default;
    case 'color':
      return typeof v === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i.test(v.trim()) ? v.trim() : p.default;
    case 'image':
      return typeof v === 'string' && assets.has(v) ? v : p.default;
    default: {
      if (typeof v !== 'string' && typeof v !== 'number') return p.default;
      const s = String(v).trim();
      if (!s) return p.default;
      return p.maxLength ? s.slice(0, p.maxLength) : s;
    }
  }
}
