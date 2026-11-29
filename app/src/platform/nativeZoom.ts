// The phone apps never zoom the page: no pinch, no double-tap zoom, no zoom when a text field takes focus. A zoomed
// page cannot be put back (pinching is off in the app), so the player ends up stuck with part of the screen cut off.
// The website keeps the browser's zoom; the game's own Text size setting is the in-app way to make text bigger.
export const LOCKED_VIEWPORT = 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';

/** Sets the page's viewport so its scale is fixed at 1 (adds the tag if the page has none). */
export function lockZoom(doc: Document): void {
  let meta = doc.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) {
    meta = doc.createElement('meta');
    meta.name = 'viewport';
    doc.head.append(meta);
  }
  meta.setAttribute('content', LOCKED_VIEWPORT);
}
