import { describe, expect, it } from 'vitest';
import { captionsConfigSchema, emptyProjectDoc, type ProjectDoc } from '@tadvingari/shared';
import { getTemplate } from '@tadvingari/templates';
import { captionParamValues, editableCaptionParams, pruneCaptionParams, setCaptionParam, switchCaptionStyle, withCaptionParams, withCaptions } from './ops';

const karaoke = getTemplate('caption.karaoke')!.meta.params;
const classic = getTemplate('caption.classic')!.meta.params;

function docWithCaptions(): ProjectDoc {
  return withCaptions(emptyProjectDoc('9:16'), {
    styleId: 'caption.karaoke',
    segments: [{ id: 's1', start: 0, end: 1, words: [{ text: 'سلام', start: 0, end: 1 }] }],
  });
}

describe('caption style params (captions.params)', () => {
  it('the form shows colour, font and word-count params but not highlightColor (own swatch row)', () => {
    const keys = editableCaptionParams(karaoke).map((p) => p.key);
    expect(keys).toEqual(expect.arrayContaining(['textColor', 'maxWords', 'font', 'strokeColor']));
    expect(keys).not.toContain('highlightColor');
  });

  it('values are the overrides on top of the style defaults', () => {
    const params = editableCaptionParams(karaoke);
    const values = captionParamValues(params, { maxWords: 3 });
    expect(values.maxWords).toBe(3);
    expect(values.textColor).toBe('#FFFFFF');
    expect(values.strokeColor).toBe('#000000');
  });

  it('stores only real changes, clamps numbers and drops invalid values', () => {
    const params = editableCaptionParams(karaoke);
    let doc = setCaptionParam(docWithCaptions(), params, 'maxWords', 99);
    expect(doc.captions?.params).toEqual({ maxWords: 14 });
    doc = setCaptionParam(doc, params, 'textColor', '#ff0000');
    doc = setCaptionParam(doc, params, 'font', 'Sahel');
    expect(doc.captions?.params).toEqual({ maxWords: 14, textColor: '#ff0000', font: 'Sahel' });
    // Back to the default (case-insensitive for colours) removes the override.
    doc = setCaptionParam(doc, params, 'textColor', '#ffffff');
    expect(doc.captions?.params).toEqual({ maxWords: 14, font: 'Sahel' });
    expect(setCaptionParam(doc, params, 'maxWords', 'many')).toBe(doc);
    expect(setCaptionParam(doc, params, 'unknown', 1)).toBe(doc);
    expect(captionsConfigSchema.safeParse(doc.captions).success).toBe(true);
  });

  it('switching style keeps the overrides the new style declares and drops the rest', () => {
    let doc = setCaptionParam(docWithCaptions(), editableCaptionParams(karaoke), 'strokeColor', '#112233');
    doc = setCaptionParam(doc, editableCaptionParams(karaoke), 'maxWords', 3);
    const switched = switchCaptionStyle(doc, 'caption.classic', classic);
    expect(switched.captions?.styleId).toBe('caption.classic');
    expect(switched.captions?.params).toEqual({ maxWords: 3 });
    expect(classic.some((p) => p.key === 'strokeColor')).toBe(false);
  });

  it('reset removes the params field entirely (old documents stay identical)', () => {
    const doc = setCaptionParam(docWithCaptions(), editableCaptionParams(karaoke), 'maxWords', 3);
    const reset = withCaptionParams(doc, undefined);
    expect(reset.captions && 'params' in reset.captions).toBe(false);
    expect(pruneCaptionParams(undefined, karaoke)).toBeUndefined();
    expect(pruneCaptionParams({ maxWords: 5 }, karaoke)).toBeUndefined(); // 5 is karaoke's default
  });
});
