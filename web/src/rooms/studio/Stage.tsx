import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Player } from '../../components/Player';
import { Transport } from '../../components/Transport';
import { isSampleFile, type Workflow } from '../../data/studio';
import { aspectRatio, ratioLabel } from '../../lib/frame';
import type { PickedClip } from './studio';

/** Width divided by height of an upright 9:16 clip, used when a recipe's shape cannot be read. */
const UPRIGHT = 9 / 16;

const GAP = 12;
const CONTROL = 36;
const LINE = 16;
const LINE_GAP = 4;

/**
 * Box for a clip of `ratio` (width / height), fitted in the stage with the
 * whole frame on screen, never cropped. `below` is the height of everything
 * under the box, as a CSS sum. 640 px is the player in the 1440 × 900 frame. A wide clip is
 * held by the width of the stage.
 */
function fit(ratio: number, below: string): CSSProperties {
  const height = `min(640px, calc(100cqh - (${below})), calc(100cqw / ${ratio}))`;
  return { height, width: `calc(${height} * ${ratio})` };
}

/** Height of `lines` lines of note text under the last control. */
const notes = (lines: number) => lines * LINE + (lines - 1) * LINE_GAP;

/**
 * Plays one picked clip. The video element is the clock: the transport shows
 * its time and moves it. The length comes from the file, never from a guess.
 */
function usePlayback(src: string | null) {
  const ref = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setTime(0);
    setDuration(0);
    setPlaying(false);
  }, [src]);

  // The video reports its time a few times a second. While it plays, read it every frame.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      if (ref.current) setTime(ref.current.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // A recording without a length in its header reports Infinity. That is shown as unknown.
  const readDuration = (video: HTMLVideoElement) => setDuration(Number.isFinite(video.duration) ? video.duration : 0);

  return {
    ref,
    time,
    duration,
    playing,
    toggle() {
      const video = ref.current;
      if (!video) return;
      if (!video.paused) {
        video.pause();
        return;
      }
      if (video.ended || (duration > 0 && video.currentTime >= duration - 0.01)) video.currentTime = 0;
      void video.play().catch(() => undefined);
    },
    seek(next: number) {
      const video = ref.current;
      if (!video) return;
      video.currentTime = next;
      setTime(next);
    },
    readDuration,
    onTime: (video: HTMLVideoElement) => setTime(video.currentTime),
    setPlaying,
  };
}

/** The clip in the player, as far as the rest of the stage may use it. */
export interface StageClip {
  /** Where the clip is, in seconds from its start. */
  timeS: number;
  /** Length read from the file, in seconds. 0 until it is known. */
  durationS: number;
  /** Moves the clip to a time in seconds. Playback goes on if it was on. */
  seek: (timeS: number) => void;
}

interface StageProps {
  workflow: Workflow;
  /** The example clip picked from the disk for this recipe, or null. */
  clip: PickedClip | null;
  /** A project with a source may no longer replace it with a different clip. */
  locked: boolean;
  busy: boolean;
  /**
   * Shown between the player and the button, for example the list of shots, with its height as a CSS sum.
   * It gets the clip in the player, so it can move it, or null before a file is picked.
   */
  extras?: (playing: StageClip | null) => ReactNode;
  extrasHeight?: string;
  /** Opens the file dialog. The room decides what the picked file is for. */
  onPick: () => void;
  /** Adds this file as a candidate, without selecting it for editing. */
  onAdd: () => void;
}

/**
 * The middle of AI Studio: the prepared example of one recipe. The example
 * files are not in the site, so the creator picks the file from the disk
 * (decision of 12 Dec). Until then the stage asks for it by name. Nothing
 * here generates or renders.
 */
export function Stage({
  workflow,
  clip,
  locked,
  busy,
  extras,
  extrasHeight = '0px',
  onPick,
  onAdd,
}: StageProps) {
  const playback = usePlayback(clip?.url ?? null);
  // The shape of the picked clip, read from the file. Until then, the shape the catalogue gives.
  const [measured, setMeasured] = useState<{ url: string; ratio: number } | null>(null);
  const ratio = (clip && measured?.url === clip.url ? measured.ratio : aspectRatio(workflow.aspect)) ?? UPRIGHT;
  const shape = ratioLabel(ratio);

  const noteStyle: CSSProperties = { width: 'min(100cqw, 480px)' };
  const buttonStyle: CSSProperties = { width: 'min(100cqw, 360px)' };
  // Everything under the player: the transport, the extras, the button and the notes. The box that asks
  // for the file uses the same budget, so the player takes its place without a jump.
  const fixed = GAP + CONTROL + (extras ? GAP : 0) + GAP + CONTROL + GAP + notes(3);
  const box = fit(ratio, extras ? `${fixed}px + ${extrasHeight}` : `${fixed}px`);

  if (!clip) {
    return (
      <>
        <div
          style={box}
          className="flex shrink-0 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border-default bg-bg-surface px-8 text-center"
        >
          <h2 className="t-heading text-text-primary">
            {workflow.sample_file ? 'Alege exemplul pregătit' : 'Niciun clip pregătit'}
          </h2>
          <p className={`t-body text-text-secondary ${ratio < 1 ? 'max-w-[280px]' : 'max-w-[440px]'}`}>
            {workflow.sample_file ? (
              <>
                Exemplul {workflow.name} a fost făcut înainte și nu stă în site. Alege fișierul{' '}
                <span className="whitespace-nowrap">{workflow.sample_file}</span> de pe calculator ca să îl vezi aici.
              </>
            ) : (
              `Rețeta ${workflow.name} nu are încă un exemplu. Poți folosi un clip MP4 de pe calculator pentru previzualizare.`
            )}
          </p>
        </div>
        {extras?.(null)}
        <Button disabled={busy} onClick={onPick} style={buttonStyle}>
          {workflow.sample_file ? `Alege ${workflow.sample_file}` : 'Alege un clip MP4'}
        </Button>
        <p className="shrink-0 text-center t-label text-text-muted" style={noteStyle}>
          Fișierul rămâne în browser până îl adaugi în proiect. Aici nu se generează nimic.
        </p>
      </>
    );
  }

  const named = !workflow.sample_file || isSampleFile(workflow, clip.file.name);
  return (
    <>
      {/* The AI label is part of the player. */}
      <Player versionLabel={`${workflow.name} · exemplu`} versionTone="accent" style={box}>
        <video
          key={clip.url}
          ref={playback.ref}
          src={clip.url}
          playsInline
          preload="metadata"
          onLoadedMetadata={(event) => {
            const video = event.currentTarget;
            playback.readDuration(video);
            if (video.videoWidth > 0 && video.videoHeight > 0) {
              setMeasured({ url: clip.url, ratio: Number((video.videoWidth / video.videoHeight).toFixed(4)) });
            }
          }}
          onDurationChange={(event) => playback.readDuration(event.currentTarget)}
          onTimeUpdate={(event) => playback.onTime(event.currentTarget)}
          onPlay={() => playback.setPlaying(true)}
          onPause={() => playback.setPlaying(false)}
          onEnded={() => playback.setPlaying(false)}
          className="size-full object-contain"
        />
        {/* The clip was made before the demo, and the corner says so. A badge, so it reads over any footage. */}
        <Badge className="absolute right-3 bottom-3">
          {shape && shape !== '9:16' ? `Pregătit anterior · ${shape}` : 'Pregătit anterior'}
        </Badge>
      </Player>
      <Transport
        time={playback.time}
        duration={playback.duration}
        playing={playback.playing}
        onToggle={playback.toggle}
        onSeek={playback.seek}
        style={{ width: `max(320px, ${box.width})` }}
      />
      {extras?.({ timeS: playback.time, durationS: playback.duration, seek: playback.seek })}
      <Button disabled={busy || locked} onClick={onAdd} style={buttonStyle}>
        {busy ? 'Se încarcă…' : 'Adaugă ca variantă în proiect'}
      </Button>
      <div className="flex shrink-0 flex-col gap-1 text-center t-label text-text-muted" style={noteStyle}>
        <p>
          {locked
            ? 'Proiectul are deja o sursă. Creează un proiect nou pentru altă sursă.'
            : 'Revii la Brief și alegi ce variantă deschizi în Editing Room.'}
        </p>
        <p className="flex items-center justify-center gap-2">
          <span className={`min-w-0 truncate ${named ? '' : 'text-status-working'}`} title={clip.file.name}>
            {named
              ? `Fișier ales: ${clip.file.name}`
              : `Ai ales „${clip.file.name}”, nu „${workflow.sample_file}”.`}
          </span>
          <button type="button" disabled={busy} onClick={onPick} className="shrink-0 rounded-sm text-accent-text hover:underline">
            Alege alt fișier
          </button>
        </p>
      </div>
    </>
  );
}
