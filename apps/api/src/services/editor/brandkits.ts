import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { and, desc, eq, isNull, ne, schema } from '@tadvingari/db';
import type { BrandFonts } from '@tadvingari/db';
import { AppError, FONT_FAMILIES, isUuid } from '@tadvingari/shared';
import type { OwnerContext } from '../../lib/context';
import { loadReadyAsset, signedUrl } from './assets';
import { assertResourceAccess, assertUuid, contextPlan } from './common';
import { findTemplate } from './templates';

/*
 * Brand kits (Phase 3, Business plan): logo, palette, fonts, intro/outro templates. Applied to a
 * project by setting `doc.brandKitId` (the composer reads the kit at render/preview time).
 */

export type BrandKitRow = typeof schema.brandKits.$inferSelect;

const NOT_FOUND_FA = 'کیت برند پیدا نشد.';

const COLOR_RE = /^(#[0-9a-fA-F]{3,4}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+%?\s*)?\))$/;
export const LOGO_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;

const fontRef = z.object({ family: z.string().trim().min(1).max(64), assetId: z.string().nullable().optional() });

export const brandKitBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  logoAssetId: z.string().nullable().optional(),
  colors: z.array(z.string().trim().regex(COLOR_RE, 'invalid CSS color')).max(10).default([]),
  fonts: z.object({ heading: fontRef.optional(), body: fontRef.optional() }).default({}),
  introTemplateId: z.string().max(120).nullable().optional(),
  outroTemplateId: z.string().max(120).nullable().optional(),
  logoPosition: z.enum(LOGO_POSITIONS).nullable().optional(),
  isDefault: z.boolean().default(false),
  teamId: z.string().optional(),
});
export type BrandKitBody = z.output<typeof brandKitBodySchema>;

export const brandKitPatchSchema = brandKitBodySchema.partial().omit({ teamId: true });
export type BrandKitPatch = z.output<typeof brandKitPatchSchema>;

export interface BrandKitView {
  id: string;
  name: string;
  ownerType: 'user' | 'team';
  teamId: string | null;
  logo: { assetId: string; url: string | null; thumbnailUrl: string | null } | null;
  colors: string[];
  fonts: { heading: (BrandFonts['heading'] & { url: string | null }) | null; body: (BrandFonts['body'] & { url: string | null }) | null };
  introTemplateId: string | null;
  outroTemplateId: string | null;
  logoPosition: string | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

async function assetUrls(app: FastifyInstance, id: string | null | undefined): Promise<{ url: string | null; thumbnailUrl: string | null } | null> {
  if (!id || !isUuid(id)) return null;
  const [a] = await app.db
    .select({ key: schema.assets.storageKey, thumb: schema.assets.thumbnailKey })
    .from(schema.assets)
    .where(and(eq(schema.assets.id, id), isNull(schema.assets.deletedAt), eq(schema.assets.status, 'ready')));
  if (!a) return null;
  return { url: await signedUrl(app, a.key), thumbnailUrl: await signedUrl(app, a.thumb) };
}

export async function brandKitToView(app: FastifyInstance, row: BrandKitRow): Promise<BrandKitView> {
  const logo = row.logoAssetId ? await assetUrls(app, row.logoAssetId) : null;
  const font = async (f: BrandFonts['heading']) => (f ? { ...f, url: (await assetUrls(app, f.assetId))?.url ?? null } : null);
  return {
    id: row.id,
    name: row.name,
    ownerType: row.ownerType,
    teamId: row.teamId,
    logo: row.logoAssetId ? { assetId: row.logoAssetId, url: logo?.url ?? null, thumbnailUrl: logo?.thumbnailUrl ?? null } : null,
    colors: row.colors,
    fonts: { heading: await font(row.fonts.heading), body: await font(row.fonts.body) },
    introTemplateId: row.introTemplateId,
    outroTemplateId: row.outroTemplateId,
    logoPosition: row.logoPosition,
    isDefault: row.isDefault,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Brand kits need the Business plan (`brandKit` entitlement) of the workspace. */
export async function assertBrandKitEntitlement(app: FastifyInstance, ctx: { userId: string; teamId: string | null }): Promise<void> {
  const { entitlements } = await contextPlan(app, ctx);
  if (!entitlements.brandKit) {
    throw new AppError('PLAN_REQUIRED', { messageFa: 'کیت برند فقط در پلن کسب‌وکار در دسترس است.', details: { requiredPlan: 'business', feature: 'brandKit' } });
  }
}

export async function loadBrandKit(app: FastifyInstance, userId: string, id: string, permission: 'projects.view' | 'brandkit.manage' = 'projects.view'): Promise<BrandKitRow> {
  assertUuid(id, NOT_FOUND_FA);
  const [row] = await app.db.select().from(schema.brandKits).where(eq(schema.brandKits.id, id)).limit(1);
  if (!row) throw new AppError('NOT_FOUND', { messageFa: NOT_FOUND_FA });
  await assertResourceAccess(app.db, userId, row, permission, NOT_FOUND_FA);
  return row;
}

export async function listBrandKits(app: FastifyInstance, ctx: OwnerContext): Promise<BrandKitRow[]> {
  return app.db
    .select()
    .from(schema.brandKits)
    .where(ctx.teamId ? eq(schema.brandKits.teamId, ctx.teamId) : and(eq(schema.brandKits.userId, ctx.userId), eq(schema.brandKits.ownerType, 'user')))
    .orderBy(desc(schema.brandKits.isDefault), desc(schema.brandKits.updatedAt));
}

function sameOwner(asset: { ownerType: string; userId: string | null; teamId: string | null }, owner: { userId: string; teamId: string | null }): boolean {
  if (asset.ownerType === 'system') return true;
  return owner.teamId ? asset.teamId === owner.teamId : !asset.teamId && asset.userId === owner.userId;
}

/** Validate referenced assets/templates against the kit's owner. */
async function validateRefs(app: FastifyInstance, userId: string, owner: { userId: string; teamId: string | null }, body: BrandKitPatch): Promise<void> {
  const issue = (path: string, message: string, messageFa: string) =>
    new AppError('VALIDATION_ERROR', { messageFa, details: { issues: [{ path, message, code: 'invalid_reference' }] } });
  if (body.logoAssetId) {
    const logo = await loadReadyAsset(app, userId, body.logoAssetId, ['logo', 'image']);
    if (!sameOwner(logo, owner)) throw issue('logoAssetId', 'asset belongs to another workspace', 'لوگو باید در همین فضای کاری آپلود شده باشد.');
  }
  for (const key of ['heading', 'body'] as const) {
    const f = body.fonts?.[key];
    if (!f) continue;
    if (f.assetId) {
      const font = await loadReadyAsset(app, userId, f.assetId, ['font']);
      if (!sameOwner(font, owner)) throw issue(`fonts.${key}.assetId`, 'asset belongs to another workspace', 'فایل فونت باید در همین فضای کاری آپلود شده باشد.');
    } else if (!(FONT_FAMILIES as readonly string[]).includes(f.family)) {
      throw issue(`fonts.${key}.family`, `unknown built-in font; upload a font file or use one of ${FONT_FAMILIES.join(', ')}`, 'این فونت در فهرست فونت‌های داخلی نیست؛ فایل فونت را آپلود کنید.');
    }
  }
  for (const key of ['introTemplateId', 'outroTemplateId'] as const) {
    const tid = body[key];
    if (!tid) continue;
    const entry = await findTemplate(app.db, tid);
    if (!entry || entry.def.meta.kind === 'caption') throw issue(key, 'unknown motion/scene template', 'قالب انتخاب‌شده برای اینترو/اوترو پیدا نشد.');
  }
}

function toColumns(body: BrandKitPatch): Partial<typeof schema.brandKits.$inferInsert> {
  const out: Partial<typeof schema.brandKits.$inferInsert> = {};
  if (body.name !== undefined) out.name = body.name;
  if (body.logoAssetId !== undefined) out.logoAssetId = body.logoAssetId;
  if (body.colors !== undefined) out.colors = body.colors;
  if (body.fonts !== undefined) {
    const fonts: BrandFonts = {};
    if (body.fonts.heading) fonts.heading = { family: body.fonts.heading.family, assetId: body.fonts.heading.assetId ?? null };
    if (body.fonts.body) fonts.body = { family: body.fonts.body.family, assetId: body.fonts.body.assetId ?? null };
    out.fonts = fonts;
  }
  if (body.introTemplateId !== undefined) out.introTemplateId = body.introTemplateId;
  if (body.outroTemplateId !== undefined) out.outroTemplateId = body.outroTemplateId;
  if (body.logoPosition !== undefined) out.logoPosition = body.logoPosition;
  if (body.isDefault !== undefined) out.isDefault = body.isDefault;
  return out;
}

async function clearOtherDefaults(app: FastifyInstance, row: BrandKitRow): Promise<void> {
  await app.db
    .update(schema.brandKits)
    .set({ isDefault: false })
    .where(
      and(
        row.teamId ? eq(schema.brandKits.teamId, row.teamId) : and(eq(schema.brandKits.userId, row.userId ?? ''), eq(schema.brandKits.ownerType, 'user')),
        ne(schema.brandKits.id, row.id),
      ),
    );
}

export async function createBrandKit(app: FastifyInstance, ctx: OwnerContext, body: BrandKitBody): Promise<BrandKitRow> {
  await assertBrandKitEntitlement(app, ctx);
  await validateRefs(app, ctx.userId, ctx, body);
  const [row] = await app.db
    .insert(schema.brandKits)
    .values({ ownerType: ctx.ownerType, userId: ctx.userId, teamId: ctx.teamId, ...toColumns(body), name: body.name })
    .returning();
  if (row!.isDefault) await clearOtherDefaults(app, row!);
  return row!;
}

export async function updateBrandKit(app: FastifyInstance, userId: string, row: BrandKitRow, patch: BrandKitPatch): Promise<BrandKitRow> {
  const owner = { userId: row.userId ?? userId, teamId: row.teamId };
  await assertBrandKitEntitlement(app, { userId, teamId: row.teamId });
  await validateRefs(app, userId, owner, patch);
  const cols = toColumns(patch);
  if (Object.keys(cols).length === 0) return row;
  const [updated] = await app.db.update(schema.brandKits).set(cols).where(eq(schema.brandKits.id, row.id)).returning();
  if (updated!.isDefault) await clearOtherDefaults(app, updated!);
  return updated!;
}

export async function deleteBrandKit(app: FastifyInstance, row: BrandKitRow): Promise<void> {
  await app.db.delete(schema.brandKits).where(eq(schema.brandKits.id, row.id));
}
