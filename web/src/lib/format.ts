// Romanian number and time formatting used across the rooms.

/** 1.2 -> "1,20" */
export function seconds(value: number, digits = 2): string {
  return value.toFixed(digits).replace('.', ',');
}

/** 1.2 -> "1,20 s" */
export function secondsLabel(value: number, digits = 2): string {
  return `${seconds(value, digits)} s`;
}

/** 0 and 0.45 -> "0,00–0,45" */
export function range(start: number, end: number): string {
  return `${seconds(start)}–${seconds(end)}`;
}

/** 1.2 -> "0:01,20" */
export function clock(value: number): string {
  const safe = Math.max(0, value);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  const whole = Math.floor(rest);
  const hundredths = Math.round((rest - whole) * 100);
  // 59.999 rounds up to a full second.
  const carry = hundredths === 100 ? 1 : 0;
  const s = String(whole + carry).padStart(2, '0');
  const c = String(carry ? 0 : hundredths).padStart(2, '0');
  return `${minutes}:${s},${c}`;
}

/** 1.15 -> "1,15×" */
export function scale(value: number): string {
  return `${seconds(value)}×`;
}

type SegmentTiming = { in: number; out: number; speed?: number };

/** Use the worker's 60 Hz grid at both ends of a retimed source interval. */
export function segmentDuration(segment: SegmentTiming): number {
  if (segment.speed === undefined) return segment.out - segment.in;
  const ticks = Math.round(segment.out * 60) - Math.round(segment.in * 60);
  return Math.max(1, Math.round(ticks / segment.speed)) / 60;
}

/** Length of an edit in seconds: its segments plus the end card. */
export function editDuration(edit: {
  segments: SegmentTiming[];
  end_card: { duration: number } | null;
}): number {
  const cut = edit.segments.reduce((sum, s) => sum + segmentDuration(s), 0);
  return cut + (edit.end_card?.duration ?? 0);
}
