import { createId, defaultParams, emptyProjectDoc, type Aspect, type MotionParamValue, type ProjectDoc } from '@tadvingari/shared';
import type { TemplateDef } from '../types';
import { builtInTemplates } from './source';

/** Keys of a template's image params (logo, product photo…), i.e. params that hold asset ids. */
export function templateAssetParams(def: TemplateDef): string[] {
  return def.meta.params.filter((p) => p.type === 'image').map((p) => p.key);
}

export interface QuickVideoOptions {
  aspect?: Aspect;
  /** Param overrides; unknown keys are dropped. */
  params?: Record<string, MotionParamValue>;
  /** Seconds; defaults to the template's default duration. */
  duration?: number;
  background?: string;
  brandKitId?: string | null;
  templates?: readonly TemplateDef[];
}

/**
 * A standalone "quick video" project: a single motion track holding one full-length clip of the
 * template. The same template can also be dropped onto any project timeline as a MotionClip.
 */
export function createQuickVideoDoc(templateId: string, opts: QuickVideoOptions = {}): ProjectDoc {
  const def = (opts.templates ?? builtInTemplates()).find((d) => d.meta.id === templateId);
  if (!def) throw new Error(`unknown template: ${templateId}`);
  const aspect = opts.aspect && def.meta.aspects.includes(opts.aspect) ? opts.aspect : (def.meta.aspects[0] ?? '9:16');
  const duration = Math.max(1, Math.min(60, opts.duration ?? def.meta.defaultDuration));
  const defaults = defaultParams(def.meta);
  const params: Record<string, MotionParamValue> = { ...defaults };
  for (const [k, v] of Object.entries(opts.params ?? {})) if (k in defaults) params[k] = v;
  const doc = emptyProjectDoc(aspect);
  doc.duration = duration;
  if (opts.background) doc.background = opts.background;
  if (opts.brandKitId !== undefined) doc.brandKitId = opts.brandKitId;
  doc.tracks = [
    {
      id: createId('trk'),
      kind: 'motion',
      clips: [{ id: createId('clip'), kind: 'motion', start: 0, duration, templateId, params }],
    },
  ];
  return doc;
}
