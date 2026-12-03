import { templateMetaSchema } from '@tadvingari/shared';
import type { TemplateDef } from './types';

/**
 * Marketplace templates (`mp.<slug>`) live in the database (`marketplace_templates`), not in the
 * built-in registry. The API catalog and the render worker both turn an approved row into a
 * TemplateDef with this function, so what the buyer sees in the catalog is what gets rendered.
 */
export interface MarketplaceTemplateSource {
  templateId: string;
  /** Stored meta (validated here; the row's `templateId` wins over `meta.id`). */
  meta: unknown;
  /** Reviewed single-file template markup; `{{instanceId}}` is replaced per instance. */
  sourceHtml: string | null;
}

/** TemplateDef of a marketplace row, or null when its stored meta is invalid. */
export function marketplaceTemplateDef(row: MarketplaceTemplateSource): TemplateDef | null {
  const base = row.meta && typeof row.meta === 'object' ? (row.meta as Record<string, unknown>) : {};
  const parsed = templateMetaSchema.safeParse({ ...base, id: row.templateId });
  if (!parsed.success) return null;
  const html = row.sourceHtml ?? '';
  return {
    meta: parsed.data,
    render: (ctx) => ({ html: html.replaceAll('{{instanceId}}', ctx.instanceId), css: '', script: '', fonts: ['Vazirmatn'] }),
  };
}
