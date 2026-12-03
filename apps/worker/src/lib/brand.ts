import { eq, schema, type DbOrTx } from '@tadvingari/db';
import { createId, FONT_FAMILIES, isUuid, type ProjectDoc } from '@tadvingari/shared';
import type { TemplateBrand } from '@tadvingari/templates';
import type { JobOwner } from './owner';

export type BrandKitRow = typeof schema.brandKits.$inferSelect;

export interface ResolvedBrand {
  kit: BrandKitRow;
  /** Brand values for templates (logoUrl is filled by the render pipeline with a project path). */
  brand: TemplateBrand;
  logoAssetId: string | null;
}

function builtinFamily(family: string | undefined | null): string | null {
  return family && (FONT_FAMILIES as readonly string[]).includes(family) ? family : null;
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
  const colors = (kit.colors ?? []).filter((c) => typeof c === 'string' && c.length <= 64);
  return {
    kit,
    brand: {
      colors,
      logoUrl: null,
      headingFontFamily: builtinFamily(kit.fonts?.heading?.family),
      bodyFontFamily: builtinFamily(kit.fonts?.body?.family),
    },
    logoAssetId: kit.logoAssetId ?? null,
  };
}

const LOGO_POSITIONS: Record<string, { x: number; y: number }> = {
  'top-left': { x: 12, y: 7 },
  'top-right': { x: 88, y: 7 },
  'bottom-left': { x: 12, y: 93 },
  'bottom-right': { x: 88, y: 93 },
};

/**
 * Add the brand logo as a corner overlay (top-most image track) when the kit sets a
 * `logoPosition`. Returns the document unchanged otherwise.
 */
export function withLogoOverlay(doc: ProjectDoc, brand: ResolvedBrand | null, totalSec: number): ProjectDoc {
  const pos = brand?.kit.logoPosition ? LOGO_POSITIONS[brand.kit.logoPosition] : undefined;
  if (!brand?.logoAssetId || !pos || totalSec <= 0) return doc;
  const scale = doc.aspect === '16:9' ? 0.12 : 0.18;
  return {
    ...doc,
    tracks: [
      ...doc.tracks,
      {
        id: createId('brandlogo'),
        kind: 'image',
        clips: [
          {
            id: createId('logo'),
            kind: 'image',
            assetId: brand.logoAssetId,
            start: 0,
            duration: totalSec,
            fit: 'contain',
            transform: { x: pos.x, y: pos.y, scale, rotation: 0, opacity: 0.92 },
          },
        ],
      },
    ],
  };
}
