import { describe, expect, it } from 'vitest';
import { exampleRevisePosition, exampleEditV1, exampleEditV2 } from '../data/examples';
import { editDuration } from './format';
import { captionAt, captionPosition, cutDuration, frameAt, zoomAt } from './timeline';

describe('edit time against the contract examples', () => {
  it('measures the cut and the whole edit', () => {
    expect(cutDuration(exampleEditV1)).toBeCloseTo(6.05, 5);
    expect(editDuration(exampleEditV1)).toBeCloseTo(7.55, 5);
    expect(editDuration(exampleEditV2)).toBeCloseTo(7.55, 5);
  });

  it('maps edit time to source time across the cut', () => {
    expect(frameAt(exampleEditV1, 0)).toEqual({ kind: 'clip', segment: 0, sourceTime: 0.4 });
    const beforeCut = frameAt(exampleEditV1, 2.69);
    expect(beforeCut.kind).toBe('clip');
    if (beforeCut.kind === 'clip') {
      expect(beforeCut.segment).toBe(0);
      expect(beforeCut.sourceTime).toBeCloseTo(3.09, 5);
    }
    // The first segment is 2.70 s long. Its end is excluded, so 2.71 is already past the cut.
    const afterCut = frameAt(exampleEditV1, 2.71);
    expect(afterCut.kind).toBe('clip');
    if (afterCut.kind === 'clip') {
      expect(afterCut.segment).toBe(1);
      expect(afterCut.sourceTime).toBeCloseTo(3.86, 5);
    }
  });

  it('shows the end card after the last segment and nothing after the end', () => {
    expect(frameAt(exampleEditV1, 6.1)).toEqual({ kind: 'end_card', text: 'Link în bio' });
    expect(frameAt(exampleEditV1, 7.5)).toEqual({ kind: 'end_card', text: 'Link în bio' });
    expect(frameAt(exampleEditV1, 7.6)).toEqual({ kind: 'end' });
    expect(frameAt({ ...exampleEditV1, end_card: null }, 6.1)).toEqual({ kind: 'end' });
  });

  it('includes the start of a caption and excludes its end', () => {
    expect(captionAt(exampleEditV1, 0)?.text).toBe('Ăsta');
    expect(captionAt(exampleEditV1, 0.45)?.text).toBe('e ceasul');
    expect(captionAt(exampleEditV1, 1.1)).toBeNull();
    expect(captionAt(exampleEditV1, 2.7)?.text).toBe('meu.');
    expect(captionAt(exampleEditV1, 3.05)).toBeNull();
  });

  it('zooms only in v1 and only between 1.20 s and 1.50 s', () => {
    expect(zoomAt(exampleEditV1, 1.19)).toBeNull();
    expect(zoomAt(exampleEditV1, 1.2)?.scale).toBe(1.15);
    // The moments the engine team compares: different at 1.35 s, identical again at 1.60 s.
    expect(zoomAt(exampleEditV1, 1.35)?.scale).toBe(1.15);
    expect(zoomAt(exampleEditV2, 1.35)).toBeNull();
    expect(zoomAt(exampleEditV1, 1.6)).toBeNull();
    expect(zoomAt(exampleEditV2, 1.6)).toBeNull();
  });

  it('D32: places a caption where it says, or where its style keeps captions', () => {
    const [first, second] = exampleRevisePosition.changes.captions;
    expect(captionPosition(exampleEditV2, first)).toBe('top');
    expect(captionPosition(exampleEditV2, second)).toBe('center');
    expect(captionPosition({ look: 'original' }, second)).toBe('bottom');
  });
});

it('matches retimed segments to the exact 60 Hz render, keeping the card duration', () => {
  const edit = { ...exampleEditV1, segments: [
    { src: 'first', in: 0, out: 1, speed: 2 },
    { src: 'first', in: 1, out: 1.5, speed: 0.5 },
    { src: 'first', in: 1.5, out: 1.6, speed: 1.3 },
  ] };
  expect(cutDuration(edit)).toBeCloseTo(95 / 60);
  expect(editDuration(edit)).toBeCloseTo(95 / 60 + 1.5);
  expect(frameAt(edit, 0.25)).toEqual({ kind: 'clip', sourceTime: 0.5, segment: 0 });
  expect(frameAt(edit, 1)).toEqual({ kind: 'clip', sourceTime: 1.25, segment: 1 });
  expect(frameAt(edit, 95 / 60).kind).toBe('end_card');
});
