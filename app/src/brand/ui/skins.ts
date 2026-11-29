// The painted 9-slice skins: buttons, tokens, panels, sheets, speech panels, the toolbar shelf and the Scrapbook mini
// frame. The look is in skins.css; this file lists the pictures and has artWatch.ts find out which really loaded
// (`<html data-skins="...">`). A skin that did not load leaves the plain CSS look (ui.css) as it is.
import { type ArtGroup, type ArtHost, watchGroups, whenIdle } from './artWatch';

/** The skins that come in a light and a dark picture; the page wears the one for its theme. */
export const THEMED_SKINS = ['btn-cream', 'token', 'panel', 'sheet', 'speech', 'tail', 'shelf', 'miniframe'] as const;
/** The skins that look the same in both themes. */
export const PLAIN_SKINS = ['btn-amber', 'btn-go', 'tile-amber', 'tile-locked'] as const;
/** What Home and Play need on a first launch with no network (tools/sw-precache.mjs precaches exactly these files). */
export const FIRST_SKINS = ['btn-amber', 'btn-cream', 'token', 'panel', 'shelf'] as const;

export type SkinName = (typeof THEMED_SKINS)[number] | (typeof PLAIN_SKINS)[number];
export type SkinHost = ArtHost;

const PATH = '/art/ui/skins/';

/** The file for a skin in a theme. */
export function skinUrl(name: SkinName, dark: boolean): string {
  return `${PATH}${(THEMED_SKINS as readonly string[]).includes(name) ? `${name}-${dark ? 'dark' : 'light'}` : name}.webp`;
}

const GROUPS: ArtGroup[] = [...THEMED_SKINS, ...PLAIN_SKINS].map((name) => ({
  name,
  urls: (dark) => [skinUrl(name, dark)],
  first: (FIRST_SKINS as readonly string[]).includes(name),
}));

/** Starts loading the skins and keeps `data-skins` on the page up to date. Returns a function that stops watching. */
export function watchSkins(host?: SkinHost, later: (run: () => void) => void = whenIdle): () => void {
  return watchGroups('skins', GROUPS, host, later);
}
