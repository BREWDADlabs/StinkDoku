import { useEffect } from 'preact/hooks';
import type { GameStore } from './store/types';
import { gameAudio } from './services';

/** The screens the music plays on: Home, and Settings (so a change to the music is heard at once). */
const MUSIC_SCREENS = ['home', 'settings'];

/**
 * The audio settings, applied the moment they change on ANY screen: the game sounds switch and volume, and the music switch
 * and volume (the music has its own, separate from the game sounds). The Settings screen is where they are changed, so they
 * must not wait for another screen to open.
 */
export function useAudioSettings(store: GameStore): void {
  const { sound } = store.settings.value;
  const { volume, music, musicVolume } = store.extras.value.prefs;
  useEffect(() => gameAudio().setEnabled(sound), [sound]);
  useEffect(() => gameAudio().setVolume(volume), [volume]);
  useEffect(() => gameAudio().setMusicVolume(musicVolume), [musicVolume]);
  useEffect(() => gameAudio().setMusicEnabled(music), [music]);
}

/**
 * The music. It plays while Home or Settings is showing and the Music setting is on, fades in and out, and starts at the
 * first tap (a browser or phone will not play sound before one). Moving between Home and Settings keeps it playing; leaving
 * for any other screen fades it out.
 */
export function useMusic(store: GameStore, screen: string): void {
  const on = store.extras.value.prefs.music && MUSIC_SCREENS.includes(screen);
  useEffect(() => {
    if (!on) return undefined;
    const audio = gameAudio();
    // `live` is false once this screen has gone: a start that was already on its way (a timer, or a slow decode) is undone.
    let live = true;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const start = (): void => {
      if (!live || document.hidden) return;
      void Promise.resolve(audio.startMusic()).then(() => {
        if (!live || document.hidden) audio.stopMusic(); // the track loaded after the app went away
      });
    };
    const afterTap = (): void => {
      // the first tap creates the sound engine; start just after
      const id = setTimeout(() => (timers.delete(id), start()), 250);
      timers.add(id);
    };
    // The music stops when the app or tab is no longer in front, and comes back with it.
    const onVisibility = (): void => (document.hidden ? audio.stopMusic() : start());
    start();
    window.addEventListener('pointerup', afterTap, { passive: true });
    window.addEventListener('keydown', afterTap, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      live = false;
      timers.forEach(clearTimeout);
      window.removeEventListener('pointerup', afterTap);
      window.removeEventListener('keydown', afterTap);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [on]);
  // Fade out only when the music should stop (not between Home and Settings, where `on` stays true).
  useEffect(() => {
    if (!on) gameAudio().stopMusic();
  }, [on]);
}
