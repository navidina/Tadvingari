import type { CaptionPosition, CaptionSegment, ParamDef, TemplateCategory, TemplateMeta } from '@tadvingari/shared';
import { containsPersian, detectDirection, normalizePersian } from '@tadvingari/shared';
import type { TemplateDef, TemplateOutput, TemplateRenderContext } from '../types';
import { clamp, px, round, safeColor } from './css';
import { fontStack, fontsToBundle, resolveFontFamily } from './fonts';
import { buildScript, rootCss, scopeOf, type Scope } from './instance';
import { captionBaseFontPx, frameOf, type Frame } from './layout';
import { param, ParamReader } from './params';
import { splitWords, visibleLength, wordsToHtml } from './text';

/* =============================================================================================
 * Caption grouping: segments with word timings → on-screen "pages" (groups) of a few words.
 * ============================================================================================= */

export interface CaptionWordOut {
  text: string;
  /** seconds, relative to the clip start */
  start: number;
  end: number;
  /** when the next word of the same group starts (or the group ends) — end of "active" state */
  next: number;
}

export interface CaptionGroupOut {
  start: number;
  end: number;
  dir: 'rtl' | 'ltr';
  words: CaptionWordOut[];
  /** < 1 when a single word is too long for the line and the group must shrink to fit. */
  fit: number;
}

export interface GroupingOptions {
  /** Max words per group. */
  maxWords: number;
  /** Max visible characters per line (estimated from the text column width). */
  charsPerLine: number;
  /** Max lines per group. */
  maxLines: number;
  /** Clip duration (s): words after it are dropped, groups are clamped to it. */
  duration: number;
  /** How long a group stays after its last word when nothing follows (s). */
  hold?: number;
  /** A pause longer than this always starts a new group (s). */
  pauseBreak?: number;
  /** Extra per-word width in characters (box padding etc.). */
  wordExtraChars?: number;
}

const SENTENCE_END_RE = /[.!?؟…;؛]$/;
const MIN_WORD = 0.08;

interface TimedWord {
  text: string;
  start: number;
  end: number;
  segEnd: number;
  segIndex: number;
}

function cleanWords(segments: readonly CaptionSegment[], duration: number): TimedWord[] {
  const out: TimedWord[] = [];
  segments.forEach((seg, segIndex) => {
    const words = [...seg.words].sort((a, b) => a.start - b.start);
    for (const w of words) {
      const text = normalizePersian(String(w.text ?? ''));
      if (!text) continue;
      const start = clamp(Number(w.start) || 0, 0, duration);
      if (start >= duration) continue;
      let end = clamp(Number(w.end) || 0, 0, duration);
      if (end < start + MIN_WORD) end = Math.min(duration, start + MIN_WORD);
      // A token may contain spaces (e.g. "می رود" before normalization): keep it as one unit.
      out.push({ text: splitWords(text).join(' '), start, end, segEnd: clamp(Number(seg.end) || end, end, duration), segIndex });
    }
  });
  out.sort((a, b) => a.start - b.start || a.segIndex - b.segIndex);
  // Monotonic, non-overlapping word starts.
  for (let i = 1; i < out.length; i++) {
    const prev = out[i - 1]!;
    const cur = out[i]!;
    if (cur.start < prev.start) cur.start = prev.start;
    if (prev.end > cur.start && cur.start > prev.start) prev.end = cur.start;
  }
  return out;
}

/** Number of lines a greedy line-breaker needs for these words. */
export function countLines(words: readonly string[], charsPerLine: number, wordExtraChars = 0): number {
  let lines = 0;
  let width = 0;
  for (const w of words) {
    const len = visibleLength(w) + wordExtraChars;
    if (lines === 0) {
      lines = 1;
      width = len;
    } else if (width + 1 + len <= charsPerLine) width += 1 + len;
    else {
      lines++;
      width = len;
    }
  }
  return lines;
}

export function groupCaptionWords(segments: readonly CaptionSegment[], opts: GroupingOptions): CaptionGroupOut[] {
  const hold = opts.hold ?? 0.6;
  const pauseBreak = opts.pauseBreak ?? 0.75;
  const extra = opts.wordExtraChars ?? 0;
  const maxWords = Math.max(1, Math.floor(opts.maxWords));
  const words = cleanWords(segments, opts.duration);

  // 1) split into raw chunks
  const chunks: TimedWord[][] = [];
  let cur: TimedWord[] = [];
  for (const w of words) {
    const prev = cur[cur.length - 1];
    const candidate = [...cur.map((x) => x.text), w.text];
    const breakHere =
      prev !== undefined &&
      (cur.length >= maxWords ||
        w.segIndex !== prev.segIndex ||
        w.start - prev.end > pauseBreak ||
        (SENTENCE_END_RE.test(prev.text) && cur.length >= 2) ||
        countLines(candidate, opts.charsPerLine, extra) > opts.maxLines);
    if (breakHere) {
      chunks.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) chunks.push(cur);

  // 2) avoid a lone trailing word after a long chunk of the same segment
  for (let i = 1; i < chunks.length; i++) {
    const a = chunks[i - 1]!;
    const b = chunks[i]!;
    if (b.length === 1 && a.length >= 3 && a[0]!.segIndex === b[0]!.segIndex && b[0]!.start - a[a.length - 1]!.end <= pauseBreak) {
      const moved = a.pop()!;
      const merged = [moved, ...b];
      if (countLines(merged.map((x) => x.text), opts.charsPerLine, extra) <= opts.maxLines) chunks[i] = merged;
      else a.push(moved);
    }
  }

  // 3) timing
  const groups: CaptionGroupOut[] = [];
  chunks.forEach((chunk, i) => {
    const first = chunk[0]!;
    const last = chunk[chunk.length - 1]!;
    const nextStart = chunks[i + 1]?.[0]?.start ?? opts.duration;
    const lastOfSegment = chunks[i + 1]?.[0]?.segIndex !== last.segIndex;
    const natural = Math.max(last.end, lastOfSegment ? last.segEnd : last.end);
    let end = Math.min(natural + hold, nextStart, opts.duration);
    if (end <= first.start) end = Math.min(opts.duration, first.start + MIN_WORD);
    const outWords: CaptionWordOut[] = chunk.map((w, j) => {
      const next = j + 1 < chunk.length ? chunk[j + 1]!.start : end;
      return { text: w.text, start: round(w.start), end: round(Math.min(w.end, end)), next: round(Math.max(next, w.start)) };
    });
    const longest = Math.max(...chunk.map((w) => visibleLength(w.text) + extra));
    groups.push({
      start: round(first.start),
      end: round(end),
      dir: groupDirection(chunk.map((w) => w.text).join(' ')),
      words: outWords,
      fit: longest > opts.charsPerLine ? round(opts.charsPerLine / longest, 2) : 1,
    });
  });
  return groups;
}

/**
 * Paragraph direction of a caption group. Words are inline-block spans (bidi-neutral), so their
 * visual order follows this direction alone: any Persian letter makes the group RTL even when it
 * starts with an English word ("Instagram رو باز کنید"); LTR runs are isolated by wordsToHtml.
 */
export function groupDirection(text: string): 'rtl' | 'ltr' {
  return containsPersian(text) ? 'rtl' : detectDirection(text);
}

/** Demo segments for gallery previews when no transcript is attached. */
export function sampleCaptionSegments(duration: number, text = SAMPLE_CAPTION_TEXT): CaptionSegment[] {
  const words = splitWords(text);
  const usable = Math.max(1, duration - 0.4);
  const step = usable / words.length;
  return [
    {
      id: 'sample',
      start: 0.2,
      end: 0.2 + usable,
      words: words.map((w, i) => ({ text: w, start: round(0.2 + i * step), end: round(0.2 + (i + 0.85) * step) })),
    },
  ];
}

export const SAMPLE_CAPTION_TEXT = 'سلام دوستان! امروز می‌خواهیم با هم یک ویدیوی جذاب بسازیم که همه را شگفت‌زده کند.';

/* =============================================================================================
 * Caption style definition → TemplateDef
 * ============================================================================================= */

export interface CaptionEnv {
  ctx: TemplateRenderContext;
  scope: Scope;
  frame: Frame;
  p: ParamReader;
  /** final caption font size (px) */
  fontPx: number;
  family: string;
  stack: string;
  textColor: string;
  highlight: string;
  position: CaptionPosition;
  /** text column width (px) */
  columnPx: number;
}

export interface CaptionLayout {
  maxLines: number;
  /** Average advance of a glyph in em at this style's weight (Persian ≈ 0.5). */
  charWidthEm: number;
  /** Extra width per word in em (box padding, margins). */
  wordExtraEm?: number;
  /** Font size relative to the aspect's base caption size. */
  sizeFactor: number;
  /** Fraction of the safe width used by the text column. */
  widthFactor?: number;
  lineHeight?: number;
  weight: number;
}

export interface CaptionStyleSpec {
  id: string;
  nameFa: string;
  descriptionFa: string;
  tags: string[];
  premium?: boolean;
  category?: TemplateCategory;
  defaults: { textColor: string; highlightColor: string; maxWords: number };
  /** Style-specific params (common ones — colours, font, maxWords — are added automatically). */
  params?: ParamDef[];
  layout: CaptionLayout;
  /** Inner markup of a word span (default: the escaped word). */
  wordInner?: (escapedWord: string, scope: Scope) => string;
  /** Wrap each group's words in an inline span (per-line backgrounds). */
  lineWrap?: boolean;
  /** Extra markup appended after the words of each group (e.g. a caret). */
  groupTail?: (scope: Scope) => string;
  /** Style CSS (selectors must use env.scope). */
  css(env: CaptionEnv): string;
  /**
   * JS defining `groupIn(el, t0, t1, words)`, `wordOn(w, ts, te, tn, i, el, t1)` and
   * `groupOut(el, t0, t1, words)`. Runs inside `buildScript`, so `tl`, `gsap`, `V` are in scope.
   */
  script(env: CaptionEnv): string;
  /** Extra values exposed to the script as `V.*`. */
  vars?(env: CaptionEnv): Record<string, unknown>;
}

function captionParams(spec: CaptionStyleSpec): ParamDef[] {
  return [
    param.color('textColor', 'رنگ متن', spec.defaults.textColor),
    param.color('highlightColor', 'رنگ کلمهٔ فعال', spec.defaults.highlightColor),
    param.number('maxWords', 'حداکثر کلمه در هر نما', spec.defaults.maxWords, { min: 1, max: 14, step: 1 }),
    param.font(),
    ...(spec.params ?? []),
  ];
}

const GROUP_LOOP = `
var G = V.groups;
var gs = qa("g");
for (var gi = 0; gi < G.length; gi++) {
  var g = G[gi], el = gs[gi];
  if (!el) continue;
  var ws = Array.prototype.slice.call(el.querySelectorAll("." + P + "w"));
  var t0 = T0 + g[0], t1 = T0 + g[1];
  groupIn(el, t0, t1, ws);
  for (var wi = 0; wi < g[2].length && wi < ws.length; wi++) {
    var w = g[2][wi];
    wordOn(ws[wi], T0 + w[0], T0 + w[1], T0 + w[2], wi, el, t1);
  }
  groupOut(el, t0, t1, ws);
}`;

/** Shared JS helpers available to style scripts. */
const HELPERS = `
function inDur(t0, t1, want) { return Math.max(0.01, Math.min(want, (t1 - t0) / 3)); }
function fadeIn(el, t0, t1, from, to, want) {
  var d = inDur(t0, t1, want || 0.18);
  tl.fromTo(el, from, Object.assign({ duration: d, immediateRender: false }, to), t0);
}
function fadeOut(el, t0, t1, to, want) {
  var d = inDur(t0, t1, want || 0.12);
  tl.to(el, Object.assign({ duration: d }, to), Math.max(t0 + inDur(t0, t1, 0.18), t1 - d));
}
function act(ts, tn, want) { return Math.max(0.01, Math.min(want, (tn - ts) * 0.5)); }`;

export function defineCaptionStyle(spec: CaptionStyleSpec): TemplateDef {
  const meta: TemplateMeta = {
    id: spec.id,
    kind: 'caption',
    category: spec.category ?? 'social',
    nameFa: spec.nameFa,
    descriptionFa: spec.descriptionFa,
    tags: spec.tags,
    premium: spec.premium ?? false,
    aspects: ['9:16', '1:1', '16:9'],
    params: captionParams(spec),
    defaultDuration: 10,
  };

  function render(ctx: TemplateRenderContext): TemplateOutput {
    const scope = scopeOf(ctx);
    const frame = frameOf(ctx);
    const p = new ParamReader(meta.params, ctx.params);
    const caps = ctx.captions;
    const fontScale = clamp(Number(caps?.fontScale ?? 1) || 1, 0.5, 2);
    const position: CaptionPosition = caps?.position ?? 'bottom';
    const family = resolveFontFamily(p.font(), ctx.fontFamily);
    const stack = fontStack(family);
    const fontPx = captionBaseFontPx(frame) * spec.layout.sizeFactor * fontScale;
    const columnPx = frame.safeWidth * (spec.layout.widthFactor ?? 1);
    const highlight = caps?.highlightColor ? safeColor(caps.highlightColor, p.color('highlightColor')) : p.color('highlightColor');
    const env: CaptionEnv = {
      ctx,
      scope,
      frame,
      p,
      fontPx,
      family,
      stack,
      textColor: p.color('textColor'),
      highlight,
      position,
      columnPx,
    };

    const segments = caps?.segments?.length ? caps.segments : caps ? [] : sampleCaptionSegments(ctx.duration);
    const charsPerLine = Math.max(4, Math.floor(columnPx / (fontPx * spec.layout.charWidthEm)));
    const groups = groupCaptionWords(segments, {
      maxWords: p.int('maxWords'),
      maxLines: spec.layout.maxLines,
      charsPerLine,
      duration: ctx.duration,
      wordExtraChars: Math.ceil((spec.layout.wordExtraEm ?? 0) / spec.layout.charWidthEm),
    });

    const groupHtml = groups
      .map((g) => {
        const words = wordsToHtml(
          g.words.map((w) => w.text),
          { wordClass: scope.c('w'), ltrClass: scope.c('ltr'), inner: spec.wordInner ? (e) => spec.wordInner!(e, scope) : undefined },
        );
        const body = spec.lineWrap ? `<span class="${scope.c('ln')}">${words}</span>` : words;
        const tail = spec.groupTail ? spec.groupTail(scope) : '';
        // Absolute size: an em value would resolve against the (unsized) parent, i.e. 16px.
        const style = g.fit < 1 ? ` style="font-size:${px(fontPx * g.fit)}"` : '';
        return `<div class="${scope.c('g')}" dir="${g.dir}"${style}>${body}${tail}</div>`;
      })
      .join('\n');
    const html = `<div class="${scope.root} ${scope.c('cap')}" dir="rtl" lang="fa" data-template="${meta.id}">
<div class="${scope.c('pos')}">
${groupHtml}
</div>
</div>`;

    const align = position === 'top' ? 'start' : position === 'center' ? 'center' : 'end';
    const posCss =
      position === 'top'
        ? `top:${px(frame.top)};`
        : position === 'center'
          ? `top:${px(frame.top)};bottom:${px(frame.captionBottom)};`
          : `bottom:${px(frame.captionBottom)};`;
    const s = scope.s;
    const baseCss = `${rootCss(scope, stack)}
${s('pos')}{position:absolute;left:${px((frame.width - columnPx) / 2)};right:${px((frame.width - columnPx) / 2)};${posCss}display:grid;justify-items:center;align-items:${align};}
${s('g')}{grid-area:1/1;max-width:100%;text-align:center;font-size:${px(fontPx)};font-weight:${spec.layout.weight};line-height:${spec.layout.lineHeight ?? 1.32};color:${env.textColor};opacity:0;white-space:normal;text-wrap:balance;overflow-wrap:normal;word-break:keep-all;}
${s('w')}{display:inline-block;white-space:nowrap;position:relative;will-change:transform,opacity;}
${s('ltr')}{unicode-bidi:isolate;direction:ltr;}`;

    const groupData = groups.map((g) => [g.start, g.end, g.words.map((w) => [w.start, w.end, w.next])]);
    const script = buildScript(ctx, `${HELPERS}\n${spec.script(env)}\n${GROUP_LOOP}`, {
      groups: groupData,
      ...(spec.vars ? spec.vars(env) : {}),
    });

    return { html, css: `${baseCss}\n${spec.css(env)}`, script, fonts: fontsToBundle(family) };
  }

  return { meta, render };
}
