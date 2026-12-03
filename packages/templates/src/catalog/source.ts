import { captionTemplates } from '../captions/index';
import { motionTemplates } from '../motion/index';
import { sceneTemplates } from '../scenes/index';
import type { TemplateDef } from '../types';

/**
 * Built-in templates the catalog searches by default. Imported from the template modules (not the
 * package index) so the catalog has no import cycle; pass `templates` to include marketplace ones.
 */
export function builtInTemplates(): readonly TemplateDef[] {
  return [...captionTemplates, ...motionTemplates, ...sceneTemplates];
}
