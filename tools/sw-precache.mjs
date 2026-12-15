// What the service worker precaches. Pure: takes the list of built files (paths inside app/dist, with forward
// slashes) and returns the precache list. The page is './' (never /index.html, and never /privacy.html and friends:
// the host redirects them, and a redirected response cannot answer a navigation).
import { createHash } from 'node:crypto';

/** Built files that are never precached under their own name. */
export const NEVER = new Set(['index.html', 'privacy.html', 'about.html', 'support.html', 'delete-data.html', 'sw.js', '_headers', 'precache.json', 'version.json']);

const EAGER = [
  /^assets\/[^/]+\.(js|css)$/, // every script and style the app can load, including lazy chunks and the generator worker
  /^reload-guard\.js$/,
  /^manifest\.webmanifest$/,
  // The two big install icons (512 px and maskable) are only read when the app is installed, which needs the network.
  /^(favicon\.ico|apple-touch-icon\.png|icon-192\.png)$/,
  /^art\/dragons\/[^/]+\.webp$/, // the ten dragon stills
  /^art\/mascot-head\.webp$/,
  /^fonts\/nunito-latin-wght\.woff2$/, // the one self-hosted font, so text looks right offline from the first launch
  // Only the Home wordmark and the two hero layers (the still): Home must look right offline. The one-piece
  // home-hero.webp is only a fallback and the animation sheets are cached after Home is first shown. The rest of
  // art/ui (the win frame, its peeking dragons and the illustrations) is cached the first time it is shown, so it
  // costs nothing at install.
  /^art\/ui\/(wordmark\.svg|home\/hero-(green|purple)\.webp)$/,
  // The dozing dragon shown when the phone is offline (too late to fetch it then) and the Scrapbook's padlock page.
  /^art\/ui\/(offline|scrapbook-locked)\.webp$/,
  // The painted skins Home and Play wear (amber and cream button, token, panel, shelf; light and dark). The other skins are cached when first shown.
  /^art\/ui\/skins\/(btn-amber|(btn-cream|token|panel|shelf)-(light|dark))\.webp$/,
  /^sounds\/(manifest\.json|puff\.mp3|music\.m4a)$/, // the wrong-dragon sound and the Home music, so both work from the first launch, offline too
  /^scenes\/(manifest\.json|[^/]+\.webp)$/, // the bundled win pictures, so a win offline has a picture from the first launch
  /^art\/marks\/claw-dark\.svg$/,
  // The page ground (both themes) and the corner leaf of Home and Levels. The win frames and the badges are cached when first shown.
  /^art\/ui\/decor\/(ground-(light|dark)|leaf-corner)\.webp$/,
  // The painted marks Play and the win sheet use (the flame flicker strip is cached when first shown). The flame PNGs
  // in art/ratings are not used by the client (the inline flame drawing is the fallback), so they are not precached.
  /^art\/ui\/marks\/(claw-[abc](-dark)?|puff-full|puff-spent|flame-earned|flame-unearned|tile-texture)\.webp$/,
];

/** The clean page URLs that are precached next to the game page. */
export const PAGES = ['./privacy', './about', './support'];

export function buildPrecache(files) {
  const list = files.filter((f) => !NEVER.has(f) && EAGER.some((re) => re.test(f))).sort();
  return ['./', ...PAGES, ...list.map((f) => './' + f)];
}

/** A version that changes only when a precached file (name or bytes) does. */
export function versionOf(list, readFile) {
  const hash = createHash('sha256');
  for (const entry of list) {
    hash.update(entry);
    if (!entry.endsWith('/') && !PAGES.includes(entry)) hash.update(readFile(entry.slice(2)));
  }
  return hash.digest('hex').slice(0, 12);
}
