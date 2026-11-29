import { useEffect, useRef, useState } from 'preact/hooks';
import type { Clip } from '../../brand/animMath';
import { START, advance, stepBy, type Pos } from './reviewMath';

export interface Playback {
  pos: Pos;
  /** The page clock (ms), for the small tiles that play on their own. */
  now: number;
  playing: boolean;
  speed: number;
  loop: boolean;
  toggle(): void;
  step(dir: 1 | -1): void;
  setSpeed(speed: number): void;
  setLoop(loop: boolean): void;
}

/** The review page's own frame stepper: one frame loop for the page, separate from the game's shared ticker. */
export function usePlayback(clip: Clip | undefined, autoplay: boolean): Playback {
  const [pos, setPos] = useState<Pos>(START);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(autoplay);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(true);
  const live = useRef({ clip, playing, speed, loop });
  live.current = { clip, playing, speed, loop };
  // A newly chosen clip starts from its first step.
  useEffect(() => {
    setPos(START);
    setPlaying(autoplay);
  }, [clip, autoplay]);
  useEffect(() => {
    if (pos.done) setPlaying(false);
  }, [pos.done]);
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (): void => {
      const t = performance.now();
      const dt = Math.min(100, t - last); // a stalled page does not jump ahead
      last = t;
      setNow(t);
      const l = live.current;
      if (l.clip && l.playing) setPos((p) => advance(l.clip as Clip, p, dt * l.speed, l.loop));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return {
    pos,
    now,
    playing,
    speed,
    loop,
    toggle() {
      if (!playing && pos.done) setPos(START); // play again from the start
      setPlaying(!playing);
    },
    step(dir) {
      setPlaying(false);
      if (clip) setPos((p) => stepBy(clip, p, dir, loop));
    },
    setSpeed,
    setLoop,
  };
}
