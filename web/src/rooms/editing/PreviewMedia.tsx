import { useEffect, useRef, type RefObject } from 'react';
import { PlayerPlaceholder } from '../../components/Player';
import type { Edit } from '../../data/contract';
import { frameAt, zoomAt } from '../../lib/timeline';

type ClockedVideo = Pick<HTMLVideoElement, 'currentTime' | 'duration' | 'ended' | 'paused' | 'play' | 'pause'>;

/** How far a playing video may run from the clock before it is pulled back, and a paused one. */
const DRIFT_PLAYING = 0.25;
const DRIFT_PAUSED = 0.02;

function moveTo(video: ClockedVideo, time: number) {
  try {
    video.currentTime = time;
  } catch {
    // Metadata not loaded yet. The loadedmetadata listener below tries again.
  }
}

/**
 * Puts a video element on the room's clock. While playing, the video runs on
 * its own and is only pulled back when it drifts or the edit jumps to another
 * segment. While paused it follows the clock exactly. `target` null means
 * nothing from the clip is on screen (the end card), so the video rests.
 *
 * The clock can run past the end of this file: the shorter version of a
 * compared pair, an edit a little longer than its render, or a picked clip
 * shorter than the example edit. The video then rests on its last frame. It is
 * never played there, because playing an ended video starts it again from 0.
 * It follows the clock again once the clock is back inside the file.
 */
export function followClock(video: ClockedVideo, target: number | null, playing: boolean) {
  if (target === null) {
    if (!video.paused) video.pause();
    return;
  }
  const tolerance = playing ? DRIFT_PLAYING : DRIFT_PAUSED;
  const end = video.duration;
  // A video that ran a little ahead of the clock ends first. It waits there for the clock.
  if (Number.isFinite(end) && end > 0 && (target >= end || (video.ended && target > end - tolerance))) {
    if (video.ended) return;
    const lastFrames = end - video.currentTime;
    // Close to its end and still running: it gets there on its own, with its last frames and sound.
    if (playing && !video.paused && lastFrames >= 0 && lastFrames <= DRIFT_PLAYING) return;
    if (!video.paused) video.pause();
    if (Math.abs(lastFrames) > DRIFT_PAUSED) moveTo(video, end);
    return;
  }
  if (Math.abs(video.currentTime - target) > tolerance) moveTo(video, target);
  if (playing && video.paused) void video.play().catch(() => undefined);
  if (!playing && !video.paused) video.pause();
}

/**
 * Keeps the element on the clock, also across a change of file. A new file
 * starts at 0, and while paused no tick comes to move it, so the clock is
 * applied again when `src` changes and once more when the new file can seek.
 */
function useFollowClock(
  ref: RefObject<HTMLVideoElement | null>,
  target: number | null,
  playing: boolean,
  src: string | null,
) {
  const wanted = useRef({ target, playing });
  useEffect(() => {
    wanted.current = { target, playing };
    if (ref.current) followClock(ref.current, target, playing);
  }, [ref, target, playing, src]);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const onReady = () => followClock(video, wanted.current.target, wanted.current.playing);
    video.addEventListener('loadedmetadata', onReady);
    return () => video.removeEventListener('loadedmetadata', onReady);
  }, [ref, src]);
}

/** Width and height of the clip as displayed, once the browser knows them. */
type SizeHandler = (width: number, height: number) => void;

function reportSize(video: HTMLVideoElement, onSize?: SizeHandler) {
  if (onSize && video.videoWidth > 0 && video.videoHeight > 0) onSize(video.videoWidth, video.videoHeight);
}

/** Length of the clip in seconds, once the browser has read it from the file. */
type LengthHandler = (seconds: number) => void;

interface SimulatedMediaProps {
  edit: Edit;
  /** Edit time in seconds. The room's clock is the master. */
  time: number;
  playing: boolean;
  /** Object URL of the clip picked in the browser, or null for the drawn stand-in. */
  src: string | null;
  muted?: boolean;
  onSize?: SizeHandler;
  onLength?: LengthHandler;
}

/**
 * D27. Applies an edit in the browser on top of the local clip: the cuts by
 * seeking the source, the zoom as a scale, the end card as an overlay.
 * This is a simulation for examples mode. It is not a render and must sit
 * under a visible "Simulare" label. Real previews come from the engine.
 */
export function SimulatedMedia({ edit, time, playing, src, muted = false, onSize, onLength }: SimulatedMediaProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const frame = frameAt(edit, time);
  const zoom = zoomAt(edit, time);
  useFollowClock(videoRef, frame.kind === 'clip' ? frame.sourceTime : null, playing, src);

  return (
    <>
      <div
        data-zoom={zoom ? zoom.scale : undefined}
        className="absolute inset-0 origin-center"
        style={{ transform: zoom ? `scale(${zoom.scale})` : undefined }}
      >
        {src ? (
          <video
            ref={videoRef}
            src={src}
            muted={muted}
            playsInline
            preload="auto"
            onLoadedMetadata={(event) => {
              reportSize(event.currentTarget, onSize);
              onLength?.(event.currentTarget.duration);
            }}
            className="size-full object-contain"
          />
        ) : (
          <PlayerPlaceholder />
        )}
      </div>
      {frame.kind !== 'clip' && edit.end_card && (
        <div data-end-card className="absolute inset-0 flex items-center justify-center bg-bg-app/95 px-6">
          <p className="text-center t-caption text-text-primary">{edit.end_card.text}</p>
        </div>
      )}
    </>
  );
}

interface RenderedMediaProps {
  /** `result_url` of a succeeded job. The render already holds cuts, captions, zooms and the AI label. */
  src: string;
  time: number;
  playing: boolean;
  muted?: boolean;
  onSize?: SizeHandler;
}

/**
 * Engine mode: plays the MP4 the engine rendered, on the same clock. The whole
 * frame is shown, never cropped: the player takes the render's own shape (D28).
 */
export function RenderedMedia({ src, time, playing, muted = false, onSize }: RenderedMediaProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useFollowClock(videoRef, time, playing, src);
  return (
    <video
      ref={videoRef}
      src={src}
      muted={muted}
      playsInline
      preload="auto"
      onLoadedMetadata={(event) => reportSize(event.currentTarget, onSize)}
      className="size-full object-contain"
    />
  );
}
