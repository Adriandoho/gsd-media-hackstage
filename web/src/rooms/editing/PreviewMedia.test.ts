import { describe, expect, it } from 'vitest';
import { followClock } from './PreviewMedia';

/**
 * A stand-in that behaves like a video element where it matters here: a seek
 * past the end lands on the end, the end pauses the video, and playing an
 * ended video starts it again from 0. `duration` NaN is a file whose
 * metadata has not loaded.
 */
function fakeVideo(currentTime: number, paused = true, duration = Number.NaN) {
  let position = currentTime;
  const video = {
    plays: 0,
    seeks: 0,
    duration,
    paused,
    get currentTime() {
      return position;
    },
    set currentTime(value: number) {
      video.seeks += 1;
      position = Number.isFinite(duration) ? Math.min(Math.max(value, 0), duration) : value;
      if (video.ended) video.paused = true;
    },
    get ended() {
      return Number.isFinite(duration) && position >= duration;
    },
    play: () => {
      video.plays += 1;
      if (video.ended) position = 0;
      video.paused = false;
      return Promise.resolve();
    },
    pause: () => {
      video.paused = true;
    },
    /** What the element does by itself between two ticks of the clock. */
    run(seconds: number) {
      if (video.paused) return;
      position = Number.isFinite(duration) ? Math.min(position + seconds, duration) : position + seconds;
      if (video.ended) video.paused = true;
    },
  };
  return video;
}

describe('followClock', () => {
  it('moves a paused file that starts at 0 to the clock', () => {
    // A new version was picked while paused at 0,73 s: the new MP4 loads at 0.
    const video = fakeVideo(0);
    followClock(video, 0.73, false);
    expect(video.currentTime).toBe(0.73);
    expect(video.paused).toBe(true);
  });

  it('leaves a playing video alone while it stays close to the clock', () => {
    const video = fakeVideo(1.1, false);
    followClock(video, 1.0, true);
    expect(video.currentTime).toBe(1.1);
    expect(video.paused).toBe(false);
  });

  it('pulls a playing video back when it drifts', () => {
    const video = fakeVideo(2.0, false);
    followClock(video, 1.0, true);
    expect(video.currentTime).toBe(1.0);
  });

  it('rests on the end card', () => {
    const video = fakeVideo(3.0, false);
    followClock(video, null, true);
    expect(video.paused).toBe(true);
    expect(video.currentTime).toBe(3.0);
  });
});

describe('followClock past the end of the file', () => {
  /** Plays the room's clock from `from` to `to` in animation frames, with the video running in between. */
  function playThrough(video: ReturnType<typeof fakeVideo>, from: number, to: number) {
    const step = 1 / 60;
    for (let clock = from; clock <= to; clock += step) {
      followClock(video, clock, true);
      video.run(step);
    }
  }

  it('plays the shorter version of a pair once and leaves it on its last frame', () => {
    // v2 is 3,93 s and v3 is 4,53 s: the clock of the pair runs to 4,53 s.
    const video = fakeVideo(0, true, 3.93);
    playThrough(video, 0, 4.53);
    expect(video.plays).toBe(1);
    expect(video.seeks).toBe(0);
    expect(video.currentTime).toBe(3.93);
    expect(video.paused).toBe(true);
    // The pair stops at its end. The short version is still on its last frame.
    followClock(video, 4.53, false);
    expect(video.plays).toBe(1);
    expect(video.seeks).toBe(0);
    expect(video.currentTime).toBe(3.93);
  });

  it('is not started again by a clock that stays past the end', () => {
    const video = fakeVideo(3.93, true, 3.93);
    for (let tick = 0; tick < 30; tick += 1) followClock(video, 4.05 + tick / 60, true);
    expect(video.plays).toBe(0);
    expect(video.seeks).toBe(0);
    expect(video.currentTime).toBe(3.93);
  });

  it('waits at its end when it ran a little ahead of the clock', () => {
    const video = fakeVideo(3.93, true, 3.93);
    followClock(video, 3.8, true);
    followClock(video, 3.9, true);
    expect(video.plays).toBe(0);
    expect(video.currentTime).toBe(3.93);
  });

  it('goes to the last frame once when the clock is moved past the end while paused', () => {
    const video = fakeVideo(1, true, 3.93);
    followClock(video, 4.2, false);
    followClock(video, 4.3, false);
    expect(video.seeks).toBe(1);
    expect(video.currentTime).toBe(3.93);
    expect(video.plays).toBe(0);
  });

  it('stops a playing video that is far from its end when the clock jumps past it', () => {
    const video = fakeVideo(1, false, 3.93);
    followClock(video, 4.2, true);
    expect(video.currentTime).toBe(3.93);
    expect(video.paused).toBe(true);
    expect(video.plays).toBe(0);
  });

  it('follows the clock again when it comes back inside the file', () => {
    const video = fakeVideo(3.93, true, 3.93);
    followClock(video, 4.4, true);
    // Paused, the cursor is dragged back to 2 s.
    followClock(video, 2, false);
    expect(video.currentTime).toBe(2);
    expect(video.paused).toBe(true);
    // Play from there.
    followClock(video, 2, true);
    expect(video.plays).toBe(1);
    expect(video.currentTime).toBe(2);
    expect(video.paused).toBe(false);
  });

  it('starts again from 0 when the pair is played again from its start', () => {
    const video = fakeVideo(3.93, true, 3.93);
    followClock(video, 0, true);
    expect(video.currentTime).toBe(0);
    expect(video.plays).toBe(1);
    expect(video.paused).toBe(false);
  });

  it('holds the last frame of a render a little shorter than its edit', () => {
    // One player: the edit says 4,53 s and the MP4 ends at 4,50 s.
    const video = fakeVideo(0, true, 4.5);
    playThrough(video, 0, 4.53);
    followClock(video, 4.53, false);
    expect(video.plays).toBe(1);
    expect(video.seeks).toBe(0);
    expect(video.currentTime).toBe(4.5);
  });

  it('holds the last frame of a picked clip shorter than the example edit', () => {
    // Examples mode: the second segment of the example edit reaches 7,20 s of the source, the clip is 6 s long.
    const video = fakeVideo(5.5, false, 6);
    playThrough(video, 5.5, 7.2);
    expect(video.plays).toBe(0);
    expect(video.currentTime).toBe(6);
    expect(video.paused).toBe(true);
  });

  it('keeps the old behaviour while the length of the file is unknown', () => {
    const video = fakeVideo(0);
    followClock(video, 4.2, true);
    expect(video.currentTime).toBe(4.2);
    expect(video.plays).toBe(1);
  });
});
