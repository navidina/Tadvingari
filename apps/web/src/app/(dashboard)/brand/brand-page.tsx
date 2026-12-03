'use client';

import { useMemo, useState } from 'react';
import { FONT_FAMILIES } from '@tadvingari/shared';
import { createEditorApi } from '@/components/editor/api';
import { uploadAsset } from '@/components/editor/upload';
import { errorText, useResource } from '@/components/account/use-resource';
import { useApis, useWorkspace } from '@/components/account/workspace';
import { faNum } from '@/components/ui/format';
import { IconCheck, IconPalette, IconPlus, IconTrash, IconUpload } from '@/components/ui/icons';
import { useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, LinkButton, PageHeader, Select, Skeleton, Switch } from '@/components/ui/primitives';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import { LOGO_POSITIONS, type BrandKitBody, type BrandKitView, type LogoPosition } from '@/lib/api/teams';
import { normalizeHex } from '@/components/account/validators';

export { normalizeHex };

const POSITION_LABELS: Record<LogoPosition, string> = { 'top-left': 'بالا چپ', 'top-right': 'بالا راست', 'bottom-left': 'پایین چپ', 'bottom-right': 'پایین راست' };
const FONT_LABELS: Record<string, string> = { Vazirmatn: 'وزیرمتن', Shabnam: 'شبنم', Sahel: 'ساحل', Samim: 'صمیم' };

interface Draft {
  id: string | null;
  name: string;
  logoAssetId: string | null;
  logoUrl: string | null;
  colors: string[];
  heading: string;
  body: string;
  logoPosition: LogoPosition;
  isDefault: boolean;
}

function toDraft(k: BrandKitView | null): Draft {
  return {
    id: k?.id ?? null,
    name: k?.name ?? 'کیت برند من',
    logoAssetId: k?.logo?.assetId ?? null,
    logoUrl: k?.logo?.thumbnailUrl ?? k?.logo?.url ?? null,
    colors: k?.colors.length ? k.colors : ['#6d28d9', '#f59e0b', '#ffffff'],
    heading: k?.fonts.heading?.family ?? 'Vazirmatn',
    body: k?.fonts.body?.family ?? 'Vazirmatn',
    logoPosition: k?.logoPosition ?? 'top-right',
    isDefault: k?.isDefault ?? true,
  };
}

function BrandPreview({ d }: { d: Draft }) {
  const [primary = '#6d28d9', secondary = '#f59e0b', tertiary = '#ffffff'] = d.colors;
  const pos = { 'top-left': 'top-3 left-3', 'top-right': 'top-3 right-3', 'bottom-left': 'bottom-3 left-3', 'bottom-right': 'bottom-3 right-3' }[d.logoPosition];
  return (
    <div className="relative mx-auto aspect-[9/16] w-full max-w-[15rem] overflow-hidden rounded-2xl shadow-xl" style={{ background: `linear-gradient(160deg, ${primary}, ${secondary})` }} aria-label="پیش‌نمایش کیت برند">
      <div className={cn('absolute grid size-12 place-items-center overflow-hidden rounded-xl bg-white/90 text-xs font-black text-slate-800', pos)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {d.logoUrl ? <img src={d.logoUrl} alt="لوگو" className="size-full object-contain" /> : 'لوگو'}
      </div>
      <div className="absolute inset-x-4 bottom-16 flex flex-col gap-2 text-center">
        <p className="text-2xl font-black leading-snug" style={{ color: tertiary, fontFamily: `${d.heading}, var(--font-vazirmatn)` }}>
          حراج بهاره
        </p>
        <p className="text-sm" style={{ color: tertiary, opacity: 0.9, fontFamily: `${d.body}, var(--font-vazirmatn)` }}>
          تا ۴۰٪ تخفیف روی همهٔ محصولات
        </p>
        <span className="mx-auto mt-2 rounded-full px-4 py-1.5 text-sm font-bold" style={{ background: tertiary, color: primary }}>
          خرید کنید
        </span>
      </div>
    </div>
  );
}

function Editor({ kit, onSaved, onCancel }: { kit: BrandKitView | null; onSaved: () => void; onCancel: () => void }) {
  const apis = useApis();
  const { client } = useAuth();
  const { teamId } = useWorkspace();
  const { toast } = useFeedback();
  const editorApi = useMemo(() => createEditorApi(client), [client]);
  const [d, setD] = useState<Draft>(() => toDraft(kit));
  const [newColor, setNewColor] = useState('#10b981');
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (d.name.trim().length < 1) return setError('نام کیت را وارد کنید.');
    setBusy(true);
    setError(null);
    const body: BrandKitBody = {
      name: d.name.trim(),
      logoAssetId: d.logoAssetId,
      colors: d.colors,
      fonts: { heading: { family: d.heading }, body: { family: d.body } },
      logoPosition: d.logoPosition,
      isDefault: d.isDefault,
    };
    try {
      if (d.id) await apis.brandKits.update(d.id, body);
      else await apis.brandKits.create(teamId, body);
      toast('کیت برند ذخیره شد.', 'success');
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <Card className="flex flex-col gap-5 p-5">
        <Field label="نام کیت" htmlFor="kit-name">
          <Input id="kit-name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} maxLength={80} />
        </Field>

        <div>
          <p className="mb-2 text-sm font-bold">لوگو</p>
          <div className="flex flex-wrap items-center gap-3">
            <span className="grid size-16 place-items-center overflow-hidden rounded-xl border border-border bg-surface-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {d.logoUrl ? <img src={d.logoUrl} alt="لوگوی فعلی" className="size-full object-contain" /> : <IconPalette className="text-fg-muted" />}
            </span>
            <label className={cn('inline-flex h-10 cursor-pointer items-center gap-2 rounded-[var(--radius-control)] border border-border px-4 text-sm font-bold hover:bg-surface-muted', uploading && 'pointer-events-none opacity-60')}>
              <IconUpload size={16} /> {uploading ? 'در حال بارگذاری…' : d.logoAssetId ? 'تغییر لوگو' : 'بارگذاری لوگو'}
              <input
                type="file"
                accept="image/png,image/svg+xml,image/webp,image/jpeg"
                className="sr-only"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setUploading(true);
                  try {
                    const asset = await uploadAsset(editorApi, file, { kind: 'logo', teamId });
                    setD((x) => ({ ...x, logoAssetId: asset.id, logoUrl: asset.thumbnailUrl ?? asset.url ?? URL.createObjectURL(file) }));
                  } catch (err) {
                    toast(errorText(err), 'error');
                  } finally {
                    setUploading(false);
                  }
                }}
              />
            </label>
            {d.logoAssetId ? (
              <Button variant="ghost" size="sm" onClick={() => setD({ ...d, logoAssetId: null, logoUrl: null })}>
                حذف
              </Button>
            ) : null}
          </div>
          <p className="mt-1.5 text-xs text-fg-muted">PNG شفاف یا SVG بهترین نتیجه را می‌دهد.</p>
        </div>

        <fieldset>
          <legend className="mb-2 text-sm font-bold">رنگ‌ها ({faNum(d.colors.length)} از ۱۰)</legend>
          <ul className="flex flex-wrap gap-2">
            {d.colors.map((c, i) => (
              <li key={`${c}-${i}`} className="flex items-center gap-1.5 rounded-full border border-border bg-surface py-1 ps-1 pe-2">
                <label className="relative size-7 cursor-pointer overflow-hidden rounded-full ring-1 ring-black/10" style={{ background: c }}>
                  <span className="sr-only">رنگ {faNum(i + 1)}</span>
                  <input type="color" value={c} onChange={(e) => setD({ ...d, colors: d.colors.map((x, j) => (j === i ? e.target.value : x)) })} className="absolute inset-0 cursor-pointer opacity-0" />
                </label>
                <span className="ltr-nums text-xs font-medium" dir="ltr">
                  {c}
                </span>
                <button type="button" aria-label={`حذف رنگ ${c}`} onClick={() => setD({ ...d, colors: d.colors.filter((_, j) => j !== i) })} className="text-fg-muted hover:text-danger">
                  <IconTrash size={14} />
                </button>
              </li>
            ))}
            {d.colors.length < 10 ? (
              <li className="flex items-center gap-1.5">
                <Input aria-label="کد رنگ جدید" dir="ltr" value={newColor} onChange={(e) => setNewColor(e.target.value)} className="h-9 w-28" />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const hex = normalizeHex(newColor);
                    if (!hex) return toast('کد رنگ معتبر نیست (مثلاً ‎#10b981).', 'error');
                    setD({ ...d, colors: [...d.colors, hex] });
                  }}
                >
                  <IconPlus size={14} /> افزودن
                </Button>
              </li>
            ) : null}
          </ul>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="فونت تیتر" htmlFor="kit-heading">
            <Select id="kit-heading" value={d.heading} onChange={(e) => setD({ ...d, heading: e.target.value })}>
              {FONT_FAMILIES.map((f) => (
                <option key={f} value={f}>
                  {FONT_LABELS[f] ?? f}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="فونت متن" htmlFor="kit-body">
            <Select id="kit-body" value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })}>
              {FONT_FAMILIES.map((f) => (
                <option key={f} value={f}>
                  {FONT_LABELS[f] ?? f}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="جای لوگو در ویدیو" htmlFor="kit-pos">
            <Select id="kit-pos" value={d.logoPosition} onChange={(e) => setD({ ...d, logoPosition: e.target.value as LogoPosition })}>
              {LOGO_POSITIONS.map((p) => (
                <option key={p} value={p}>
                  {POSITION_LABELS[p]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Switch checked={d.isDefault} onChange={(v) => setD({ ...d, isDefault: v })} label="کیت پیش‌فرض" description="در پروژه‌های جدید و قالب‌ها به‌طور خودکار اعمال شود." />
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onCancel}>
            انصراف
          </Button>
          <Button onClick={save} loading={busy}>
            ذخیرهٔ کیت برند
          </Button>
        </div>
      </Card>
      <div className="lg:sticky lg:top-24 lg:self-start">
        <p className="mb-2 text-center text-sm font-bold text-fg-muted">پیش‌نمایش</p>
        <BrandPreview d={d} />
      </div>
    </div>
  );
}

export function BrandPage() {
  const apis = useApis();
  const { teamId, team } = useWorkspace();
  const { toast, confirm } = useFeedback();
  const res = useResource(() => apis.brandKits.list(teamId), [teamId, apis]);
  const [editing, setEditing] = useState<BrandKitView | null | 'new'>(null);

  if (res.errorCode === 'PLAN_REQUIRED' || res.errorCode === 'PLAN_LIMIT') {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="کیت برند" />
        <EmptyState
          icon={<IconPalette size={26} />}
          title="کیت برند در پلن کسب‌وکار"
          body="لوگو، رنگ و فونت برندتان را یک بار تعریف کنید تا در همهٔ ویدیوهای تیم خودکار اعمال شود."
          action={<LinkButton href="/billing?plan=business" variant="accent">ارتقا به کسب‌وکار</LinkButton>}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="کیت برند"
        description={team ? `هویت بصری تیم «${team.name}»` : 'هویت بصری برند شما در همهٔ ویدیوها'}
        actions={
          editing === null ? (
            <Button onClick={() => setEditing('new')}>
              <IconPlus size={16} /> کیت جدید
            </Button>
          ) : null
        }
      />
      {res.error && !res.errorCode?.startsWith('PLAN') ? <Alert tone="danger">{res.error}</Alert> : null}
      {editing !== null ? (
        <Editor
          kit={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void res.reload();
          }}
        />
      ) : res.loading && !res.data ? (
        <Skeleton className="h-40 w-full rounded-2xl" />
      ) : res.data?.items.length ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {res.data.items.map((k) => (
            <li key={k.id}>
              <Card className="flex flex-col gap-4 p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <span className="grid size-12 place-items-center overflow-hidden rounded-xl border border-border bg-surface-muted">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {k.logo?.thumbnailUrl || k.logo?.url ? <img src={k.logo.thumbnailUrl ?? k.logo.url ?? ''} alt="" className="size-full object-contain" /> : <IconPalette className="text-fg-muted" />}
                    </span>
                    <div>
                      <p className="font-bold">{k.name}</p>
                      <p className="text-xs text-fg-muted">
                        {FONT_LABELS[k.fonts.heading?.family ?? ''] ?? k.fonts.heading?.family ?? 'وزیرمتن'} / {FONT_LABELS[k.fonts.body?.family ?? ''] ?? k.fonts.body?.family ?? 'وزیرمتن'}
                      </p>
                    </div>
                  </div>
                  {k.isDefault ? (
                    <Badge tone="success">
                      <IconCheck size={12} /> پیش‌فرض
                    </Badge>
                  ) : null}
                </div>
                <div className="flex gap-1.5">
                  {k.colors.map((c) => (
                    <span key={c} className="h-8 flex-1 rounded-lg ring-1 ring-black/10" style={{ background: c }} title={c} />
                  ))}
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setEditing(k)}>
                    ویرایش
                  </Button>
                  {!k.isDefault ? (
                    <Button size="sm" variant="ghost" onClick={async () => { await apis.brandKits.update(k.id, { isDefault: true }).catch((e: unknown) => toast(errorText(e), 'error')); void res.reload(); }}>
                      پیش‌فرض کن
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ms-auto text-danger"
                    onClick={async () => {
                      if (!(await confirm({ title: `حذف «${k.name}»؟`, confirmLabel: 'حذف', danger: true }))) return;
                      try {
                        await apis.brandKits.remove(k.id);
                        void res.reload();
                      } catch (err) {
                        toast(errorText(err), 'error');
                      }
                    }}
                  >
                    حذف
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<IconPalette size={26} />} title="هنوز کیت برندی نساخته‌اید" body="لوگو، رنگ‌ها و فونت‌ها را یک‌بار تعریف کنید." action={<Button onClick={() => setEditing('new')}>ساخت کیت برند</Button>} />
      )}
    </div>
  );
}
