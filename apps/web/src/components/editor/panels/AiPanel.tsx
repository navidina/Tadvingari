'use client';

/*
 * AI tools. Every tool shows its token estimate (from `POST /v1/ai/<op>/estimate`) before running,
 * handles 402 with a top-up CTA, and follows the job live (SSE). Video generation renders a free
 * preview first and only charges after the user confirms it.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatTokens, LANGUAGE_LABELS_FA, toPersianDigits, type AssetDto, type Language } from '@tadvingari/shared';
import { isApiError } from '@/lib/api';
import { createClipFromAsset } from '@/lib/timeline';
import { cn } from '@/lib/cn';
import { mainMediaClip } from '@/components/captions/TranscribeCard';
import { AiActionBar, JobProgress } from '../AiActionBar';
import type { AssetUrlInfo, VoiceOption } from '../api';
import { addClip, timelineContext } from '../doc-actions';
import { useEditor, type TrackedJob } from '../editor-context';
import { IconCaptions, IconChevronDown, IconMedia, IconSparkles, IconText, IconVolume, IconWand } from '../icons';
import { Button, inputClass, Segmented, useToast } from '../ui';
import { useAiOp } from '../use-ai-op';
import { loadVoices, pickVoice, voiceLabel } from '../voices';

type ToolId = 'tts' | 'director' | 'translate' | 'bg_remove' | 'image_gen' | 'cover' | 'video_gen';

const TOOLS: { id: ToolId; titleFa: string; descFa: string; icon: ReactNode }[] = [
  { id: 'tts', titleFa: 'صداگذاری با متن', descFa: 'متن را به گفتار طبیعی فارسی تبدیل کنید.', icon: <IconVolume size={20} /> },
  { id: 'director', titleFa: 'کارگردان هوشمند', descFa: 'بنویسید چه ویدیویی می‌خواهید؛ بقیه‌اش با ما.', icon: <IconWand size={20} /> },
  { id: 'translate', titleFa: 'ترجمه و دوبله', descFa: 'زیرنویس را ترجمه کنید یا ویدیو را دوبله کنید.', icon: <IconCaptions size={20} /> },
  { id: 'bg_remove', titleFa: 'حذف پس‌زمینهٔ تصویر', descFa: 'برای عکس محصول و لوگو.', icon: <IconMedia size={20} /> },
  { id: 'image_gen', titleFa: 'ساخت تصویر', descFa: 'از روی توضیح متنی تصویر بسازید.', icon: <IconSparkles size={20} /> },
  { id: 'cover', titleFa: 'ساخت کاور', descFa: 'کاور جذاب برای پست و آپارات.', icon: <IconText size={20} /> },
  { id: 'video_gen', titleFa: 'ساخت ویدیو با هوش مصنوعی', descFa: 'ابتدا یک پیش‌نمایش، سپس تأیید و ساخت.', icon: <IconSparkles size={20} /> },
];

export function AiPanel() {
  const [open, setOpen] = useState<ToolId | null>(null);
  return (
    <div className="flex flex-col gap-2.5" data-testid="ai-panel">
      <p className="text-xs leading-6 text-fg-muted">هزینهٔ هر ابزار پیش از اجرا نمایش داده می‌شود؛ اگر کار انجام نشود، توکنی کسر نمی‌شود.</p>
      {TOOLS.map((t) => {
        const expanded = open === t.id;
        return (
          <section key={t.id} className={cn('rounded-[var(--radius-card)] border bg-surface transition-colors', expanded ? 'border-primary/50 shadow-[var(--shadow-card)]' : 'border-border')} data-testid={`ai-tool-${t.id}`}>
            <h3>
              <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : t.id)} className="flex w-full items-center gap-3 p-3 text-start">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-700 dark:bg-brand-900/50 dark:text-brand-200">{t.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold">{t.titleFa}</span>
                  <span className="block truncate text-xs text-fg-muted">{t.descFa}</span>
                </span>
                <IconChevronDown size={18} className={cn('shrink-0 text-fg-muted transition-transform', expanded && 'rotate-180')} />
              </button>
            </h3>
            {expanded ? <div className="border-t border-border p-3">{renderTool(t.id)}</div> : null}
          </section>
        );
      })}
    </div>
  );
}

function renderTool(id: ToolId): ReactNode {
  switch (id) {
    case 'tts':
      return <TtsTool />;
    case 'director':
      return <DirectorTool />;
    case 'translate':
      return <TranslateTool />;
    case 'bg_remove':
      return <BgRemoveTool />;
    case 'image_gen':
      return <ImageGenTool />;
    case 'cover':
      return <CoverTool />;
    case 'video_gen':
      return <VideoGenTool />;
  }
}

// ---------------------------------------------------------------- shared bits

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5 text-xs font-medium text-fg-muted">
      {label}
      {children}
      {hint ? <span className="text-[11px] font-normal leading-5">{hint}</span> : null}
    </label>
  );
}

/**
 * Voice selector fed by `GET /v1/ai/voices?language=`. Picks the provider default when the
 * language changes; when the list cannot be loaded the request goes without a voice and the
 * provider uses its default.
 */
function VoicePicker({ language, value, onChange, testId }: { language: Language; value: string | null; onChange(voice: string | null): void; testId: string }) {
  const { api } = useEditor();
  const [state, setState] = useState<{ language: Language; voices: VoiceOption[] | null; failed: boolean }>({ language, voices: null, failed: false });
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  useEffect(() => {
    let alive = true;
    setState({ language, voices: null, failed: false });
    loadVoices(api, language).then(
      (voices) => {
        if (!alive) return;
        setState({ language, voices, failed: false });
        const next = pickVoice(voices, latest.current.value);
        if (next !== latest.current.value) latest.current.onChange(next);
      },
      () => {
        if (!alive) return;
        setState({ language, voices: [], failed: true });
        if (latest.current.value !== null) latest.current.onChange(null);
      },
    );
    return () => {
      alive = false;
    };
  }, [api, language]);

  const voices = state.language === language ? state.voices : null;
  if (voices && voices.length === 0) {
    return (
      <p className="text-[11px] leading-5 text-fg-muted" data-testid={`${testId}-voice-fallback`}>
        {state.failed ? 'فهرست صداها در دسترس نیست؛ صدای پیش‌فرض استفاده می‌شود.' : 'برای این زبان صدای دیگری نیست؛ صدای پیش‌فرض استفاده می‌شود.'}
      </p>
    );
  }
  return (
    <Field label="صدای گوینده">
      <select
        className={inputClass}
        value={voices ? (value ?? '') : ''}
        disabled={!voices}
        onChange={(e) => onChange(e.target.value || null)}
        data-testid={`${testId}-voice`}
        aria-busy={!voices}
      >
        {voices ? (
          voices.map((v) => (
            <option key={v.id} value={v.id}>
              {voiceLabel(v)}
            </option>
          ))
        ) : (
          <option value="">در حال بارگذاری صداها…</option>
        )}
      </select>
    </Field>
  );
}

/** Signed URLs for result assets (they are new, so not in the document's URL map yet). */
function useAssetInfo(ids: readonly string[]): Record<string, AssetUrlInfo> {
  const { api } = useEditor();
  const [map, setMap] = useState<Record<string, AssetUrlInfo>>({});
  const key = ids.join(',');
  useEffect(() => {
    if (!key) return;
    let alive = true;
    api
      .assetUrls(key.split(','))
      .then((r) => alive && setMap(r.assets))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [api, key]);
  return map;
}

/** Thumbnails of produced assets with «add to video». */
function ResultAssets({ ids, extra }: { ids: string[]; extra?: (id: string) => ReactNode }) {
  const { doc, apply, playback, library, setSelection, canEdit } = useEditor();
  const toast = useToast();
  const info = useAssetInfo(ids);
  const add = (id: string) => {
    const a = info[id];
    if (!a) return;
    const kind = a.kind === 'logo' ? 'image' : a.kind;
    if (kind !== 'image' && kind !== 'video' && kind !== 'audio') return;
    const r = addClip(doc, createClipFromAsset({ id, kind, nameFa: 'خروجی هوش مصنوعی', duration: a.durationSec }, playback.get().docTime), timelineContext(library, { [id]: a.durationSec }));
    if (!r.ok) return toast.show(r.messageFa, 'error');
    apply(r.doc, 'افزودن خروجی هوش مصنوعی');
    if (r.clipId) setSelection([r.clipId]);
    toast.show('به ویدیو اضافه شد.', 'success');
  };
  return (
    <ul className="grid grid-cols-2 gap-2" data-testid="ai-results">
      {ids.map((id) => {
        const a = info[id];
        const src = a?.thumbnailUrl ?? (a?.kind === 'image' ? a.url : null);
        return (
          <li key={id} className="flex flex-col gap-1.5">
            <div className="grid aspect-square place-items-center overflow-hidden rounded-lg bg-[conic-gradient(#e5e5e5_25%,#fff_0_50%,#e5e5e5_0_75%,#fff_0)] bg-[length:16px_16px]">
              {a?.kind === 'video' && a.url ? <video src={a.url} muted loop autoPlay playsInline className="size-full object-cover" /> : src ? <img src={src} alt="" className="size-full object-contain" /> : null}
            </div>
            <Button size="sm" variant="secondary" disabled={!canEdit || !a} onClick={() => add(id)}>
              افزودن به ویدیو
            </Button>
            {extra?.(id)}
          </li>
        );
      })}
    </ul>
  );
}

function outputOf<T>(job: TrackedJob): T {
  return (job.output ?? {}) as T;
}

// ---------------------------------------------------------------- tools

function TtsTool() {
  const { doc, project } = useEditor();
  const fromCaptions = useMemo(() => (doc.captions?.segments ?? []).map((s) => s.words.map((w) => w.text).join(' ')).join('\n'), [doc.captions]);
  const [text, setText] = useState('');
  const [language, setLanguage] = useState<Language>('fa');
  const [speed, setSpeed] = useState(1);
  const [voice, setVoice] = useState<string | null>(null);
  const body = useMemo(() => (text.trim() ? { text: text.trim(), language, speed, projectId: project.id, ...(voice ? { voice } : {}) } : null), [text, language, speed, project.id, voice]);
  const op = useAiOp('tts', body, `${text}:${language}:${speed}:${voice ?? ''}`, { flushFirst: true, estimateDelayMs: 400 });
  return (
    <div className="flex flex-col gap-3">
      <Field label="متن گفتار" hint={`${toPersianDigits(text.length)} نویسه`}>
        <textarea className={cn(inputClass, 'h-auto min-h-28 py-2 leading-7')} value={text} onChange={(e) => setText(e.target.value)} placeholder="مثلاً: سلام! امروز می‌خواهیم…" maxLength={20000} data-testid="tts-text" />
      </Field>
      {fromCaptions && !text ? (
        <button type="button" className="self-start text-xs font-semibold text-primary" onClick={() => setText(fromCaptions)}>
          استفاده از متن زیرنویس
        </button>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented<Language> ariaLabel="زبان" size="sm" value={language} onChange={setLanguage} options={(['fa', 'en', 'ar'] as const).map((l) => ({ value: l, label: LANGUAGE_LABELS_FA[l] }))} />
        <label className="flex items-center gap-2 text-xs text-fg-muted">
          سرعت
          <input type="range" min={0.75} max={1.5} step={0.05} dir="ltr" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="w-24 accent-[var(--primary)]" />
          <span className="w-8 tabular-nums">{toPersianDigits(speed.toFixed(2))}×</span>
        </label>
      </div>
      <VoicePicker language={language} value={voice} onChange={setVoice} testId="tts" />
      <AiActionBar state={op} labelFa="صداگذاری" runLabel="ساخت صدا و افزودن به پروژه" disabledReason={text.trim() ? null : 'ابتدا متن را بنویسید'} testId="tts" success={() => <span>صدا روی یک لایهٔ صوتی جدید اضافه شد.</span>} />
    </div>
  );
}

function DirectorTool() {
  const { doc, project } = useEditor();
  const [prompt, setPrompt] = useState('');
  const [duration, setDuration] = useState(30);
  const body = useMemo(() => (prompt.trim().length >= 5 ? { prompt: prompt.trim(), aspect: doc.aspect, projectId: project.id, targetDurationSec: duration } : null), [prompt, doc.aspect, project.id, duration]);
  const op = useAiOp('director', body, `${prompt}:${duration}:${doc.aspect}`, { flushFirst: true, estimateDelayMs: 500 });
  return (
    <div className="flex flex-col gap-3">
      <Field label="چه ویدیویی می‌خواهید؟" hint="محصول، مخاطب، لحن و پیام اصلی را بنویسید. نسخهٔ فعلی در تاریخچه می‌ماند و قابل بازگشت است.">
        <textarea className={cn(inputClass, 'h-auto min-h-28 py-2 leading-7')} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="یک ریلز ۳۰ ثانیه‌ای برای معرفی کافه‌مان با تخفیف نوروزی…" maxLength={2000} data-testid="director-prompt" />
      </Field>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-fg-muted">مدت</span>
        <Segmented<string> ariaLabel="مدت ویدیو" size="sm" value={String(duration)} onChange={(v) => setDuration(Number(v))} options={[15, 30, 60].map((s) => ({ value: String(s), label: `${toPersianDigits(s)} ثانیه` }))} />
      </div>
      <AiActionBar state={op} labelFa="کارگردان هوشمند" runLabel="ساخت ویدیو" disabledReason={body ? null : 'توضیح کوتاهی بنویسید'} testId="director" success={() => <span>طرح جدید روی پروژه اعمال شد؛ با «واگرد» یا تاریخچهٔ نسخه‌ها برمی‌گردد.</span>} />
    </div>
  );
}

function TranslateTool() {
  const { doc, project } = useEditor();
  const [mode, setMode] = useState<'translate' | 'dub'>('translate');
  const [target, setTarget] = useState<Language>('en');
  const [voice, setVoice] = useState<string | null>(null);
  const hasCaptions = !!doc.captions?.segments.length;
  const media = mainMediaClip(doc);
  const translateBody = useMemo(() => (mode === 'translate' && hasCaptions ? { projectId: project.id, sourceLanguage: 'fa', targetLanguage: target, applyToProject: true } : null), [mode, hasCaptions, project.id, target]);
  const dubBody = useMemo(
    () => (mode === 'dub' && media ? { assetId: media.assetId, projectId: project.id, sourceLanguage: 'fa', targetLanguage: target, ...(voice ? { voice } : {}) } : null),
    [mode, media, project.id, target, voice],
  );
  const translate = useAiOp('translate', translateBody, `${mode}:${target}:${hasCaptions}`, { flushFirst: true });
  const dub = useAiOp('dub', dubBody, `${mode}:${target}:${media?.assetId ?? ''}:${voice ?? ''}`, { flushFirst: true });
  return (
    <div className="flex flex-col gap-3">
      <Segmented<'translate' | 'dub'>
        ariaLabel="نوع"
        value={mode}
        onChange={setMode}
        className="self-start"
        options={[
          { value: 'translate', label: 'ترجمهٔ زیرنویس' },
          { value: 'dub', label: 'دوبلهٔ صدا' },
        ]}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-fg-muted">از فارسی به</span>
        <Segmented<Language> ariaLabel="زبان مقصد" size="sm" value={target} onChange={setTarget} options={(['en', 'ar'] as const).map((l) => ({ value: l, label: LANGUAGE_LABELS_FA[l] }))} />
      </div>
      {mode === 'translate' ? (
        <AiActionBar state={translate} labelFa="ترجمهٔ زیرنویس" runLabel="ترجمه کن" disabledReason={hasCaptions ? null : 'ابتدا زیرنویس بسازید'} testId="translate" success={() => <span>زیرنویس ترجمه‌شده جایگزین شد؛ با «واگرد» برمی‌گردد.</span>} />
      ) : (
        <>
          <VoicePicker language={target} value={voice} onChange={setVoice} testId="dub" />
          <AiActionBar state={dub} labelFa="دوبله" runLabel="دوبله کن" disabledReason={media ? null : 'ابتدا ویدیو اضافه کنید'} testId="dub" success={() => <span>صدای دوبله روی لایهٔ صوتی جدید اضافه شد.</span>} />
        </>
      )}
    </div>
  );
}

function ImagePicker({ value, onChange, images, label, optional }: { value: string; onChange(id: string): void; images: readonly AssetDto[]; label: string; optional?: boolean }) {
  return (
    <Field label={label}>
      {images.length ? (
        <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{optional ? 'بدون تصویر' : 'یک تصویر انتخاب کنید'}</option>
          {images.map((a) => (
            <option key={a.id} value={a.id}>
              {a.filename}
            </option>
          ))}
        </select>
      ) : (
        <span className="rounded-lg bg-surface-muted p-2.5 text-[11px] font-normal leading-5">هنوز تصویری در کتابخانه ندارید؛ از بخش «رسانه» بارگذاری کنید.</span>
      )}
    </Field>
  );
}

function useLibraryImages() {
  const { library } = useEditor();
  return useMemo(() => library.filter((a) => a.status === 'ready' && (a.kind === 'image' || a.kind === 'logo')), [library]);
}

function BgRemoveTool() {
  const images = useLibraryImages();
  const [assetId, setAssetId] = useState('');
  const body = useMemo(() => (assetId ? { assetId } : null), [assetId]);
  const op = useAiOp('bg_remove', body, assetId);
  return (
    <div className="flex flex-col gap-3">
      <ImagePicker label="تصویر" value={assetId} onChange={setAssetId} images={images} />
      <AiActionBar state={op} labelFa="حذف پس‌زمینه" runLabel="حذف پس‌زمینه" disabledReason={assetId ? null : 'تصویر را انتخاب کنید'} testId="bg-remove" success={(job) => <ResultAssets ids={[outputOf<{ assetId: string }>(job).assetId].filter(Boolean)} />} />
    </div>
  );
}

function ImageGenTool() {
  const { doc } = useEditor();
  const [prompt, setPrompt] = useState('');
  const [count, setCount] = useState(1);
  const body = useMemo(() => (prompt.trim().length >= 3 ? { prompt: prompt.trim(), aspect: doc.aspect, count } : null), [prompt, doc.aspect, count]);
  const op = useAiOp('image_gen', body, `${prompt}:${count}:${doc.aspect}`, { estimateDelayMs: 400 });
  return (
    <div className="flex flex-col gap-3">
      <Field label="توضیح تصویر">
        <textarea className={cn(inputClass, 'h-auto min-h-20 py-2 leading-7')} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="سفرهٔ هفت‌سین با نور گرم صبحگاهی…" maxLength={2000} />
      </Field>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-fg-muted">تعداد</span>
        <Segmented<string> ariaLabel="تعداد تصویر" size="sm" value={String(count)} onChange={(v) => setCount(Number(v))} options={[1, 2, 4].map((n) => ({ value: String(n), label: toPersianDigits(n) }))} />
      </div>
      <AiActionBar state={op} labelFa="ساخت تصویر" runLabel="بساز" disabledReason={body ? null : 'توضیح تصویر را بنویسید'} testId="image-gen" success={(job) => <ResultAssets ids={outputOf<{ assetIds?: string[] }>(job).assetIds ?? []} />} />
    </div>
  );
}

function CoverTool() {
  const { doc, project, api, setProject } = useEditor();
  const toast = useToast();
  const [title, setTitle] = useState(project.title);
  const [subtitle, setSubtitle] = useState('');
  const media = mainMediaClip(doc);
  const body = useMemo(
    () => (title.trim() ? { title: title.trim(), ...(subtitle.trim() ? { subtitle: subtitle.trim() } : {}), aspect: doc.aspect, projectId: project.id, ...(media ? { assetId: media.assetId } : {}) } : null),
    [title, subtitle, doc.aspect, project.id, media],
  );
  const op = useAiOp('cover', body, `${title}:${subtitle}:${doc.aspect}:${media?.assetId ?? ''}`, { estimateDelayMs: 400 });
  const setAsThumb = async (assetId: string) => {
    try {
      const r = await api.setThumbnail(project.id, assetId);
      setProject(r.project);
      toast.show('کاور پروژه تنظیم شد.', 'success');
    } catch (err) {
      toast.show(isApiError(err) ? err.messageFa : 'تنظیم کاور انجام نشد.', 'error');
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <Field label="عنوان کاور">
        <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
      </Field>
      <Field label="زیرعنوان (اختیاری)">
        <input className={inputClass} value={subtitle} onChange={(e) => setSubtitle(e.target.value)} maxLength={200} />
      </Field>
      <AiActionBar
        state={op}
        labelFa="ساخت کاور"
        runLabel="ساخت کاور"
        disabledReason={title.trim() ? null : 'عنوان را بنویسید'}
        testId="cover"
        success={(job) => {
          const id = outputOf<{ assetId?: string }>(job).assetId;
          return id ? (
            <ResultAssets
              ids={[id]}
              extra={(aid) => (
                <Button size="sm" variant="ghost" onClick={() => void setAsThumb(aid)}>
                  کاور پروژه شود
                </Button>
              )}
            />
          ) : null;
        }}
      />
    </div>
  );
}

function VideoGenTool() {
  const { api, trackJob, clearJob, refreshWallet } = useEditor();
  const toast = useToast();
  const images = useLibraryImages();
  const [prompt, setPrompt] = useState('');
  const [duration, setDuration] = useState<5 | 10>(5);
  const [imageAssetId, setImageAssetId] = useState('');
  const [confirming, setConfirming] = useState(false);
  const body = useMemo(() => (prompt.trim().length >= 3 ? { prompt: prompt.trim(), durationSec: duration, ...(imageAssetId ? { imageAssetId } : {}) } : null), [prompt, duration, imageAssetId]);
  const op = useAiOp('video_gen', body, `${prompt}:${duration}:${imageAssetId}`, { estimateDelayMs: 400 });
  const job = op.job;
  const awaiting = job?.status === 'awaiting_confirmation';
  const previewId = awaiting ? outputOf<{ previewAssetId?: string }>(job).previewAssetId : undefined;

  const confirm = async () => {
    if (!job) return;
    setConfirming(true);
    try {
      const r = await api.confirmJob(job.jobId);
      trackJob(r.job, r.reservedTokens);
      void refreshWallet();
    } catch (err) {
      toast.show(isApiError(err) ? err.messageFa : 'تأیید انجام نشد؛ دوباره تلاش کنید.', 'error', isApiError(err) && err.status === 402 ? { label: 'خرید توکن', href: '/wallet' } : undefined);
    } finally {
      setConfirming(false);
    }
  };
  const discard = async () => {
    if (!job) return;
    await api.cancelJob(job.jobId).catch(() => undefined);
    clearJob('video_gen');
  };

  return (
    <div className="flex flex-col gap-3">
      <Field label="توضیح ویدیو">
        <textarea className={cn(inputClass, 'h-auto min-h-20 py-2 leading-7')} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="شکوفه‌های بهاری که آرام در باد تکان می‌خورند…" maxLength={2000} disabled={awaiting} />
      </Field>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-fg-muted">مدت</span>
        <Segmented<string> ariaLabel="مدت" size="sm" value={String(duration)} disabled={awaiting} onChange={(v) => setDuration(v === '10' ? 10 : 5)} options={[5, 10].map((s) => ({ value: String(s), label: `${toPersianDigits(s)} ثانیه` }))} />
      </div>
      <ImagePicker label="تصویر شروع (اختیاری)" value={imageAssetId} onChange={setImageAssetId} images={images} optional />
      {awaiting && job ? (
        <div className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-brand-50 p-3 dark:bg-brand-950/30" data-testid="video-gen-confirm">
          <p className="text-sm font-bold">پیش‌نمایش آماده است</p>
          {previewId ? <PreviewStill id={previewId} /> : null}
          <p className="text-xs leading-6 text-fg-muted">
            با تأیید، ساخت ویدیو شروع و {formatTokens(op.estimate?.tokens ?? 0)} از کیف پول رزرو می‌شود. اگر ساخت انجام نشود، توکن‌ها برمی‌گردند.
          </p>
          <div className="flex gap-2">
            <Button variant="primary" className="flex-1 justify-center" loading={confirming} onClick={() => void confirm()} data-testid="video-gen-confirm-run">
              تأیید و ساخت
            </Button>
            <Button variant="secondary" onClick={() => void discard()}>
              انصراف
            </Button>
          </div>
        </div>
      ) : job?.status === 'running' || job?.status === 'queued' ? (
        <JobProgress job={job} labelFa="ساخت ویدیو" onCancel={() => void api.cancelJob(job.jobId).catch(() => undefined)} />
      ) : (
        <AiActionBar
          state={op}
          labelFa="ساخت ویدیو"
          runLabel={op.estimate?.previewTokens ? `ساخت پیش‌نمایش (${formatTokens(op.estimate.previewTokens)})` : 'ساخت پیش‌نمایش رایگان'}
          disabledReason={body ? null : 'توضیح ویدیو را بنویسید'}
          testId="video-gen"
          success={(j) => <ResultAssets ids={[outputOf<{ assetId?: string }>(j).assetId ?? ''].filter(Boolean)} />}
        />
      )}
    </div>
  );
}

function PreviewStill({ id }: { id: string }) {
  const info = useAssetInfo([id])[id];
  const src = info?.thumbnailUrl ?? info?.url;
  return <div className="grid aspect-video place-items-center overflow-hidden rounded-lg bg-surface-muted">{src ? <img src={src} alt="پیش‌نمایش" className="size-full object-cover" /> : null}</div>;
}
