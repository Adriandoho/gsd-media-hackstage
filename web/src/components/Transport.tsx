import { Pause, Play } from 'lucide-react';
import type { CSSProperties } from 'react';
import { clock } from '../lib/format';

interface TransportProps {
  /** Current position in seconds, in edit time. */
  time: number;
  duration: number;
  playing?: boolean;
  /** Caption start times in seconds. */
  captionMarks?: number[];
  /** Zoom start times in seconds. */
  zoomMarks?: number[];
  onToggle?: () => void;
  onSeek?: (time: number) => void;
  style?: CSSProperties;
  className?: string;
}

export function Transport({
  time,
  duration,
  playing = false,
  captionMarks = [],
  zoomMarks = [],
  onToggle,
  onSeek,
  style,
  className = '',
}: TransportProps) {
  const percent = (value: number) => (duration > 0 ? Math.min(100, Math.max(0, (value / duration) * 100)) : 0);

  return (
    <div style={style} className={`flex h-9 shrink-0 items-center gap-3 ${className}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-label={playing ? 'Pauză' : 'Redă'}
        className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border-default bg-bg-raised text-text-primary transition-colors hover:bg-bg-hover"
      >
        {playing ? (
          <Pause aria-hidden className="size-3.5 fill-current" strokeWidth={1.5} />
        ) : (
          <Play aria-hidden className="size-3.5 translate-x-px fill-current" strokeWidth={1.5} />
        )}
      </button>
      <span className="shrink-0 t-label text-text-primary">{clock(time)}</span>
      <div className="relative h-4 min-w-0 flex-1">
        <div className="absolute inset-x-0 top-1.5 h-1 rounded-full bg-bg-hover" />
        <div className="absolute top-1.5 left-0 h-1 rounded-full bg-accent-default" style={{ width: `${percent(time)}%` }} />
        {captionMarks.map((mark) => (
          <span
            key={`c${mark}`}
            aria-hidden
            className="absolute top-[3px] h-2.5 w-0.5 rounded-full bg-text-muted"
            style={{ left: `${percent(mark)}%` }}
          />
        ))}
        {zoomMarks.map((mark) => (
          <span
            key={`z${mark}`}
            aria-hidden
            className="absolute top-[3px] h-2.5 w-0.5 rounded-full bg-status-working"
            style={{ left: `${percent(mark)}%` }}
          />
        ))}
        <span
          aria-hidden
          className="absolute top-0.5 h-3 w-[9px] -translate-x-1/2 rounded-full bg-text-primary"
          style={{ left: `${percent(time)}%` }}
        />
        <input
          type="range"
          min={0}
          max={duration}
          step={0.01}
          value={Math.min(time, duration)}
          onChange={(event) => onSeek?.(Number(event.target.value))}
          aria-label="Poziție în montaj"
          aria-valuetext={`${clock(time)} din ${clock(duration)}`}
          className="absolute inset-0 w-full cursor-pointer opacity-0"
        />
      </div>
      <span className="shrink-0 t-label text-text-muted">{clock(duration)}</span>
    </div>
  );
}
