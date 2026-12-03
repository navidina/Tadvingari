/**
 * @tadvingari/templates — registry of caption styles, motion-text blocks and occasion scenes.
 * Pure functions (isomorphic): `render(ctx)` returns HTML/CSS/JS fragments for the composer.
 */
import type { TemplateFilter } from '@tadvingari/shared';
import { captionTemplates } from './captions/index';
import { motionTemplates } from './motion/index';
import { sceneTemplates } from './scenes/index';
import { TemplateRegistry } from './registry';
import type { TemplateDef } from './types';

export * from './types';
export { TemplateRegistry } from './registry';
export { escapeHtml, jsLiteral } from './util';
export * from './catalog/index';
export { marketplaceTemplateDef, type MarketplaceTemplateSource } from './marketplace';
export { captionTemplates, motionTemplates, sceneTemplates };

/** Every built-in template. */
export const ALL_TEMPLATES: readonly TemplateDef[] = [...captionTemplates, ...motionTemplates, ...sceneTemplates];

/** Default registry of built-in templates (marketplace templates: `templateLookupWith` + `marketplaceTemplateDef`). */
export const registry = new TemplateRegistry(ALL_TEMPLATES);

export function listTemplates(filter: TemplateFilter = {}): TemplateDef[] {
  return registry.list(filter);
}

export function getTemplate(id: string): TemplateDef | undefined {
  return registry.get(id);
}

/**
 * Lookup of the built-in templates plus `extra` ones (e.g. approved marketplace templates loaded
 * for one render). Built-ins win on an id clash.
 */
export function templateLookupWith(extra: Iterable<TemplateDef>): { get(id: string): TemplateDef | undefined } {
  const more = new Map<string, TemplateDef>();
  for (const def of extra) if (!registry.get(def.meta.id)) more.set(def.meta.id, def);
  return { get: (id) => registry.get(id) ?? more.get(id) };
}

export function getTemplateOrThrow(id: string): TemplateDef {
  const def = registry.get(id);
  if (!def) throw new Error(`unknown template: ${id}`);
  return def;
}
