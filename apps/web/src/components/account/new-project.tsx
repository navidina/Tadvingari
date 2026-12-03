'use client';

/*
 * "New project" entry points of the dashboard: upload → auto-subtitles (editor caption flow),
 * blank project, start from template, smart director prompt, text/product link → video and
 * long video → shorts. AI flows show the token estimate first, then run and follow the job live.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { AiJobType, Aspect } from '@tadvingari/shared';
import { createEditorApi } from '@/components/editor/api';
import { watchJob, type JobSnapshot } from '@/components/editor/jobs';
import { uploadAsset } from '@/components/editor/upload';
import { isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import type { AiEstimate } from '@/lib/api/workspace';
import { ASPECT_LABELS_FA, faNum } from '../ui/format';
import { IconCaptions, IconCoin, IconLink, IconPlus, IconScissors, IconSparkles, IconTemplate, IconUpload } from '../ui/icons';
import { Modal, useFeedback } from '../ui/overlay';
import { Alert, Button, Field, Input, Select, Textarea } from '../ui/primitives';
import { useShell } from './dashboard-shell';
import { errorText } from './use-resource';
import { useApis, useWorkspace } from './workspace';
import { projectFromOutput } from './job-state';

export { projectFromOutput };

const ASPECTS: Aspect[] = ['9:16', '1:1', '16:9'];

type Flow = 'director' | 'text' | 'shorts' | 'blank' | null;


function ChoiceCard({ icon, title, body, onClick, href, tone, testId, badge }: { icon: ReactNode; title: string; body: string; onClick?: () => void; href?: string; tone: string; testId: string; badge?: ReactNode }) {
  const inner = (
    <>
      <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl text-white shadow-md', tone)}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 font-bold">
          {title} {badge}
        </span>
        <span className="mt-0.5 block text-xs leading-6 text-fg-muted">{body}</span>
      </span>
    </>
  );
  const cls = 'flex items-start gap-3 rounded-2xl border border-border bg-surface p-4 text-start transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-[var(--shadow-card)] dark:hover:border-brand-700';
  return href ? (
    <Link href={href} className={cls} data-testid={testId}>
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={cls} data-testid={testId}>
      {inner}
    </button>
  );
}

function AiBadge() {
  return <span className="rounded-full bg-accent-100 px-1.5 py-0.5 text-[0.65rem] font-bold text-accent-800 dark:bg-accent-900/40 dark:text-accent-200">هوش مصنوعی</span>;
}

interface RunState {
  phase: 'form' | 'estimating' | 'estimate' | 'running' | 'done' | 'failed';
  estimate?: AiEstimate;
  job?: JobSnapshot;
  error?: string | null;
}

/** Estimate → run → follow an AI op that produces a project. */
function useAiFlow(op: AiJobType) {
  const apis = useApis();
  const { client } = useAuth();
  const { teamId } = useWorkspace();
  const { reloadWallet } = useShell();
  const editorApi = useMemo(() => createEditorApi(client), [client]);
  const [state, setState] = useState<RunState>({ phase: 'form' });
  const stopRef = useRef<(() => void) | null>(null);

  const estimate = async (body: Record<string, unknown>) => {
    setState({ phase: 'estimating' });
    try {
      const est = await apis.workspace.estimateAi(teamId, op, body);
      setState({ phase: 'estimate', estimate: est });
    } catch (err) {
      setState({ phase: 'form', error: errorText(err) });
    }
  };

  const run = async (body: Record<string, unknown>) => {
    setState((s) => ({ ...s, phase: 'running', error: null }));
    try {
      const { job } = await apis.workspace.runAi(teamId, op, body);
      void reloadWallet();
      setState((s) => ({ ...s, job: { jobId: job.id, status: job.status, progress: job.progress } }));
      stopRef.current = watchJob(editorApi, job.id, {
        onUpdate: (snap) => setState((s) => ({ ...s, job: snap })),
        onDone: (snap) => {
          void reloadWallet();
          setState((s) => ({ ...s, job: snap, phase: snap.status === 'succeeded' ? 'done' : 'failed', error: snap.error?.messageFa ?? (snap.status === 'canceled' ? 'کار لغو شد.' : null) }));
        },
      });
    } catch (err) {
      setState((s) => ({ ...s, phase: 'estimate', error: isApiError(err) && err.code === 'INSUFFICIENT_TOKENS' ? 'موجودی توکن کافی نیست؛ ابتدا کیف پول را شارژ کنید.' : errorText(err) }));
    }
  };

  const reset = () => {
    stopRef.current?.();
    stopRef.current = null;
    setState({ phase: 'form' });
  };

  return { state, estimate, run, reset, setState };
}

function EstimatePanel({ estimate }: { estimate: AiEstimate }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-accent-200 bg-accent-50 p-4 text-sm dark:border-accent-800 dark:bg-accent-900/20" data-testid="ai-estimate">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 font-bold">
          <IconCoin size={18} /> هزینهٔ این کار
        </span>
        <span className="text-lg font-black">{faNum(estimate.tokens)} توکن</span>
      </div>
      <div className="flex items-center justify-between text-fg-muted">
        <span>موجودی قابل استفاده</span>
        <span>{faNum(estimate.available)} توکن</span>
      </div>
      {!estimate.sufficient ? (
        <Alert tone="warning" action={<Link href="/wallet" className="font-bold underline">خرید توکن</Link>}>
          موجودی کافی نیست.
        </Alert>
      ) : null}
    </div>
  );
}

function ProgressPanel({ job }: { job: JobSnapshot | undefined }) {
  const pct = Math.round(job?.progress ?? 0);
  return (
    <div className="flex flex-col gap-2 py-2" aria-live="polite">
      <div className="flex items-center justify-between text-sm">
        <span className="font-bold">{job?.messageFa ?? 'در حال ساخت ویدیو…'}</span>
        <span className="text-fg-muted">{faNum(pct)}٪</span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-gradient-to-l from-brand-400 to-brand-600 transition-[width] duration-500" style={{ width: `${Math.max(4, pct)}%` }} />
      </div>
      <p className="text-xs text-fg-muted">می‌توانید این پنجره را ببندید؛ پیشرفت در فهرست «کارها» هم دیده می‌شود.</p>
    </div>
  );
}

function AiFlowModal({
  open,
  onClose,
  op,
  title,
  description,
  form,
  body,
  valid,
  onBeforeEstimate,
}: {
  open: boolean;
  onClose: () => void;
  op: AiJobType;
  title: string;
  description: string;
  form: ReactNode;
  body: () => Record<string, unknown> | null;
  valid: boolean;
  /** Runs before estimating (e.g. uploads a file) and may extend the body. */
  onBeforeEstimate?: () => Promise<Record<string, unknown> | null>;
}) {
  const router = useRouter();
  const flow = useAiFlow(op);
  const [preparing, setPreparing] = useState(false);
  const extra = useRef<Record<string, unknown>>({});
  const { state } = flow;

  const close = () => {
    flow.reset();
    extra.current = {};
    onClose();
  };

  const onEstimate = async () => {
    if (onBeforeEstimate) {
      setPreparing(true);
      try {
        const add = await onBeforeEstimate();
        if (!add) return;
        extra.current = add;
      } catch (err) {
        flow.setState({ phase: 'form', error: errorText(err) });
        return;
      } finally {
        setPreparing(false);
      }
    }
    const b = body();
    if (b) await flow.estimate({ ...b, ...extra.current });
  };

  const projectId = state.phase === 'done' ? projectFromOutput(state.job?.output) : null;

  return (
    <Modal open={open} onClose={close} title={title} description={description} size="md">
      <div className="flex flex-col gap-4">
        {state.phase === 'form' || state.phase === 'estimating' ? form : null}
        {state.estimate && (state.phase === 'estimate' || state.phase === 'running') ? <EstimatePanel estimate={state.estimate} /> : null}
        {state.phase === 'running' && state.job ? <ProgressPanel job={state.job} /> : null}
        {state.phase === 'done' ? (
          <Alert tone="success" title="ویدیو آماده است!">
            پیش‌نویس در ویرایشگر باز می‌شود و می‌توانید متن، موسیقی و زمان‌بندی را تغییر دهید.
          </Alert>
        ) : null}
        {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
        <div className="flex flex-wrap justify-end gap-2">
          {state.phase === 'form' || state.phase === 'estimating' ? (
            <>
              <Button variant="ghost" onClick={close}>
                انصراف
              </Button>
              <Button onClick={onEstimate} disabled={!valid} loading={state.phase === 'estimating' || preparing}>
                محاسبهٔ هزینه
              </Button>
            </>
          ) : null}
          {state.phase === 'estimate' ? (
            <>
              <Button variant="ghost" onClick={() => flow.setState({ phase: 'form' })}>
                ویرایش
              </Button>
              <Button
                variant="accent"
                disabled={!state.estimate?.sufficient}
                onClick={() => {
                  const b = body();
                  if (b) void flow.run({ ...b, ...extra.current });
                }}
                data-testid="ai-run"
              >
                <IconSparkles size={18} /> بساز ({faNum(state.estimate?.tokens ?? 0)} توکن)
              </Button>
            </>
          ) : null}
          {state.phase === 'running' ? (
            <Button variant="outline" onClick={close}>
              بستن و ادامه در پس‌زمینه
            </Button>
          ) : null}
          {state.phase === 'done' ? (
            <>
              <Button variant="ghost" onClick={close}>
                بستن
              </Button>
              {projectId ? <Button onClick={() => router.push(`/editor/${projectId}`)}>باز کردن در ویرایشگر</Button> : null}
            </>
          ) : null}
          {state.phase === 'failed' ? (
            <Button variant="outline" onClick={() => flow.setState({ phase: 'form' })}>
              تلاش دوباره
            </Button>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

function AspectSelect({ id, value, onChange }: { id: string; value: Aspect; onChange: (a: Aspect) => void }) {
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value as Aspect)}>
      {ASPECTS.map((a) => (
        <option key={a} value={a}>
          {ASPECT_LABELS_FA[a]}
        </option>
      ))}
    </Select>
  );
}

function DirectorModal({ open, onClose, initialPrompt }: { open: boolean; onClose: () => void; initialPrompt: string }) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [aspect, setAspect] = useState<Aspect>('9:16');
  const [duration, setDuration] = useState(30);
  const [lastInitial, setLastInitial] = useState(initialPrompt);
  if (initialPrompt !== lastInitial) {
    setLastInitial(initialPrompt);
    setPrompt(initialPrompt);
  }
  const valid = prompt.trim().length >= 3;
  return (
    <AiFlowModal
      open={open}
      onClose={onClose}
      op="director"
      title="کارگردان هوشمند"
      description="ایده‌تان را بنویسید؛ سناریو، متن روی تصویر، موسیقی و قالب چیده می‌شود."
      valid={valid}
      body={() => (valid ? { prompt: prompt.trim(), aspect, targetDurationSec: duration } : null)}
      form={
        <div className="flex flex-col gap-4">
          <Field label="ایدهٔ ویدیو" htmlFor="director-prompt" hint="مثلاً: تبریک نوروز برای مشتریان کافه با معرفی منوی بهاره و تخفیف ۲۰ درصد">
            <Textarea id="director-prompt" rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={2000} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="ابعاد" htmlFor="director-aspect">
              <AspectSelect id="director-aspect" value={aspect} onChange={setAspect} />
            </Field>
            <Field label="مدت تقریبی" htmlFor="director-duration">
              <Select id="director-duration" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                {[15, 30, 45, 60].map((d) => (
                  <option key={d} value={d}>
                    {faNum(d)} ثانیه
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </div>
      }
    />
  );
}

function TextToVideoModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mode, setMode] = useState<'text' | 'link'>('text');
  const [prompt, setPrompt] = useState('');
  const [url, setUrl] = useState('');
  const [aspect, setAspect] = useState<Aspect>('9:16');
  const urlOk = /^https?:\/\/[^\s]+\.[^\s]+/i.test(url.trim());
  const valid = mode === 'text' ? prompt.trim().length >= 3 : urlOk;
  return (
    <AiFlowModal
      open={open}
      onClose={onClose}
      op="text_to_video"
      title="ساخت ویدیو از متن یا لینک محصول"
      description="متن یا لینک صفحهٔ محصول را بدهید؛ متن گوینده، صداگذاری و تصاویر ساخته می‌شود."
      valid={valid}
      body={() => (valid ? { ...(mode === 'text' ? { prompt: prompt.trim() } : { productUrl: url.trim() }), aspect } : null)}
      form={
        <div className="flex flex-col gap-4">
          <div role="radiogroup" aria-label="نوع ورودی" className="grid grid-cols-2 gap-2 rounded-xl bg-surface-muted p-1">
            {(['text', 'link'] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={cn('rounded-lg py-2 text-sm font-bold', mode === m ? 'bg-surface shadow' : 'text-fg-muted')}>
                {m === 'text' ? 'متن یا ایده' : 'لینک محصول'}
              </button>
            ))}
          </div>
          {mode === 'text' ? (
            <Field label="متن" htmlFor="t2v-prompt" hint="چند جمله دربارهٔ موضوع، مخاطب و پیام اصلی">
              <Textarea id="t2v-prompt" rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={2000} />
            </Field>
          ) : (
            <Field label="لینک صفحهٔ محصول" htmlFor="t2v-url" error={url && !urlOk ? 'لینک معتبر نیست.' : null}>
              <Input id="t2v-url" dir="ltr" inputMode="url" placeholder="https://shop.example/product/123" value={url} onChange={(e) => setUrl(e.target.value)} />
            </Field>
          )}
          <Field label="ابعاد" htmlFor="t2v-aspect">
            <AspectSelect id="t2v-aspect" value={aspect} onChange={setAspect} />
          </Field>
        </div>
      }
    />
  );
}

function ShortsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { client } = useAuth();
  const { teamId } = useWorkspace();
  const editorApi = useMemo(() => createEditorApi(client), [client]);
  const [file, setFile] = useState<File | null>(null);
  const [assetId, setAssetId] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [count, setCount] = useState(3);
  const [duration, setDuration] = useState(45);
  const valid = Boolean(file || assetId);
  return (
    <AiFlowModal
      open={open}
      onClose={() => {
        setFile(null);
        setAssetId(null);
        setProgress(null);
        onClose();
      }}
      op="long_to_shorts"
      title="ویدیوی بلند به ریلز"
      description="ویدیوی بلند (لایو، پادکست، کلاس) را بدهید؛ بهترین لحظه‌ها به چند ریلز زیرنویس‌دار تبدیل می‌شود."
      valid={valid}
      onBeforeEstimate={async () => {
        if (assetId) return { assetId };
        if (!file) return null;
        const asset = await uploadAsset(editorApi, file, { kind: 'video', teamId, onProgress: (p) => setProgress(p.fraction) });
        setAssetId(asset.id);
        setProgress(null);
        return { assetId: asset.id };
      }}
      body={() => (valid ? { count, targetDurationSec: duration, aspect: '9:16' } : null)}
      form={
        <div className="flex flex-col gap-4">
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-border bg-surface-muted/50 px-4 py-6 text-center hover:border-brand-400">
            <IconUpload size={26} className="text-brand-600" />
            <span className="font-bold">{file ? file.name : 'انتخاب ویدیو'}</span>
            <span className="text-xs text-fg-muted">{file ? `${faNum(Math.round(file.size / 1024 / 1024))} مگابایت` : 'MP4 یا MOV'}</span>
            <input
              type="file"
              accept="video/*"
              className="sr-only"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setAssetId(null);
              }}
            />
          </label>
          {progress !== null ? (
            <div className="h-2 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-label="بارگذاری" aria-valuenow={Math.round(progress * 100)}>
              <div className="h-full bg-brand-500 transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <Field label="تعداد ریلز" htmlFor="shorts-count">
              <Select id="shorts-count" value={count} onChange={(e) => setCount(Number(e.target.value))}>
                {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                  <option key={n} value={n}>
                    {faNum(n)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="مدت هر ریلز" htmlFor="shorts-duration">
              <Select id="shorts-duration" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                {[20, 30, 45, 60, 90].map((d) => (
                  <option key={d} value={d}>
                    {faNum(d)} ثانیه
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </div>
      }
    />
  );
}

function BlankModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const apis = useApis();
  const router = useRouter();
  const { teamId } = useWorkspace();
  const { toast } = useFeedback();
  const [title, setTitle] = useState('');
  const [aspect, setAspect] = useState<Aspect>('9:16');
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      const { project } = await apis.workspace.createProject(teamId, { title: title.trim() || 'پروژهٔ بی‌نام', aspect });
      router.push(`/editor/${project.id}`);
    } catch (err) {
      toast(errorText(err), 'error');
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="پروژهٔ خالی" size="sm">
      <div className="flex flex-col gap-4">
        <Field label="نام پروژه" htmlFor="blank-title" optional>
          <Input id="blank-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="مثلاً ریلز معرفی محصول" />
        </Field>
        <fieldset>
          <legend className="mb-2 text-sm font-bold">ابعاد</legend>
          <div className="grid grid-cols-3 gap-2">
            {ASPECTS.map((a) => (
              <button key={a} type="button" onClick={() => setAspect(a)} aria-pressed={aspect === a} className={cn('flex flex-col items-center gap-1.5 rounded-xl border p-2.5 text-xs font-bold', aspect === a ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-200' : 'border-border text-fg-muted')}>
                <span className="block w-6 rounded-[3px] border-2 border-current" style={{ aspectRatio: a.replace(':', ' / ') }} />
                <span className="ltr-nums">{faNum(Number(a.split(':')[0]))}:{faNum(Number(a.split(':')[1]))}</span>
              </button>
            ))}
          </div>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            انصراف
          </Button>
          <Button onClick={create} loading={busy}>
            ساخت و باز کردن
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function NewProjectPanel() {
  const apis = useApis();
  const router = useRouter();
  const { teamId } = useWorkspace();
  const { toast } = useFeedback();
  const [flow, setFlow] = useState<Flow>(null);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);

  const startCaptions = async () => {
    setBusy(true);
    try {
      const { project } = await apis.workspace.createProject(teamId, { title: 'ویدیوی زیرنویس‌دار', aspect: '9:16' });
      router.push(`/editor/${project.id}?flow=captions`);
    } catch (err) {
      toast(errorText(err), 'error');
      setBusy(false);
    }
  };

  return (
    <section id="new" aria-labelledby="new-title" className="scroll-mt-24">
      <div className="relative overflow-hidden rounded-[1.5rem] bg-gradient-to-br from-brand-600 via-brand-700 to-[#26105e] p-5 text-white shadow-[var(--shadow-card)] sm:p-7">
        <div aria-hidden="true" className="absolute -end-16 -top-20 size-64 rounded-full bg-accent-400/25 blur-3xl" />
        <h2 id="new-title" className="relative flex items-center gap-2 text-lg font-black sm:text-xl">
          <IconSparkles size={22} className="text-accent-300" /> امروز چه ویدیویی بسازیم؟
        </h2>
        <form
          className="relative mt-4 flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            setFlow('director');
          }}
        >
          <label htmlFor="director-quick" className="sr-only">
            ایدهٔ ویدیو برای کارگردان هوشمند
          </label>
          <input
            id="director-quick"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="مثلاً: ریلز ۳۰ ثانیه‌ای حراج یلدای فروشگاه لباس…"
            className="h-12 min-w-0 flex-1 rounded-[var(--radius-control)] border border-white/20 bg-white/10 px-4 text-white placeholder:text-white/60 focus:border-white/50 focus:outline-none"
          />
          <Button type="submit" variant="accent" size="lg" className="shrink-0">
            <IconSparkles size={18} /> کارگردان هوشمند
          </Button>
        </form>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <ChoiceCard testId="new-upload" icon={busy ? <span className="size-5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <IconCaptions />} tone="bg-gradient-to-br from-emerald-500 to-emerald-700" title="آپلود و زیرنویس خودکار" body="ویدیو را بارگذاری کنید؛ زیرنویس فارسی کلمه‌به‌کلمه بگیرید." onClick={() => void startCaptions()} />
        <ChoiceCard testId="new-template" icon={<IconTemplate />} tone="bg-gradient-to-br from-accent-400 to-accent-600" title="شروع از قالب" body="نوروز، یلدا، حراج، آموزشی و فروشگاهی." href="/templates" />
        <ChoiceCard testId="new-blank" icon={<IconPlus />} tone="bg-gradient-to-br from-slate-500 to-slate-700" title="پروژهٔ خالی" body="از صفر در ویرایشگر؛ ابعاد دلخواه." onClick={() => setFlow('blank')} />
        <ChoiceCard testId="new-text" icon={<IconLink />} tone="bg-gradient-to-br from-sky-500 to-sky-700" title="متن یا لینک محصول به ویدیو" body="از متن یا صفحهٔ محصول، ویدیوی تبلیغاتی بسازید." onClick={() => setFlow('text')} badge={<AiBadge />} />
        <ChoiceCard testId="new-shorts" icon={<IconScissors />} tone="bg-gradient-to-br from-fuchsia-500 to-fuchsia-700" title="ویدیوی بلند به ریلز" body="بهترین لحظه‌های لایو یا کلاس را جدا کنید." onClick={() => setFlow('shorts')} badge={<AiBadge />} />
        <ChoiceCard testId="new-director" icon={<IconSparkles />} tone="bg-gradient-to-br from-brand-500 to-brand-700" title="کارگردان هوشمند" body="از یک جمله، پیش‌نویس کامل ویدیو." onClick={() => setFlow('director')} badge={<AiBadge />} />
      </div>
      <DirectorModal open={flow === 'director'} onClose={() => setFlow(null)} initialPrompt={prompt} />
      <TextToVideoModal open={flow === 'text'} onClose={() => setFlow(null)} />
      <ShortsModal open={flow === 'shorts'} onClose={() => setFlow(null)} />
      <BlankModal open={flow === 'blank'} onClose={() => setFlow(null)} />
    </section>
  );
}
