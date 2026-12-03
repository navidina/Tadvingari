/**
 * Multi-track timeline editor (Phase 2). See README.md in this folder for the props contract.
 * Pure state logic lives in `@/lib/timeline`.
 */
export { Timeline, type TimelineProps, type TimelineChangeHandler } from './Timeline';
export { ClipInspector, type ClipInspectorProps } from './ClipInspector';
export { useTimelineHistory, type TimelineHistory, type ChangeOptions } from './use-timeline-history';
export {
  TIMELINE_DND_MIME,
  setTimelineDragData,
  readTimelineDragData,
  hasTimelineDragData,
  draggedKind,
  type DragClipKind,
} from './dnd';
export type { TimelineAsset, TimelineDragItem } from '@/lib/timeline';
