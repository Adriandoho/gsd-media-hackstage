import { ZoomIn } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import type { CaptionPosition } from '../data/contract';
import { Badge, type BadgeTone } from './Badge';

interface PlayerProps {
  /** For example "v2 · în lucru". Always says which version is on screen. */
  versionLabel: string;
  versionTone: BadgeTone;
  /** Drawn by the simulation only. An engine render carries its captions in the picture. */
  caption?: { text: string; emphasis?: boolean; position?: CaptionPosition } | null;
  /** Shown while a zoom is part of this version, for example "Zoom 1,15× la 1,20 s". */
  zoomNote?: string | null;
  /**
   * Bottom right note about what is being shown, for example "Simulare în browser".
   * Not for an engine render: that corner can carry the AI mark of the clip itself.
   */
  hint?: string;
  /** The video element. Without it the player shows a drawn placeholder. */
  children?: ReactNode;
  /** A rendered preview carries its own AI mark. Its version is in the transport toolbar. */
  labeledRender?: boolean;
  style?: CSSProperties;
  className?: string;
}

/**
 * Where the simulation draws a caption. The centre is the place in the approved
 * frame. The top starts below the two labels, which stack in a narrow player.
 */
const captionPlace: Record<CaptionPosition, string> = {
  top: 'top-12 @max-[250px]:top-[76px]',
  center: 'top-[62%]',
  bottom: 'top-[82%]',
};

/** Drawn stand-in for a clip: a head and shoulders, no real person. */
export function PlayerPlaceholder() {
  return (
    <div aria-hidden className="absolute inset-0">
      <div className="absolute top-[27.5%] left-[35.6%] aspect-square w-[28.9%] rounded-full bg-white/[0.07]" />
      <div className="absolute top-[46.9%] bottom-0 left-[15.6%] w-[68.9%] rounded-t-[999px] bg-white/[0.07]" />
    </div>
  );
}

/**
 * 9:16 player frame. The AI label is part of the frame and has no switch:
 * every generated or AI-edited result must show it (contract: ai_label).
 */
export function Player({
  versionLabel,
  versionTone,
  caption,
  zoomNote,
  hint,
  children,
  labeledRender = false,
  style,
  className = '',
}: PlayerProps) {
  return (
    <div
      style={style}
      className={`@container relative shrink-0 overflow-hidden rounded-lg border border-border-subtle bg-[linear-gradient(180deg,#4a3b37_0%,#2b2527_55%,#17181c_100%)] ${className}`}
    >
      {children ?? <PlayerPlaceholder />}

      {labeledRender ? <span className="sr-only">{versionLabel} · Generat cu AI</span> : <>
        <Badge tone={versionTone} className="absolute top-3 left-3">{versionLabel}</Badge>
        <Badge tone="ai" className="absolute top-3 right-3 @max-[250px]:top-11 @max-[250px]:right-auto @max-[250px]:left-3">
          Generat cu AI
        </Badge>
      </>}

      {caption && (
        <p
          className={`absolute inset-x-5 ${captionPlace[caption.position ?? 'center']} text-center t-caption [text-shadow:0_2px_8px_rgb(0_0_0/0.6)] ${
            caption.emphasis ? 'text-status-working' : 'text-text-primary'
          }`}
        >
          {caption.text}
        </p>
      )}

      {zoomNote && (
        <Badge
          tone="working"
          icon={<ZoomIn aria-hidden className="size-3.5" strokeWidth={1.5} />}
          className="absolute bottom-3 left-3"
        >
          {zoomNote}
        </Badge>
      )}
      {hint && <span className="absolute right-3 bottom-3.5 t-label text-text-muted @max-[250px]:hidden">{hint}</span>}
    </div>
  );
}
