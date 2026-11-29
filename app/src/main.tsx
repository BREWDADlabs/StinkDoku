import { render } from 'preact';
import './brand/tokens.css';
import './brand/icons.css';
import './brand/dragon.css';
import './brand/ui/ui.css';
import './game/board/board.css';
import './game/play/play.css';
import './game/screens/home.css';
import './game/screens/levels.css';
import './game/art.css';
import './game/motion.css';
import './game/home/homeAnim.css';
import './brand/ui/skin-slices.css';
import './brand/ui/skins.css';
import './brand/ui/marks.css';
import './brand/ui/decor.css';
import { App } from './game/App';
import { bootGame } from './game/boot';
import { isReviewHash } from './game/review/reviewHash';
import { parking } from './game/live/parked';
import { hideSplash, isNative } from './platform/native';
import { lockZoom } from './platform/nativeZoom';
import { registerServiceWorker } from './platform/swRegister';
import { watchAway } from './platform/away';
import { watchBreath } from './brand/breath';
import { watchPictures } from './brand/ui/pictures';
import { watchSkins } from './brand/ui/skins';

watchAway(); // CSS loops pause while the app is in the background (game/motion.css)
watchBreath(); // every loop keeps still a few seconds after the last touch (brand/breath.ts)
watchPictures(); // the painted flames, puffs and claw marks, once loaded (brand/ui/marks.css)
watchSkins(); // the painted 9-slice skins are worn once their pictures have loaded (brand/ui/skins.css)

if (isNative) {
  document.documentElement.dataset.native = '1'; // the native root scrolls itself (see tokens.css)
  lockZoom(document);
}
const root = document.getElementById('app');
if (root) {
  if (import.meta.env.DEV && location.hash === '#/kit') {
    // Dev-only: the UI kit page. This branch is removed from the production build.
    void import('./brand/ui/KitScreen').then(({ KitScreen }) => render(<KitScreen />, root));
  } else if (isReviewHash(location.hash)) {
    // The hidden animation review page (also opened from the tester menu). Its code is loaded only here.
    void import('./game/review/AnimReview').then(({ mountAnimReview }) => mountAnimReview(root));
  } else {
    void bootGame().then(({ store, nav }) => {
      render(<App store={store} nav={nav} />, root);
      // Dev server only (app/e2e/parked.spec.ts parks and restores through it). This line is removed from the production build.
      if (import.meta.env.DEV) (window as unknown as { __sdDev?: unknown }).__sdDev = { store, nav, parking: parking() };
      (window as unknown as { __sdBooted?: boolean }).__sdBooted = true; // the reload guard in the page head watches for this
      // Native: the splash stays until the first frame is painted (launchAutoHide is off in capacitor.config.json).
      requestAnimationFrame(() => requestAnimationFrame(() => void hideSplash()));
      if (import.meta.env.PROD) void registerServiceWorker();
    }).catch((err: unknown) => {
      // The game could not start: never leave the splash up for ever. Say so, and let the player try again.
      console.error('StinkDoku could not start', err);
      root.textContent = 'StinkDoku could not start. Please close the app and open it again.';
      void hideSplash();
    });
    // If the start-up ever hangs without failing, the splash still goes away.
    setTimeout(() => void hideSplash(), 15000);
  }
}
