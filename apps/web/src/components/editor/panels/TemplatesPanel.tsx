'use client';

/*
 * Motion-text overlays (10 motion templates) and occasion scenes (Nowruz first): live thumbnails,
 * add at the playhead (or drag onto the timeline), and the params form of the selected motion clip,
 * generated from the template's params schema.
 */
import { useMemo, useState } from 'react';
import { OCCASION_LABELS_FA, type MotionClip, type TemplateMeta } from '@tadvingari/shared';
import { createMotionClip } from '@/lib/timeline';
import { setTimelineDragData } from '@/components/timeline';
import { TemplateThumbnail } from '@/components/preview/TemplateThumbnail';
import { cn } from '@/lib/cn';
import { addClip, getClip, patchClip, removeClip, timelineContext } from '../doc-actions';
import { useEditor } from '../editor-context';
import { IconPlus, IconTrash } from '../icons';
import { TemplateParamsForm } from '../TemplateParamsForm';
import { Button, Card, PanelSection, Segmented, useToast } from '../ui';

type Tab = 'motion' | 'scene';

export function TemplatesPanel() {
  const { doc, apply, templates, plan, canEdit, playback, selection, setSelection, library } = useEditor();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('motion');
  const aspect = doc.aspect;

  const list = useMemo(() => {
    const items = templates.filter((t) => t.kind === tab);
    if (tab === 'scene') items.sort((a, b) => Number(b.occasion === 'nowruz') - Number(a.occasion === 'nowruz'));
    return items;
  }, [templates, tab]);

  const selected = getClip(doc, selection.length === 1 ? selection[0] : null);
  const selectedMotion = selected?.kind === 'motion' ? selected : null;
  const selectedMeta = selectedMotion ? templates.find((t) => t.id === selectedMotion.templateId) ?? null : null;

  const add = (meta: TemplateMeta) => {
    if (meta.premium && plan === 'free') {
      toast.show(`قالب «${meta.nameFa}» ویژهٔ پلن حرفه‌ای است.`, 'info', { label: 'ارتقای پلن', href: '/billing' });
      return;
    }
    const start = playback.get().docTime;
    const r = addClip(doc, createMotionClip(meta, start), timelineContext(library));
    if (!r.ok) {
      toast.show(r.messageFa, 'error');
      return;
    }
    apply(r.doc, `افزودن «${meta.nameFa}»`);
    if (r.clipId) setSelection([r.clipId]);
    toast.show(`«${meta.nameFa}» در ثانیهٔ فعلی اضافه شد.`, 'success');
  };

  return (
    <div className="flex flex-col gap-5" data-testid="templates-panel">
      {selectedMotion && selectedMeta ? (
        <SelectedMotionEditor
          clip={selectedMotion}
          meta={selectedMeta}
          onClose={() => setSelection([])}
          onRemove={() => {
            const r = removeClip(doc, selectedMotion.id);
            if (r.ok) apply(r.doc, `حذف «${selectedMeta.nameFa}»`);
            else toast.show(r.messageFa, 'error');
          }}
        />
      ) : null}

      <Segmented<Tab>
        ariaLabel="نوع قالب"
        value={tab}
        onChange={setTab}
        className="self-start"
        options={[
          { value: 'motion', label: 'متن متحرک' },
          { value: 'scene', label: 'نوروز و مناسبت‌ها' },
        ]}
      />

      <PanelSection
        title={tab === 'motion' ? 'متن‌های متحرک' : 'صحنه‌های مناسبتی'}
        description={tab === 'motion' ? 'روی هر قالب بزنید تا در زمان فعلی پخش اضافه شود؛ یا آن را روی خط زمان بکشید.' : 'صحنه‌های تمام‌قاب برای تبریک و فروش ویژهٔ مناسبت‌ها.'}
      >
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
          {list.map((t) => {
            const locked = t.premium && plan === 'free';
            return (
              <li key={t.id}>
                <button
                  type="button"
                  data-testid={`template-${t.id}`}
                  disabled={!canEdit}
                  draggable={canEdit && !locked}
                  onDragStart={(e) => setTimelineDragData(e.dataTransfer, { type: 'template', templateId: t.id }, 'motion')}
                  onClick={() => add(t)}
                  className="group flex w-full flex-col gap-1.5 rounded-xl border-2 border-transparent p-1.5 text-start transition hover:border-border disabled:opacity-60"
                  title={t.descriptionFa}
                >
                  <div className="relative">
                    <TemplateThumbnail meta={t} aspect={aspect} className="w-full" />
                    {t.premium ? <span className="absolute start-1.5 top-1.5 rounded-full bg-accent-500 px-1.5 py-0.5 text-[10px] font-bold text-white">حرفه‌ای</span> : null}
                    {t.occasion ? <span className="absolute end-1.5 top-1.5 rounded-full bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white">{OCCASION_LABELS_FA[t.occasion]}</span> : null}
                    <span className="absolute bottom-1.5 end-1.5 grid size-7 place-items-center rounded-full bg-primary text-white opacity-0 shadow transition group-hover:opacity-100 group-focus-visible:opacity-100">
                      <IconPlus size={16} />
                    </span>
                  </div>
                  <span className="truncate px-1 text-xs font-medium">{t.nameFa}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </PanelSection>
    </div>
  );
}

function SelectedMotionEditor({ clip, meta, onClose, onRemove }: { clip: MotionClip; meta: TemplateMeta; onClose(): void; onRemove(): void }) {
  const { doc, apply, library, canEdit } = useEditor();
  const toast = useToast();
  const images = useMemo(() => library.filter((a) => a.kind === 'image' || a.kind === 'logo'), [library]);
  return (
    <Card testId="motion-params" className="border-primary/40">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] text-fg-muted">قالب انتخاب‌شده</p>
          <h3 className="truncate text-sm font-bold">{meta.nameFa}</h3>
        </div>
        <div className="flex items-center gap-1">
          <Button size="icon-sm" variant="ghost" aria-label="حذف از ویدیو" onClick={onRemove} disabled={!canEdit}>
            <IconTrash size={16} />
          </Button>
          <Button size="sm" variant="secondary" onClick={onClose}>
            تمام
          </Button>
        </div>
      </div>
      {meta.params.length ? (
        <TemplateParamsForm
          params={meta.params}
          values={clip.params}
          images={images}
          disabled={!canEdit}
          idPrefix={clip.id}
          onChange={(key, value, o) => {
            const r = patchClip(doc, clip.id, { params: { [key]: value } });
            if (!r.ok) toast.show(r.messageFa, 'error');
            else apply(r.doc, `ویرایش «${meta.nameFa}»`, o?.coalesce ? { coalesceKey: `params:${clip.id}:${key}` } : undefined);
          }}
        />
      ) : (
        <p className={cn('text-xs text-fg-muted')}>این قالب تنظیمی ندارد.</p>
      )}
    </Card>
  );
}
