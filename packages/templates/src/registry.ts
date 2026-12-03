import { searchKey, type TemplateFilter, type TemplateMeta } from '@tadvingari/shared';
import type { TemplateDef } from './types';

/** In-memory registry keyed by template id. */
export class TemplateRegistry {
  private readonly byId = new Map<string, TemplateDef>();

  constructor(defs: Iterable<TemplateDef> = []) {
    for (const def of defs) this.register(def);
  }

  register(def: TemplateDef): void {
    if (this.byId.has(def.meta.id)) throw new Error(`duplicate template id: ${def.meta.id}`);
    this.byId.set(def.meta.id, def);
  }

  /** Remove a template (e.g. a marketplace template that was unpublished). */
  unregister(id: string): boolean {
    return this.byId.delete(id);
  }

  get(id: string): TemplateDef | undefined {
    return this.byId.get(id);
  }

  list(filter: TemplateFilter = {}): TemplateDef[] {
    const q = filter.q ? searchKey(filter.q).trim() : '';
    return [...this.byId.values()].filter((def) => matches(def.meta, filter, q));
  }

  get size(): number {
    return this.byId.size;
  }
}

function matches(meta: TemplateMeta, f: TemplateFilter, q: string): boolean {
  if (f.kind && meta.kind !== f.kind) return false;
  if (f.category && meta.category !== f.category) return false;
  if (f.occasion && meta.occasion !== f.occasion) return false;
  if (f.aspect && !meta.aspects.includes(f.aspect)) return false;
  if (f.premium !== undefined && meta.premium !== f.premium) return false;
  if (q) {
    const haystack = searchKey([meta.id, meta.nameFa, meta.descriptionFa, ...meta.tags].join(' '));
    if (!q.split(/\s+/).every((term) => haystack.includes(term))) return false;
  }
  return true;
}
