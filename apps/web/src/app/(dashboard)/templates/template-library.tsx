'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { OCCASION_LABELS_FA, TEMPLATE_CATEGORY_LABELS_FA, type Aspect, type Occasion, type TemplateCategory, type TemplateKind } from '@tadvingari/shared';
import { PlayerControls } from '@/components/preview/PlayerControls';
import { PreviewPlayer } from '@/components/preview/PreviewPlayer';
import { createPlaybackStore } from '@/components/preview/playback-store';
import { matchesTemplate } from '@/components/account/template-search';
import { useResource } from '@/components/account/use-resource';
import { errorText } from '@/components/account/use-resource';
import { useApis, useWorkspace } from '@/components/account/workspace';
import { ASPECT_LABELS_FA, faNum } from '@/components/ui/format';
import { IconCrown, IconEye, IconLock, IconSearch, IconTemplate } from '@/components/ui/icons';
import { Modal, useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Chip, EmptyState, Input, LinkButton, PageHeader, Skeleton, Tabs } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import type { TemplateSummary } from '@/lib/api/workspace';

type CategoryFilter = 'all' | TemplateCategory;
type KindFilter = 'all' | TemplateKind;

const KIND_LABELS: Record<KindFilter, string> = { all: 'همه', scene: 'صحنهٔ کامل', motion: 'متن متحرک', caption: 'سبک زیرنویس' };
const CATEGORY_ORDER: CategoryFilter[] = ['all', 'shop', 'education', 'occasion', 'business', 'social', 'general'];

/** Poster for a template card: rendered stills for built-ins, else the listing's preview. */
export function templatePoster(t: Pick<TemplateSummary, 'id' | 'source' | 'previewUrl'>): string | null {
  if (t.source === 'builtin') return `/templates/${t.id}.jpg`;
  return t.previewUrl;
}

function Poster({ t, className }: { t: TemplateSummary; className?: string }) {
  const [failed, setFailed] = useState(false);
  const src = templatePoster(t);
  if (!src || failed) {
    return (
      <div className={cn('grid place-items-center bg-gradient-to-br from-brand-500 to-fuchsia-600 p-3 text-center text-sm font-bold text-white', className)}>
        {t.nameFa}
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={`قالب ${t.nameFa}`} loading="lazy" onError={() => setFailed(true)} className={cn('object-cover', className)} />;
}

function TemplateCard({ t, onOpen }: { t: TemplateSummary; onOpen: () => void }) {
  return (
    <li className="group relative" data-testid="template-card">
      <button type="button" onClick={onOpen} className="block w-full overflow-hidden rounded-2xl border border-border bg-surface text-start transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-card)]">
        <div className="relative">
          <Poster t={t} className="block aspect-[9/16] w-full" />
          <div className="absolute inset-x-2 top-2 flex items-start justify-between gap-1">
            {t.premium ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent-400 px-2 py-0.5 text-[0.68rem] font-bold text-[#3b1d04] shadow">
                <IconCrown size={12} /> ویژه
              </span>
            ) : (
              <span />
            )}
            {t.lock.locked ? (
              <span className="grid size-7 place-items-center rounded-full bg-black/55 text-white backdrop-blur" title={t.lock.messageFa ?? undefined}>
                <IconLock size={14} />
              </span>
            ) : null}
          </div>
          <span className="absolute inset-0 grid place-items-center bg-black/0 opacity-0 transition group-hover:bg-black/25 group-hover:opacity-100">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-sm font-bold text-slate-900 shadow">
              <IconEye size={16} /> پیش‌نمایش
            </span>
          </span>
        </div>
        <div className="p-2.5">
          <p className="truncate text-sm font-bold">{t.nameFa}</p>
          <p className="truncate text-xs text-fg-muted">
            {t.occasion ? OCCASION_LABELS_FA[t.occasion] : TEMPLATE_CATEGORY_LABELS_FA[t.category]}
            {t.priceTokens > 0 ? ` · ${faNum(t.priceTokens)} توکن` : ''}
          </p>
        </div>
      </button>
    </li>
  );
}

function TemplatePreview({ t, aspect }: { t: TemplateSummary; aspect: Aspect }) {
  const apis = useApis();
  const store = useMemo(() => createPlaybackStore(), []);
  const docRes = useResource(() => apis.workspace.templateDoc(t.id, aspect), [t.id, aspect, apis], { enabled: t.kind !== 'caption' });
  if (t.kind === 'caption' || docRes.error) {
    return <Poster t={t} className="mx-auto block h-full max-h-[60vh] w-auto rounded-xl" />;
  }
  if (!docRes.data) return <Skeleton className="mx-auto aspect-[9/16] h-[50vh] rounded-xl" />;
  return (
    <div className="flex flex-col gap-2">
      <div className="mx-auto w-full max-w-[22rem] overflow-hidden rounded-xl bg-black" style={{ aspectRatio: aspect.replace(':', ' / ') }}>
        <PreviewPlayer doc={docRes.data.doc} assets={{}} watermark={false} store={store} className="size-full" />
      </div>
      <PlayerControls store={store} compact />
    </div>
  );
}

function TemplateModal({ t, onClose }: { t: TemplateSummary | null; onClose: () => void }) {
  const apis = useApis();
  const router = useRouter();
  const { teamId } = useWorkspace();
  const { toast } = useFeedback();
  const [aspect, setAspect] = useState<Aspect>('9:16');
  const [busy, setBusy] = useState(false);
  const [shownId, setShownId] = useState<string | null>(null);
  if (t && t.id !== shownId) {
    setShownId(t.id);
    setAspect(t.aspects.includes('9:16') ? '9:16' : (t.aspects[0] ?? '9:16'));
  }

  const use = async () => {
    if (!t) return;
    setBusy(true);
    try {
      if (t.kind === 'caption') {
        const { project } = await apis.workspace.createProject(teamId, { title: `زیرنویس ${t.nameFa}`, aspect });
        router.push(`/editor/${project.id}?flow=captions&captionStyle=${encodeURIComponent(t.id)}`);
      } else {
        const { project } = await apis.workspace.createProject(teamId, { title: t.nameFa, aspect, templateId: t.id });
        router.push(`/editor/${project.id}`);
      }
    } catch (err) {
      toast(errorText(err), 'error');
      setBusy(false);
    }
  };

  return (
    <Modal open={Boolean(t)} onClose={onClose} title={t?.nameFa ?? ''} description={t?.descriptionFa} size="lg" testId="template-modal">
      {t ? (
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_16rem]">
          <TemplatePreview t={t} aspect={aspect} />
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="brand">{KIND_LABELS[t.kind]}</Badge>
              <Badge>{TEMPLATE_CATEGORY_LABELS_FA[t.category]}</Badge>
              {t.occasion ? <Badge tone="accent">{OCCASION_LABELS_FA[t.occasion]}</Badge> : null}
              {t.premium ? (
                <Badge tone="warning">
                  <IconCrown size={12} /> ویژه
                </Badge>
              ) : null}
            </div>
            {t.aspects.length > 1 ? (
              <div>
                <p className="mb-2 text-sm font-bold">ابعاد</p>
                <div className="flex flex-wrap gap-2">
                  {t.aspects.map((a) => (
                    <Chip key={a} active={aspect === a} onClick={() => setAspect(a)}>
                      {ASPECT_LABELS_FA[a]}
                    </Chip>
                  ))}
                </div>
              </div>
            ) : null}
            <p className="text-sm text-fg-muted">مدت پیش‌فرض: {faNum(t.defaultDurationSec)} ثانیه</p>
            {t.tags.length ? (
              <p className="flex flex-wrap gap-1.5 text-xs text-fg-muted">
                {t.tags.slice(0, 8).map((tag) => (
                  <span key={tag} className="rounded-md bg-surface-muted px-1.5 py-0.5">
                    #{tag}
                  </span>
                ))}
              </p>
            ) : null}
            <div className="mt-auto flex flex-col gap-2">
              {t.lock.locked ? (
                <>
                  <Alert tone="warning">{t.lock.messageFa ?? 'این قالب برای پلن شما قفل است.'}</Alert>
                  {t.lock.reason === 'purchase' && t.marketplaceId ? (
                    <LinkButton href={`/marketplace?item=${encodeURIComponent(t.marketplaceId)}`} variant="accent">
                      خرید از بازارچه ({faNum(t.priceTokens)} توکن)
                    </LinkButton>
                  ) : (
                    <LinkButton href="/billing" variant="accent">
                      <IconCrown size={16} /> ارتقا به پلن حرفه‌ای
                    </LinkButton>
                  )}
                </>
              ) : (
                <Button onClick={use} loading={busy} size="lg" data-testid="use-template">
                  استفاده از این قالب
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function TemplateLibrary() {
  const apis = useApis();
  const { teamId } = useWorkspace();
  const params = useSearchParams();
  const [category, setCategory] = useState<CategoryFilter>((params.get('category') as CategoryFilter | null) ?? 'all');
  const [kind, setKind] = useState<KindFilter>('all');
  const [occasion, setOccasion] = useState<Occasion | null>((params.get('occasion') as Occasion | null) ?? null);
  const [premiumOnly, setPremiumOnly] = useState(false);
  const [q, setQ] = useState(params.get('q') ?? '');
  const [selected, setSelected] = useState<TemplateSummary | null>(null);

  const meta = useResource(() => apis.workspace.templateCategories(), [apis]);
  const list = useResource(
    () =>
      apis.workspace.templates(
        {
          category: category === 'all' ? undefined : category,
          kind: kind === 'all' ? undefined : kind,
          occasion: occasion ?? undefined,
          premium: premiumOnly ? true : undefined,
          limit: 100,
        },
        teamId,
      ),
    [category, kind, occasion, premiumOnly, teamId, apis],
  );
  const items = useMemo(() => (list.data?.items ?? []).filter((t) => matchesTemplate(t, q)), [list.data, q]);
  const counts = useMemo(() => new Map(meta.data?.categories.map((c) => [c.key, c.count]) ?? []), [meta.data]);
  const occasions = meta.data?.occasions.filter((o) => o.count > 0) ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="کتابخانهٔ قالب"
        description="قالب‌های فروشگاهی، آموزشی و مناسبتی؛ پیش‌نمایش بگیرید و با یک کلیک پروژه بسازید."
        actions={
          <LinkButton href="/marketplace" variant="outline">
            بازارچهٔ قالب طراحان
          </LinkButton>
        }
      />
      <div className="flex flex-col gap-4">
        <div className="relative">
          <label htmlFor="tpl-search" className="sr-only">
            جست‌وجوی قالب
          </label>
          <IconSearch size={18} className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-fg-muted" />
          <Input id="tpl-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="جست‌وجو: نوروز، حراج، آموزش، کارائوکه…" className="h-12 ps-10 text-base" />
        </div>
        <Tabs
          label="دسته‌بندی"
          value={category}
          onChange={setCategory}
          options={CATEGORY_ORDER.filter((c) => c === 'all' || (counts.get(c) ?? 1) > 0).map((c) => ({
            value: c,
            label: c === 'all' ? 'همه' : TEMPLATE_CATEGORY_LABELS_FA[c],
            ...(c !== 'all' && counts.has(c) ? { count: counts.get(c) } : {}),
          }))}
        />
        <div className="flex flex-wrap items-center gap-2">
          {(Object.keys(KIND_LABELS) as KindFilter[]).map((k) => (
            <Chip key={k} active={kind === k} onClick={() => setKind(k)}>
              {KIND_LABELS[k]}
            </Chip>
          ))}
          <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
          <Chip active={premiumOnly} onClick={() => setPremiumOnly((v) => !v)}>
            <IconCrown size={14} /> فقط ویژه
          </Chip>
        </div>
        {occasions.length ? (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="مناسبت">
            <span className="text-sm font-bold text-fg-muted">مناسبت:</span>
            <Chip active={occasion === null} onClick={() => setOccasion(null)}>
              همه
            </Chip>
            {occasions.map((o) => (
              <Chip key={o.key} active={occasion === o.key} onClick={() => setOccasion(o.key)}>
                {o.nameFa}
                {o.active ? <span className="size-1.5 rounded-full bg-emerald-500" aria-label="فصل این مناسبت" /> : null}
              </Chip>
            ))}
          </div>
        ) : null}
      </div>

      {list.error ? <Alert tone="danger">{list.error}</Alert> : null}
      {list.loading && !list.data ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <li key={i}>
              <Skeleton className="aspect-[9/16] w-full rounded-2xl" />
            </li>
          ))}
        </ul>
      ) : items.length ? (
        <>
          <p className="text-sm text-fg-muted">{faNum(items.length)} قالب</p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
            {items.map((t) => (
              <TemplateCard key={t.id} t={t} onOpen={() => setSelected(t)} />
            ))}
          </ul>
        </>
      ) : list.data ? (
        <EmptyState icon={<IconTemplate size={26} />} title="قالبی پیدا نشد" body="فیلترها را تغییر دهید یا عبارت دیگری جست‌وجو کنید." />
      ) : null}
      <p className="text-center text-xs text-fg-muted">
        قالب اختصاصی می‌خواهید؟{' '}
        <Link href="/marketplace?tab=designer" className="font-bold text-brand-600 dark:text-brand-300">
          قالب طراحی کنید و بفروشید
        </Link>
      </p>
      <TemplateModal t={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
