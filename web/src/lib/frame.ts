// The shape of a clip on screen, and what the engine draws into its renders.

const COMMON: [number, number][] = [
  [9, 16],
  [16, 9],
  [1, 1],
  [4, 5],
  [3, 4],
  [4, 3],
];

/**
 * Names a clip's shape from width / height, written as an edit's `aspect` is:
 * 0.5625 -> "9:16", 2.387 -> "2.39:1". Common shapes are matched within 1%.
 */
export function ratioLabel(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '';
  const known = COMMON.find(([w, h]) => Math.abs(ratio - w / h) / (w / h) < 0.01);
  if (known) return `${known[0]}:${known[1]}`;
  return ratio >= 1 ? `${ratio.toFixed(2)}:1` : `1:${(1 / ratio).toFixed(2)}`;
}

/**
 * Where the engine's "GENERAT CU AI" label ends, as a fraction of the frame
 * height. Mirrors engine/render.py: the text sits at y = max(14, height / 24),
 * its size is max(12, 14 × unit) with unit = min(width / 540, height / 420),
 * and its box adds 8 px above and below. Glyphs run a little taller than the
 * font size, hence the 1.2. 540×960 gives 0.068 (measured: 65 of 960), and
 * 1288×540 gives 0.097. If the engine moves its label, change this with it.
 */
export function engineLabelBottom(width: number, height: number): number {
  const unit = Math.min(width / 540, height / 420);
  const size = Math.max(12, Math.round(14 * unit));
  const y = Math.max(14, Math.round(height / 24));
  return (y + 1.2 * size + 8) / height;
}

/**
 * How the size of a final export is written. The engine renders the short
 * side at 1080 px and keeps the edit's own shape (engine/render.py), and a job
 * carries no dimensions. So 9:16 is 1080×1920, and any other shape is named:
 * "1080p · 2.39:1".
 */
export function exportSizeLabel(aspect: string | undefined): string {
  return !aspect || aspect === '9:16' ? '1080×1920' : `1080p · ${aspect}`;
}

/**
 * Width / height of a shape written the way an edit's `aspect` is:
 * "9:16" -> 0.5625, "2.39:1" -> 2.39. Null for any other text.
 */
export function aspectRatio(aspect: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(aspect);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? width / height : null;
}
