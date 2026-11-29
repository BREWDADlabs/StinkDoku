import { useEffect } from 'preact/hooks';
import { ART_URL } from '../../platform/config';
import type { LibraryScene } from '../../platform/scenes';
import { gameAudio } from '../services';

/** How loud a picture's music sits under the Music volume (the same idea as the Home music's level). */
const SCENE_LEVEL = 0.6;

/**
 * The music that belongs to a picture (a scene with a `music` file): streamed from the art bucket while the picture is
 * showing, with a short fade, and never stored on the device. Silent when the Music setting is off or the picture has none.
 * It plays through the game's sound engine, into the music's own volume control, so the Music volume works on every
 * phone (iOS ignores the volume of a plain audio element) and the stream may start after the tap that won the board.
 */
export function useSceneMusic(scene: LibraryScene | null, musicOn: boolean, volume: number): void {
  const file = scene?.music;
  useEffect(() => {
    if (!file || !musicOn || typeof Audio === 'undefined') return undefined;
    const el = new Audio();
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.loop = true;
    el.src = ART_URL + file;
    const out = gameAudio().musicOutput();
    let gain: GainNode | null = null;
    let fade: ReturnType<typeof setInterval> | undefined;
    if (out) {
      try {
        gain = out.ctx.createGain();
        gain.gain.setValueAtTime(0, out.ctx.currentTime);
        gain.gain.linearRampToValueAtTime(SCENE_LEVEL, out.ctx.currentTime + 1);
        out.ctx.createMediaElementSource(el).connect(gain);
        gain.connect(out.bus);
      } catch {
        gain = null; // no routing here: the element plays on its own below
      }
    }
    if (!gain) {
      el.volume = 0;
      const target = SCENE_LEVEL * volume;
      fade = setInterval(() => {
        el.volume = Math.min(target, el.volume + 0.05);
        if (el.volume >= target) clearInterval(fade);
      }, 60);
    }
    void el.play()?.catch(() => undefined); // a blocked or failed stream is simply silent
    return () => {
      clearInterval(fade);
      el.pause();
      el.removeAttribute('src');
      gain?.disconnect();
    };
  }, [file, musicOn, volume]);
}
