// Edit time and source time (contract v1, "Transport").
// Segments use the source clock. Captions and zooms use the edit clock,
// which starts at zero. Intervals include their start and exclude their end.
// The end card is appended after the last segment.

import { segmentDuration } from './format';
import type { Caption, CaptionPosition, Edit, Zoom } from '../data/contract';

export type Frame =
  | { kind: 'clip'; segment: number; sourceTime: number }
  | { kind: 'end_card'; text: string }
  | { kind: 'end' };

/** Length of the cut alone, without the end card. */
export function cutDuration(edit: Pick<Edit, 'segments'>): number {
  return edit.segments.reduce((sum, s) => sum + segmentDuration(s), 0);
}

/** What is on screen at edit time `t`. */
export function frameAt(edit: Pick<Edit, 'segments' | 'end_card'>, t: number): Frame {
  let start = 0;
  for (let i = 0; i < edit.segments.length; i += 1) {
    const segment = edit.segments[i];
    const length = segmentDuration(segment);
    if (t < start + length) {
      const elapsed = Math.max(0, t - start);
      const offset = segment.speed === undefined ? elapsed : elapsed * (segment.out - segment.in) / length;
      return { kind: 'clip', segment: i, sourceTime: segment.in + offset };
    }
    start += length;
  }
  if (edit.end_card && t < start + edit.end_card.duration) return { kind: 'end_card', text: edit.end_card.text };
  return { kind: 'end' };
}

export function captionAt(edit: Pick<Edit, 'captions'>, t: number): Caption | null {
  return edit.captions.find((c) => t >= c.start && t < c.end) ?? null;
}

/**
 * Where a caption sits (D32): its own `position`, or the place of the style.
 * Mirrors engine/render.py: bottom for the "original" look, centre otherwise.
 */
export function captionPosition(edit: Pick<Edit, 'look'>, caption: Caption): CaptionPosition {
  return caption.position ?? (edit.look === 'original' ? 'bottom' : 'center');
}

export function zoomAt(edit: Pick<Edit, 'zooms'>, t: number): Zoom | null {
  return edit.zooms.find((z) => t >= z.at && t < z.at + z.duration) ?? null;
}
