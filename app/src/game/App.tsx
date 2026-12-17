import { useAudioSettings, useMusic } from './homeMusic';
import { useEffect } from 'preact/hooks';
import { Toast } from '../brand/ui';
import { onAppPause, onAppResume, onBackButton, onPageVisibility } from '../platform/native';
import { GameCtx } from './context';
import { useEdgeSwipeBack } from './edgeSwipe';
import { ErrorBoundary } from './ErrorBoundary';
import { InviteSheet } from './live/InviteSheet';
import { UpdateBar } from './UpdateBar';
import type { Nav } from './nav';
import { SCREENS } from './screens';
import type { GameStore } from './store/types';
import { useCueSheets } from './rewardCues';

export interface AppProps {
  store: GameStore;
  nav: Nav;
}

/** The app shell: the current screen inside an error boundary, the toast area, the pop-up for a friend's challenge, and the system hooks (back, pause, resume). */
export function App({ store, nav }: AppProps) {
  useEffect(() => {
    const offBack = onBackButton(() => nav.back());
    const offPause = onAppPause(() => store.setVisible(false));
    const offResume = onAppResume(() => store.setVisible(true));
    // The game is saved when it leaves the screen, so it also listens to the page itself (setVisible may be told twice).
    const offPage = onPageVisibility((visible) => store.setVisible(visible));
    return () => {
      offBack();
      offPause();
      offResume();
      offPage();
    };
  }, [store, nav]);
  const screen = nav.current.value;
  useAudioSettings(store);
  useCueSheets();
  useMusic(store, screen);
  useEdgeSwipeBack(nav);
  // A screen always opens at its top: without this, one opened from the bottom of a scrolled Home starts part-way down.
  useEffect(() => {
    for (const scroller of [window, document.getElementById('app')]) {
      if (typeof scroller?.scrollTo === 'function') scroller.scrollTo(0, 0);
    }
  }, [screen]);
  const Screen = SCREENS[screen];
  return (
    <GameCtx.Provider value={{ store, nav }}>
      <ErrorBoundary>
        <Screen />
      </ErrorBoundary>
      {screen !== 'play' && <UpdateBar />}
      <InviteSheet />
      <Toast />
    </GameCtx.Provider>
  );
}
