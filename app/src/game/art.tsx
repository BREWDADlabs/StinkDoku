// The UI artwork: the pictures in app/static/art/ui, which `npm run art` copies in from the art repository.
// Everything here is decoration: empty alt text, and nothing a tap can land on. Styles are in art.css.
import { useEffect } from 'preact/hooks';
import { REGION_SLOTS, artSlot, two } from '../brand/artSlots';

/** The illustrations and their own pixel sizes (declared on the <img>, so the page does not jump when one loads). */
export const UI_ART = {
  loss: { w: 409, h: 505 },
  waiting: { w: 457, h: 497 },
  'scrapbook-empty': { w: 466, h: 508 },
  coach: { w: 252, h: 288 },
  offline: { w: 457, h: 497 },
  'scrapbook-locked': { w: 512, h: 512 },
} as const;
export type UiArtName = keyof typeof UI_ART;

const uiArtSrc = (name: string): string => `art/ui/${name}.webp`;

/** One illustration: loss (the elder swamp dragon, 04), waiting (dragon 02), empty Scrapbook and coach (dragon 03), offline (the green dragon dozing) and the padlock page of the Scrapbook. */
export function UiArt({ name }: { name: UiArtName }) {
  const { w, h } = UI_ART[name];
  return <img class={`ui-art ui-art-${name}`} src={uiArtSrc(name)} alt="" loading="lazy" decoding="async" draggable={false} width={w} height={h} />;
}

/** The win frame's layers are square, registered to each other, and this many pixels a side. */
export const WIN_FRAME_PX = 1000;
export const WIN_DRAGONS = REGION_SLOTS;
/** The dragon that peeks when there is no level number (the daily and other modes). */
export const WIN_DRAGON_DEFAULT = 3;

/**
 * Which dragon peeks over the frame, as its 1-based ART slot (the number in the win-dragon-NN file names): it follows
 * the level number through the nine dragons in palette order, so it changes from level to level.
 */
export function winFrameDragon(level: number | null | undefined): number {
  if (typeof level !== 'number' || !Number.isInteger(level) || level < 1) return WIN_DRAGON_DEFAULT;
  return artSlot((level - 1) % WIN_DRAGONS);
}

/** The plain orange wood frame: shown only if the dark-green frame of the current theme cannot be loaded. */
export const FALLBACK_FRAME = 'win-frame';

/** The dark-green carved frame for a theme (the same 1000 px registration as the dragon layers). */
const winFrameSrc = (dark: boolean): string => uiArtSrc(`decor/win-frame-${dark ? 'dark' : 'light'}`);

/** The three layers, bottom to top: the dragon behind the rail, the carved frame, the dragon's fingertips over it. */
export function winFrameLayers(dragon: number, dark = false): string[] {
  const nn = two(dragon);
  return [uiArtSrc(`win-dragon-${nn}-behind`), winFrameSrc(dark), uiArtSrc(`win-dragon-${nn}-tips`)];
}

const isDark = (): boolean => typeof document !== 'undefined' && document.documentElement.classList.contains('dark');

/** The carved frame around the revealed picture, with one dragon peeking from the lower right. */
export function WinFrame({ dragon }: { dragon: number }) {
  const dark = isDark();
  const fallback = uiArtSrc(FALLBACK_FRAME);
  return (
    <div class="win-frame" aria-hidden="true" data-dragon={dragon}>
      {winFrameLayers(dragon, dark).map((src) => (
        <img
          key={src}
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          width={WIN_FRAME_PX}
          height={WIN_FRAME_PX}
          // Only the carved frame has a stand-in; the check on the current src stops a loop if the stand-in fails too.
          onError={src === winFrameSrc(dark) ? (e) => void (e.currentTarget.src.endsWith(`${FALLBACK_FRAME}.webp`) || (e.currentTarget.src = fallback)) : undefined}
        />
      ))}
    </div>
  );
}

/**
 * The frame over the picture reveal. It is drawn only once the whole picture is up (never over the turning tiles);
 * its files are fetched as soon as the reveal starts, so they are ready when the last tile lands.
 */
export function WinFrameLayer({ shown, dragon }: { shown: boolean; dragon: number }) {
  useEffect(() => {
    if (typeof Image !== 'function') return;
    for (const src of winFrameLayers(dragon, isDark())) new Image().src = src;
  }, [dragon]);
  return shown ? <WinFrame dragon={dragon} /> : null;
}
