import { eq, schema, type DbOrTx } from '@tadvingari/db';
import { brandFromKit, withLogoOverlay as addLogoOverlay } from '@tadvingari/composer';
import { isUuid, type ProjectDoc } from '@tadvingari/shared';
import type { TemplateBrand } from '@tadvingari/templates';
import type { JobOwner } from './owner';

export type BrandKitRow = typeof schema.brandKits.$inferSelect;

export interface ResolvedBrand {
  kit: BrandKitRow;
  /** Brand values for templates (logoUrl is filled by the render pipeline with a project path). */
  brand: TemplateBrand;
  logoAssetId: string | null;
}

function canUseKit(owner: JobOwner, kit: BrandKitRow): boolean {
  if (!owner.userId && !owner.teamId) return true;
  if (kit.teamId) return kit.teamId === owner.teamId;
  return kit.userId === owner.userId;
}

/**
 * The brand kit of a document (`doc.brandKitId`), when the job owner may use it. An unusable or
 * deleted kit is ignored (the render continues without brand values) rather than failing.
 */
export async function resolveBrandKit(db: DbOrTx, owner: JobOwner, brandKitId: string | null | undefined): Promise<ResolvedBrand | null> {
  if (!brandKitId || !isUuid(brandKitId)) return null;
  const [kit] = await db.select().from(schema.brandKits).where(eq(schema.brandKits.id, brandKitId)).limit(1);
  if (!kit || !canUseKit(owner, kit)) return null;
  return { kit, brand: brandFromKit(kit), logoAssetId: kit.logoAssetId ?? null };
}

/**
 * Add the brand logo as a corner overlay (top-most image track) when the kit sets a
 * `logoPosition`. Returns the document unchanged otherwise. Shared with the editor preview
 * through `@tadvingari/composer`.
 */
export function withLogoOverlay(doc: ProjectDoc, brand: ResolvedBrand | null, totalSec: number): ProjectDoc {
  return addLogoOverlay(doc, brand ? { assetId: brand.logoAssetId, position: brand.kit.logoPosition } : null, totalSec);
}
