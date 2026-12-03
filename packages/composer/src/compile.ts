import {
  aspectSize,
  computeContentDuration,
  containsPersian,
  detectDirection,
  FPS,
  projectDocSchema,
  type AudioClip,
  type Clip,
  type ImageClip,
  type MotionClip,
  type ProjectDoc,
  type TextClip,
  type Track,
  type VideoClip,
} from '@tadvingari/shared';
import { defaultParams } from '@tadvingari/shared';
import { getTemplate, jsLiteral, type TemplateDef, type TemplateRenderContext } from '@tadvingari/templates';
import {
  DEFAULT_FONT_FAMILY,
  fontFacesOf,
  fontStack,
  isBuiltinFont,
  sanitizeFontFamily,
  splitWords,
  wordsToHtml,
} from '@tadvingari/templates/lib';
import { effectiveTransitionDuration, isWordAnimation, textAnimationScript, transitionScript } from './animations';
import { applyCutsToDoc } from './cuts';
import {
  anchoredBoxCss,
  clampNum,
  escapeAttr,
  extensionFor,
  fontFormat,
  frameTransformCss,
  num,
  opacityCss,
  textStyleCss,
} from './style';
import type { CompileOptions, CompiledProject, ProjectFile, StaticFileRef } from './types';
import { watermarkCss, watermarkHtml } from './watermark';

export const DEFAULT_COMPOSITION_ID = 'tadvingari';
/** Name of the composition timeline variable in the generated script. */
export const TIMELINE_VAR = 'tl';
/** Project-relative path of GSAP inside a render project. */
export const GSAP_PROJECT_PATH = 'gsap.min.js';
/** Path (relative to `staticBaseUrl`) of the HyperFrames runtime in preview mode. */
export const RUNTIME_PROJECT_PATH = 'hyperframe.runtime.iife.js';
/** Fallback caption style when `doc.captions.styleId` is unknown. */
export const FALLBACK_CAPTION_STYLE = 'caption.classic';
/** Highest clip gain HyperFrames mixes (+12 dB). */
export const MAX_GAIN = 10 ** (12 / 20);

const COMPOSITION_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const EPS = 1e-6;

/**
 * Compile a ProjectDoc into a HyperFrames project (index.html + static files + media).
 * Isomorphic: no Node APIs here — file system work lives in `@tadvingari/composer/node`.
 *
 * Throws a ZodError for an invalid document and an Error for a missing static resolver,
 * an unresolvable asset, a file asset in preview mode or (render mode, see `unknownTemplates`)
 * a motion clip whose template is unknown.
 */
export function compileProject(input: ProjectDoc, opts: CompileOptions): CompiledProject {
  const parsed = projectDocSchema.parse(input);
  const doc = applyCutsToDoc(parsed);
  return new ProjectBuilder(doc, opts).build();
}

interface Lane {
  index: number;
  lastEnd: number;
}

/** A clip with the timeline lane (data-track-index) it was placed on. */
interface Placed<C extends Clip = Clip> {
  clip: C;
  track: Track;
  trackPos: number;
  clipPos: number;
  lane: number;
  /** Clip start/duration clamped to the composition. */
  start: number;
  duration: number;
}

class ProjectBuilder {
  private readonly files: Record<string, ProjectFile> = {};
  private readonly warnings: string[] = [];
  private readonly css: string[] = [];
  private readonly html: string[] = [];
  private readonly scripts: string[] = [];
  private readonly families = new Set<string>([DEFAULT_FONT_FAMILY]);
  private readonly customFonts = new Map<string, string>();
  private readonly assets = new Map<string, string>();
  private assetCounter = 0;
  private readonly width: number;
  private readonly height: number;
  private readonly unit: number;
  private readonly total: number;
  private readonly compositionId: string;
  private readonly preview: boolean;

  constructor(
    private readonly doc: ProjectDoc,
    private readonly opts: CompileOptions,
  ) {
    const size = aspectSize(doc.aspect, opts.quality);
    this.width = size.width;
    this.height = size.height;
    this.unit = Math.min(size.width, size.height) / 1080;
    this.total = Math.max(doc.duration, computeContentDuration(doc), 1 / FPS);
    this.compositionId = opts.compositionId ?? DEFAULT_COMPOSITION_ID;
    if (!COMPOSITION_ID_RE.test(this.compositionId)) throw new Error(`invalid compositionId: ${this.compositionId}`);
    this.preview = opts.mode === 'preview';
    if (this.preview && !opts.resolveStatic && !opts.staticBaseUrl) {
      throw new Error('compileProject: preview mode needs `staticBaseUrl` (or `resolveStatic`)');
    }
    if (!this.preview && !opts.resolveStatic) {
      throw new Error(
        'compileProject: render mode needs `resolveStatic` — use compileProjectForRender() from @tadvingari/composer/node',
      );
    }
  }

  build(): CompiledProject {
    this.registerCustomFonts();
    const placed = this.placeClips();
    let lanes = placed.lanes;
    for (const p of placed.items) this.emitClip(p);
    if (this.doc.captions?.enabled && this.doc.captions.segments.length > 0) {
      if (this.emitCaptions(lanes)) lanes += 1;
    }
    if (this.opts.watermark) {
      const layout = { width: this.width, height: this.height, duration: this.total, trackIndex: lanes };
      this.html.push(watermarkHtml(layout));
      this.css.push(watermarkCss(layout));
      lanes += 1;
    }
    const indexHtml = this.document();
    this.files['index.html'] = indexHtml;
    return {
      files: this.files,
      indexHtml,
      durationSec: round6(this.total),
      width: this.width,
      height: this.height,
      compositionId: this.compositionId,
      warnings: this.warnings,
    };
  }

  // -------------------------------------------------------------------------
  // Placement: one or more HyperFrames tracks (lanes) per document track, in z-order.
  // -------------------------------------------------------------------------

  private placeClips(): { items: Placed[]; lanes: number } {
    const items: Placed[] = [];
    let nextLane = 0;
    this.doc.tracks.forEach((track, trackPos) => {
      if (track.hidden) return;
      if (track.kind === 'audio' && track.muted) return;
      const lanes: Lane[] = [];
      const clips = track.clips
        .map((clip, clipPos) => ({ clip, clipPos }))
        .sort((a, b) => a.clip.start - b.clip.start || a.clipPos - b.clipPos);
      for (const { clip, clipPos } of clips) {
        if (clip.start >= this.total - EPS) {
          this.warnings.push(`clip ${clip.id} starts after the end of the project; skipped`);
          continue;
        }
        const duration = Math.min(clip.duration, this.total - clip.start);
        if (duration < EPS) continue;
        let lane = lanes.find((l) => l.lastEnd <= clip.start + EPS);
        if (!lane) {
          lane = { index: nextLane++, lastEnd: 0 };
          lanes.push(lane);
        }
        lane.lastEnd = clip.start + duration;
        items.push({ clip, track, trackPos, clipPos, lane: lane.index, start: clip.start, duration });
      }
    });
    // Document order = z-order: emit by lane so later tracks are later in the DOM.
    items.sort((a, b) => a.lane - b.lane || a.start - b.start);
    return { items, lanes: nextLane };
  }

  private emitClip(p: Placed): void {
    switch (p.clip.kind) {
      case 'video':
        return this.emitVideo(p as Placed<VideoClip>);
      case 'image':
        return this.emitImage(p as Placed<ImageClip>);
      case 'audio':
        return this.emitAudio(p as Placed<AudioClip>);
      case 'text':
        return this.emitText(p as Placed<TextClip>);
      case 'motion':
        return this.emitMotion(p as Placed<MotionClip>);
    }
  }

  private idOf(prefix: string, p: Placed): string {
    return `${prefix}${p.trackPos}_${p.clipPos}`;
  }

  private timing(p: Placed): string {
    return `data-start="${num(p.start)}" data-duration="${num(p.duration)}" data-track-index="${p.lane}"`;
  }

  private transitions(fxId: string, p: Placed): void {
    const target = { selector: `#${fxId}`, start: p.start, duration: p.duration, unit: this.unit };
    const s = [transitionScript(target, p.clip.transitionIn, 'in'), transitionScript(target, p.clip.transitionOut, 'out')]
      .filter(Boolean)
      .join('\n');
    if (s) this.scripts.push(s);
  }

  /** Audio attributes shared by <video> and <audio>. Returns '' when the clip is silent. */
  private audioAttrs(volume: number, fadeIn: number, fadeOut: number, duration: number): string {
    const attrs: string[] = [];
    const gain = clampNum(volume, 0, MAX_GAIN);
    if (Math.abs(gain - 1) > 1e-6) attrs.push(`data-volume="${num(gain, 6)}"`);
    const fi = clampNum(fadeIn, 0, duration);
    const fo = clampNum(fadeOut, 0, Math.max(0, duration - fi));
    if (fi > 0.001) attrs.push(`data-fade-in="${num(fi, 3)}"`);
    if (fo > 0.001) attrs.push(`data-fade-out="${num(fo, 3)}"`);
    return attrs.join(' ');
  }

  private emitVideo(p: Placed<VideoClip>): void {
    const c = p.clip;
    const id = this.idOf('v', p);
    const fx = `fx_${id}`;
    const src = this.assetSrc(c.assetId);
    const silent = !!p.track.muted || c.volume <= 0;
    const attrs = [
      `id="${id}"`,
      'class="clip tv-media"',
      `src="${escapeAttr(src)}"`,
      this.timing(p),
      `data-media-start="${num(Math.max(0, c.mediaStart))}"`,
    ];
    const speed = clampNum(c.speed, 0.1, 16);
    if (Math.abs(speed - 1) > 1e-6) attrs.push(`data-playback-rate="${num(speed)}"`);
    if (silent) {
      attrs.push('muted');
    } else {
      const fadeIn = effectiveTransitionDuration(c.transitionIn, p.duration);
      const fadeOut = effectiveTransitionDuration(c.transitionOut, p.duration);
      const audio = this.audioAttrs(c.volume, fadeIn, fadeOut, p.duration);
      if (audio) attrs.push(audio);
      attrs.push('data-has-audio="true"');
    }
    attrs.push('playsinline', 'preload="auto"', `style="object-fit:${c.fit === 'contain' ? 'contain' : 'cover'}"`);
    this.html.push(
      `<div class="tv-layer" style="z-index:${p.lane + 1};transform:${frameTransformCss(c.transform)};${opacityCss(c.transform)}"><div id="${fx}" class="tv-layer"><video ${attrs.join(' ')}></video></div></div>`,
    );
    this.transitions(fx, p);
  }

  private emitImage(p: Placed<ImageClip>): void {
    const c = p.clip;
    const id = this.idOf('i', p);
    const fx = `fx_${id}`;
    const kb = `kb_${id}`;
    const src = this.assetSrc(c.assetId);
    this.html.push(
      `<div class="tv-layer" style="z-index:${p.lane + 1};transform:${frameTransformCss(c.transform)};${opacityCss(c.transform)}"><div id="${fx}" class="tv-layer"><div id="${kb}" class="tv-layer"><img id="${id}" class="clip tv-media" src="${escapeAttr(src)}" ${this.timing(p)} alt="" style="object-fit:${c.fit === 'contain' ? 'contain' : 'cover'}"></div></div></div>`,
    );
    this.transitions(fx, p);
    if (c.kenBurns) {
      // Slow deterministic push-in / pull-out alternating by clip position.
      const zoomIn = (p.trackPos + p.clipPos) % 2 === 0;
      const from = zoomIn ? '{scale:1,xPercent:0}' : '{scale:1.14,xPercent:-2.5}';
      const to = zoomIn ? '{scale:1.14,xPercent:-2.5' : '{scale:1,xPercent:0';
      this.scripts.push(
        `tl.fromTo(${JSON.stringify(`#${kb}`)},${from},${to},duration:${num(p.duration)},ease:"none",immediateRender:false},${num(p.start)});`,
      );
    }
  }

  private emitAudio(p: Placed<AudioClip>): void {
    const c = p.clip;
    if (c.volume <= 0) return;
    const id = this.idOf('a', p);
    const src = this.assetSrc(c.assetId);
    const attrs = [`id="${id}"`, `src="${escapeAttr(src)}"`, this.timing(p), `data-media-start="${num(Math.max(0, c.mediaStart))}"`];
    const speed = clampNum(c.speed, 0.1, 16);
    if (Math.abs(speed - 1) > 1e-6) attrs.push(`data-playback-rate="${num(speed)}"`);
    const audio = this.audioAttrs(c.volume, c.fadeIn, c.fadeOut, p.duration);
    if (audio) attrs.push(audio);
    attrs.push('preload="auto"');
    this.html.push(`<audio ${attrs.join(' ')}></audio>`);
  }

  private emitText(p: Placed<TextClip>): void {
    const c = p.clip;
    const id = this.idOf('t', p);
    const fx = `fx_${id}`;
    const tx = `tx_${id}`;
    const family = this.textFamily(c);
    const style = textStyleCss(c.style, fontStack(family), this.unit);
    const words = isWordAnimation(c.animation);
    const body = textBody(c.text, words);
    // Word presets: the direction is set per line by textBody (see there), not by dir="auto".
    const dir = words ? textDirection(c.text) : 'auto';
    const maxWidth = Math.round(this.width * 0.9);
    this.html.push(
      `<div id="${id}" class="clip" ${this.timing(p)} style="z-index:${p.lane + 1}"><div id="${fx}" class="tv-layer"><div class="tv-text-box" style="${anchoredBoxCss(c.transform)}${opacityCss(c.transform)}max-width:${maxWidth}px;"><div id="${tx}" class="tv-text" dir="${dir}" lang="fa" style="${escapeAttr(style)}">${body}</div></div></div></div>`,
    );
    this.transitions(fx, p);
    const anim = textAnimationScript(
      {
        selector: `#${tx}`,
        wordSelector: `#${tx} .tv-w`,
        start: p.start,
        duration: p.duration,
        unit: this.unit,
        frameHeight: this.height,
      },
      c.animation,
    );
    if (anim) this.scripts.push(anim);
  }

  /** Bundle the custom font faces passed in `opts.fonts` (brand kit uploads). */
  private registerCustomFonts(): void {
    for (const f of this.opts.fonts ?? []) {
      const family = sanitizeFontFamily(f.family);
      if (!family || isBuiltinFont(family) || !f.assetId || this.customFonts.has(family)) continue;
      try {
        this.customFonts.set(family, this.assetSrc(f.assetId));
      } catch (err) {
        this.warnings.push(`font "${family}": ${(err as Error).message}; using ${DEFAULT_FONT_FAMILY}`);
      }
    }
  }

  private textFamily(c: TextClip): string {
    const requested = sanitizeFontFamily(c.style.fontFamily) ?? DEFAULT_FONT_FAMILY;
    if (isBuiltinFont(requested)) {
      this.families.add(requested);
      return requested;
    }
    if (this.customFonts.has(requested)) return requested;
    if (c.style.fontAssetId) {
      if (!this.customFonts.has(requested)) {
        const src = this.assetSrc(c.style.fontAssetId);
        this.customFonts.set(requested, src);
      }
      return requested;
    }
    this.warnings.push(`text clip ${c.id}: font "${requested}" is not bundled; using ${DEFAULT_FONT_FAMILY}`);
    return DEFAULT_FONT_FAMILY;
  }

  private templateFor(id: string): TemplateDef | undefined {
    return this.opts.templates ? this.opts.templates.get(id) : getTemplate(id);
  }

  private templateContext(def: TemplateDef, instanceId: string, start: number, duration: number, params: Record<string, string | number | boolean>): TemplateRenderContext {
    return {
      instanceId,
      params: { ...defaultParams(def.meta), ...params },
      aspect: this.doc.aspect,
      quality: this.opts.quality,
      width: this.width,
      height: this.height,
      start,
      duration,
      timelineVar: TIMELINE_VAR,
      fontFamily: sanitizeFontFamily(this.opts.brand?.bodyFontFamily) ?? DEFAULT_FONT_FAMILY,
      ...(this.opts.brand ? { brand: this.opts.brand } : {}),
      resolveAsset: (assetId: string) => (assetId ? this.assetSrc(assetId) : ''),
    };
  }

  private emitTemplateOutput(def: TemplateDef, ctx: TemplateRenderContext): string {
    const out = def.render(ctx);
    this.css.push(out.css);
    if (out.script) this.scripts.push(out.script);
    for (const f of out.fonts ?? []) if (isBuiltinFont(f)) this.families.add(f);
    return out.html;
  }

  private emitMotion(p: Placed<MotionClip>): void {
    const c = p.clip;
    const def = this.templateFor(c.templateId);
    if (!def) {
      const policy = this.opts.unknownTemplates ?? (this.preview ? 'skip' : 'error');
      if (policy === 'error') throw new Error(`motion clip ${c.id}: unknown template "${c.templateId}"`);
      this.warnings.push(`motion clip ${c.id}: unknown template "${c.templateId}"; skipped`);
      return;
    }
    const id = this.idOf('m', p);
    const fx = `fx_${id}`;
    const ctx = this.templateContext(def, `${id}i`, p.start, p.duration, c.params);
    const inner = this.emitTemplateOutput(def, ctx);
    this.html.push(
      `<div id="${id}" class="clip" ${this.timing(p)} style="z-index:${p.lane + 1}"><div id="${fx}" class="tv-layer">\n${inner}\n</div></div>`,
    );
    this.transitions(fx, p);
  }

  /**
   * `doc.captions.params` filtered to what the caption style declares: unknown keys, wrong value
   * types, unknown select options and image params are dropped (with a warning), numbers are
   * clamped to the param's range. Everything else falls back to the style's defaults.
   */
  private captionParams(def: TemplateDef, raw: Record<string, string | number | boolean> | undefined): Record<string, string | number | boolean> {
    const out: Record<string, string | number | boolean> = {};
    if (!raw) return out;
    const defs = new Map(def.meta.params.map((p) => [p.key, p]));
    for (const [key, value] of Object.entries(raw)) {
      const pd = defs.get(key);
      let accepted: string | number | boolean | undefined;
      if (pd) {
        switch (pd.type) {
          case 'number':
            if (typeof value === 'number' && Number.isFinite(value)) accepted = Math.min(pd.max ?? Infinity, Math.max(pd.min ?? -Infinity, value));
            break;
          case 'boolean':
            if (typeof value === 'boolean') accepted = value;
            break;
          case 'select':
            if (typeof value === 'string' && pd.options.some((o) => o.value === value)) accepted = value;
            break;
          case 'text':
          case 'textarea':
            if (typeof value === 'string') accepted = pd.maxLength ? value.slice(0, pd.maxLength) : value;
            break;
          case 'color':
          case 'font':
            if (typeof value === 'string') accepted = value;
            break;
          case 'image':
            break;
        }
      }
      if (accepted === undefined) this.warnings.push(`captions: param "${key}" is not supported by caption style "${def.meta.id}"; ignored`);
      else out[key] = accepted;
    }
    return out;
  }

  private emitCaptions(lane: number): boolean {
    const cap = this.doc.captions!;
    let def = this.templateFor(cap.styleId);
    if (!def || def.meta.kind !== 'caption') {
      this.warnings.push(`captions: unknown caption style "${cap.styleId}"; using ${FALLBACK_CAPTION_STYLE}`);
      def = this.templateFor(FALLBACK_CAPTION_STYLE);
    }
    if (!def) {
      this.warnings.push('captions: no caption style available; captions skipped');
      return false;
    }
    const ctx = this.templateContext(def, 'cap', 0, this.total, this.captionParams(def, cap.params));
    ctx.captions = {
      segments: cap.segments,
      position: cap.position,
      fontScale: cap.fontScale,
      ...(cap.highlightColor ? { highlightColor: cap.highlightColor } : {}),
    };
    const inner = this.emitTemplateOutput(def, ctx);
    this.html.push(
      `<div id="captions" class="clip" data-start="0" data-duration="${num(this.total)}" data-track-index="${lane}" data-timeline-role="captions" data-caption-root="true" style="z-index:${lane + 1}">\n${inner}\n</div>`,
    );
    return true;
  }

  // -------------------------------------------------------------------------
  // Files: media assets and static runtime files.
  // -------------------------------------------------------------------------

  private assetSrc(assetId: string): string {
    const cached = this.assets.get(assetId);
    if (cached !== undefined) return cached;
    const source = this.opts.resolveAsset(assetId);
    let src: string;
    if (this.preview) {
      if (source.kind !== 'url') throw new Error(`compileProject: asset ${assetId} must be a URL in preview mode`);
      src = source.url;
    } else {
      const ext = extensionFor(source.mime, source.kind === 'file' ? source.path : source.url);
      src = `assets/a${++this.assetCounter}${ext}`;
      this.files[src] = source.kind === 'file' ? { copyFrom: source.path } : { url: source.url };
    }
    this.assets.set(assetId, src);
    return src;
  }

  private staticSrc(ref: StaticFileRef, projectPath: string): string {
    const file = this.opts.resolveStatic
      ? this.opts.resolveStatic(ref, projectPath)
      : { url: `${this.opts.staticBaseUrl!.replace(/\/+$/, '')}/${projectPath}` };
    this.files[projectPath] = file;
    if (this.preview && typeof file === 'object' && 'url' in file) return file.url;
    return projectPath;
  }

  private fontCss(): string {
    const rules: string[] = [];
    for (const family of this.families) {
      if (!isBuiltinFont(family)) continue;
      for (const face of fontFacesOf(family)) {
        const src = this.staticSrc({ kind: 'font', face }, face.projectPath);
        rules.push(
          `@font-face{font-family:"${face.family}";src:url("${escapeAttr(src)}") format("woff2");font-weight:${face.weight};font-style:normal;font-display:block;}`,
        );
      }
    }
    for (const [family, src] of this.customFonts) {
      const ext = extensionFor('', src);
      rules.push(
        `@font-face{font-family:"${family}";src:url("${escapeAttr(src)}") format("${fontFormat(ext)}");font-weight:100 900;font-style:normal;font-display:block;}`,
      );
    }
    return rules.join('\n');
  }

  private document(): string {
    const W = this.width;
    const H = this.height;
    const bg = backgroundCss(this.doc.background);
    const runtime = this.preview ? `<script src="${escapeAttr(this.staticSrc({ kind: 'runtime' }, RUNTIME_PROJECT_PATH))}"></script>\n` : '';
    const gsap = this.staticSrc({ kind: 'gsap' }, GSAP_PROJECT_PATH);
    const fonts = this.fontCss();
    const title = escapeAttr(this.opts.title ?? 'تدوین‌گر');
    const id = this.compositionId;
    return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${W}, height=${H}">
<meta name="generator" content="tadvingari-composer">
<title>${title}</title>
${runtime}<script src="${escapeAttr(gsap)}"></script>
<style>
${fonts}
*{box-sizing:border-box;}
html,body{margin:0;padding:0;width:${W}px;height:${H}px;overflow:hidden;background:${bg};}
#stage{position:relative;width:${W}px;height:${H}px;overflow:hidden;background:${bg};font-family:${fontStack(DEFAULT_FONT_FAMILY)};}
.clip{position:absolute;left:0;top:0;width:100%;height:100%;visibility:hidden;}
.tv-layer{position:absolute;left:0;top:0;width:100%;height:100%;}
.tv-media{display:block;}
.tv-text-box{position:absolute;width:max-content;}
.tv-text{white-space:pre-wrap;overflow-wrap:break-word;unicode-bidi:plaintext;font-kerning:normal;text-rendering:geometricPrecision;-webkit-font-smoothing:antialiased;}
.tv-w{display:inline-block;}
.tv-ltr{unicode-bidi:isolate;direction:ltr;}
${this.css.join('\n')}
</style>
</head>
<body>
<div id="stage" data-composition-id="${id}" data-start="0" data-width="${W}" data-height="${H}">
${this.html.join('\n')}
</div>
<script>
var ${TIMELINE_VAR} = gsap.timeline({ paused: true });
${this.scripts.join('\n')}
${TIMELINE_VAR}.set({}, {}, ${num(this.total)});
window.__timelines = window.__timelines || {};
window.__timelines[${jsLiteral(id)}] = ${TIMELINE_VAR};
</script>
</body>
</html>
`;
  }
}

const RLM = '\u200f';
const LRM = '\u200e';

/** Base direction of a line of text: any Persian letter makes it RTL (else first strong char). */
function lineDirection(line: string): 'rtl' | 'ltr' {
  return containsPersian(line) ? 'rtl' : detectDirection(line);
}

/** Direction of the first non-empty line (the text box's own direction for word presets). */
function textDirection(text: string): 'rtl' | 'ltr' {
  const first = text.split(/\r\n?|\n/).find((l) => l.trim());
  return lineDirection(first ?? '');
}

/**
 * Text clip content: escaped, newline-preserving; word presets wrap each word in a span.
 *
 * Word spans are inline-blocks, which the bidi algorithm treats as neutral, so under
 * `unicode-bidi:plaintext` a line made only of word spans would always lay out LTR (Persian words
 * reversed). Each line therefore starts with an invisible strong mark (RLM for lines with Persian
 * letters, LRM otherwise) that sets that line's paragraph direction, and runs of LTR words are
 * isolated in a `dir="ltr"` span (wordsToHtml) so English phrases keep their order inside Persian.
 */
function textBody(text: string, wordSpans: boolean): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (!wordSpans) return lines.map((l) => escapeAttr(l)).join('<br>');
  return lines
    .map((line) => {
      const words = splitWords(line);
      if (!words.length) return '';
      const mark = lineDirection(line) === 'rtl' ? RLM : LRM;
      return mark + wordsToHtml(words, { wordClass: 'tv-w', ltrClass: 'tv-ltr' });
    })
    .join('<br>');
}

function backgroundCss(input: string): string {
  const v = input.trim();
  if (/^(linear|radial)-gradient\(/i.test(v) && /^[#\w\s.,()%-]+$/.test(v) && !/url\s*\(|expression|var\s*\(/i.test(v)) return v;
  return /^#[0-9a-f]{3,8}$|^rgba?\([\d\s.,%]+\)$|^hsla?\([\d\s.,%deg]+\)$|^[a-z]{3,20}$/i.test(v) ? v : '#000000';
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
