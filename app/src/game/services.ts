// Shared services for the screens: the one game audio (unlocked by the first tap or key) and the motion setting.
import { createAudio, type GameAudio } from '../brand/audio';
import { ART_URL } from '../platform/config';
import { createSceneLibrary, type SceneLibrary } from '../platform/sceneLibrary';
import type { LibraryScene } from '../platform/scenes';

let audio: GameAudio | null = null;

/** The gestures that may start sound. A touch only counts once the finger lifts (pointerup, touchend, click) on iOS. */
const UNLOCK_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;

/**
 * The one audio engine. It starts silent and unlocks on a tap or key press (browsers block sound before that). The
 * listeners stay for the life of the page: the phone can put sound back to sleep (a call, the app in the background),
 * and the next tap wakes it. Unlocking an engine that is already running does nothing.
 */
export function gameAudio(): GameAudio {
  if (audio) return audio;
  const a = createAudio();
  let manifestAsked = false;
  const unlock = (): void => {
    a.unlock();
    if (!manifestAsked) {
      manifestAsked = true;
      void a.loadManifest();
    }
  };
  for (const type of UNLOCK_EVENTS) window.addEventListener(type, unlock, { capture: true, passive: true });
  audio = a;
  return a;
}

/** For tests: replace or clear the audio. */
export function setGameAudio(a: GameAudio | null): void {
  audio = a;
}

/** True when motion should be off: the Motion setting says reduce, or it follows the system and the system says so. */
export function reducedMotion(): boolean {
  const motion = document.documentElement.dataset.motion ?? 'system';
  if (motion === 'reduce') return true;
  if (motion === 'full') return false;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

let library: SceneLibrary | null = null;
let libraryReady: Promise<unknown> | null = null;

/** The picture library: bundled scenes (offline) plus scenes streamed from the server in the background. */
export function sceneLibrary(): SceneLibrary {
  if (library) return library;
  library = createSceneLibrary({
    fetchImpl: (url, init) => fetch(url, init),
    storage: (() => {
      try {
        return localStorage;
      } catch {
        return null;
      }
    })(),
    caches: typeof caches === 'undefined' ? null : caches,
    remoteBase: ART_URL,
    subtle: typeof crypto === 'undefined' ? null : crypto.subtle,
  });
  return library;
}

/** Every picture the library knows (bundled ones at once), for the scrapbook. */
export async function libraryScenes(): Promise<LibraryScene[]> {
  const lib = sceneLibrary();
  await lib.loadBundled();
  return lib.all();
}

/** The same after asking for the online list (offline, the last copy of it stands), so the number of pictures is final. */
export async function listedScenes(): Promise<LibraryScene[]> {
  const lib = sceneLibrary();
  await lib.loadBundled();
  await lib.syncRemote();
  return lib.all();
}

/** For tests: replace or clear the library. */
export function setSceneLibrary(l: SceneLibrary | null): void {
  library = l;
  libraryReady = null;
}

let heldUrl: string | null = null;

/**
 * Downloads an online picture once and holds it in memory for the reveal (an object URL, let go at the next win). The art
 * host sends "do not store", so painting the picture from its own address would download it a second time while the tiles
 * are already turning. Nothing is written to the device. The wait is shorter than the win flow's own wait for a picture,
 * so on a slow connection a picture already on the device still shows.
 */
async function loadHeld(url: string, ms = 1300): Promise<string | null> {
  if (heldUrl) URL.revokeObjectURL(heldUrl);
  heldUrl = null;
  try {
    const res = await fetch(url, typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(ms) } : {});
    if (!res.ok) return null;
    heldUrl = URL.createObjectURL(await res.blob());
    return heldUrl;
  } catch {
    return null;
  }
}

/**
 * The next picture to show and where to paint it from, or null when there is none (offline with nothing bundled).
 * Online it may pick any picture and loads it now; if that does not load, an offline-safe one (bundled or saved) shows.
 */
export async function nextScene(): Promise<{ scene: LibraryScene; url: string } | null> {
  const lib = sceneLibrary();
  libraryReady ??= lib.loadBundled().then(() => void lib.syncRemote());
  await libraryReady;
  if (lib.all().length === 0) libraryReady = null; // nothing loaded (offline or a blip): try again at the next win
  const scene = lib.pick();
  if (!scene) return null;
  const url = await lib.urlFor(scene);
  if (url && (scene.source === 'bundled' || lib.isSaved(scene.id))) return { scene, url };
  const held = url ? await loadHeld(url) : null;
  if (held) return { scene, url: held };
  const safe = lib.available();
  const fallback = safe[Math.floor(Math.random() * safe.length)];
  const fallbackUrl = fallback ? await lib.urlFor(fallback) : null;
  return fallback && fallbackUrl ? { scene: fallback, url: fallbackUrl } : null;
}
