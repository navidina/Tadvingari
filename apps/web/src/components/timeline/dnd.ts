import type { TimelineDragItem } from '@/lib/timeline';

/**
 * HTML5 drag & drop contract between the media library / template gallery and the timeline.
 * The payload travels as JSON under TIMELINE_DND_MIME; a second, empty entry carries the clip
 * kind in its MIME type so the drop target can validate rows during `dragover` (when browsers
 * hide the data itself).
 */
export const TIMELINE_DND_MIME = 'application/x-tadvingari-item';
const KIND_MIME_PREFIX = 'application/x-tadvingari-kind-';

export type DragClipKind = 'video' | 'image' | 'audio' | 'text' | 'motion';

/** Call from the source's `onDragStart`. */
export function setTimelineDragData(dataTransfer: DataTransfer, item: TimelineDragItem, kind: DragClipKind): void {
  dataTransfer.setData(TIMELINE_DND_MIME, JSON.stringify(item));
  dataTransfer.setData(`${KIND_MIME_PREFIX}${kind}`, kind);
  dataTransfer.effectAllowed = 'copy';
}

export function hasTimelineDragData(dataTransfer: DataTransfer | null): boolean {
  return Boolean(dataTransfer && Array.from(dataTransfer.types).includes(TIMELINE_DND_MIME));
}

/** Clip kind announced by the drag source (readable during dragover). */
export function draggedKind(dataTransfer: DataTransfer | null): DragClipKind | null {
  if (!dataTransfer) return null;
  const t = Array.from(dataTransfer.types).find((x) => x.startsWith(KIND_MIME_PREFIX));
  return t ? (t.slice(KIND_MIME_PREFIX.length) as DragClipKind) : null;
}

/** Parse the payload on drop; null when it is missing or malformed. */
export function readTimelineDragData(dataTransfer: DataTransfer | null): TimelineDragItem | null {
  const raw = dataTransfer?.getData(TIMELINE_DND_MIME);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<TimelineDragItem> & Record<string, unknown>;
    if (v.type === 'asset' && typeof v.assetId === 'string') return { type: 'asset', assetId: v.assetId };
    if (v.type === 'template' && typeof v.templateId === 'string') return { type: 'template', templateId: v.templateId };
    if (v.type === 'text') {
      const item: TimelineDragItem = { type: 'text' };
      if (typeof v.text === 'string') item.text = v.text;
      return item;
    }
  } catch {
    return null;
  }
  return null;
}
