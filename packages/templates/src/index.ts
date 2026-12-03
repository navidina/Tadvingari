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
export { captionTemplates, motionTemplates, sceneTemplates };

/** Every built-in template. */
export const ALL_TEMPLATES: readonly TemplateDef[] = [...captionTemplates, ...motionTemplates, ...sceneTemplates];

/** Default registry of built-in templates (marketplace templates are registered at runtime). */
export const registry = new TemplateRegistry(ALL_TEMPLATES);

export function listTemplates(filter: TemplateFilter = {}): TemplateDef[] {
  return registry.list(filter);
}

export function getTemplate(id: string): TemplateDef | undefined {
  return registry.get(id);
}

export function getTemplateOrThrow(id: string): TemplateDef {
  const def = registry.get(id);
  if (!def) throw new Error(`unknown template: ${id}`);
  return def;
}
