// Finds out which of the painted pictures (skins, marks and page decorations) have really loaded, and says so on the page.
//
// A picture is worn only while it is known to have loaded: the page carries a data attribute (data-skins, data-pics,
// data-decor) listing the groups whose pictures all did, and the CSS applies a group only under its name. A picture that
// is missing, was never cached while offline or is broken simply never gets its name, and the plain CSS look stays.
// Nothing waits for a picture and no tap ever does.

/** A group of pictures that is worn together (a skin, the six claw marks, the two flames). */
export interface ArtGroup {
  name: string;
  /** The files of the group for a theme (a group that looks the same in both gives the same files twice). */
  urls: (dark: boolean) => string[];
  /** Asked for at once at start (what Home and Play need); the rest a moment later, when the page is idle. */
  first?: boolean;
}

/** What the watcher needs from the page, so a test can fake it. */
export interface ArtHost {
  root: HTMLElement;
  /** Starts a load; calls back with whether the picture is usable. */
  load: (url: string, done: (ok: boolean) => void) => void;
}

/** The real page: an image is fetched and decoded in the background; nothing is shown from it here. */
export function pageHost(doc: Document = document): ArtHost {
  return {
    root: doc.documentElement,
    load: (url, done) => {
      const img = new Image();
      img.onload = () => done(img.naturalWidth > 0);
      img.onerror = () => done(false);
      img.src = url;
    },
  };
}

/** Runs `run` when the page is idle (within 2 s), or after a short wait where the browser has no idle callback (Safari). */
export function whenIdle(run: () => void): void {
  const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 400);
}

/**
 * Starts loading the groups for the page's theme and keeps `<html data-{attr}>` up to date with the names of the groups that
 * are ready, as they load. When the theme changes the other pictures are loaded and the list is rebuilt (the group is
 * left out until its pictures for the new theme are ready). Returns a function that stops watching.
 */
export function watchGroups(attr: string, groups: readonly ArtGroup[], host: ArtHost = pageHost(), later: (run: () => void) => void = whenIdle): () => void {
  const ready = new Map<string, boolean>(); // url -> loaded
  const asked = new Set<string>();
  const isDark = (): boolean => host.root.classList.contains('dark');
  const show = (): void => {
    const names = groups.filter((g) => g.urls(isDark()).every((u) => ready.get(u))).map((g) => g.name);
    if (names.length) host.root.dataset[attr] = names.join(' ');
    else delete host.root.dataset[attr];
  };
  const ask = (g: ArtGroup): void => {
    for (const url of g.urls(isDark())) {
      if (asked.has(url)) continue;
      asked.add(url);
      host.load(url, (ok) => {
        ready.set(url, ok);
        show();
      });
    }
  };
  const start = (): void => {
    for (const g of groups) if (g.first) ask(g);
    later(() => groups.forEach(ask));
    show();
  };
  start();
  if (typeof MutationObserver === 'undefined') return () => undefined;
  let dark = isDark();
  const watcher = new MutationObserver(() => {
    if (isDark() === dark) return;
    dark = isDark();
    start();
  });
  watcher.observe(host.root, { attributes: true, attributeFilter: ['class'] });
  return () => watcher.disconnect();
}
