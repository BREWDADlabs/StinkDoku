import { createContext } from 'preact';
import { useContext } from 'preact/hooks';
import type { Nav } from './nav';
import type { GameStore } from './store/types';

export interface GameContext {
  store: GameStore;
  nav: Nav;
}

export const GameCtx = createContext<GameContext | null>(null);

/** The store and navigation for the screen being drawn. Throws when used outside <App>. */
export function useGame(): GameContext {
  const ctx = useContext(GameCtx);
  if (!ctx) throw new Error('useGame must be used inside <App>');
  return ctx;
}
