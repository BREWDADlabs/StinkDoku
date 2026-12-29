// What the head-to-head screens draw from, and the plain words for how a match ended.
import { signal } from '@preact/signals';

export type Phase = 'idle' | 'searching' | 'waiting' | 'lobby' | 'countdown' | 'playing' | 'over';
export interface Player {
  slot: number;
  nickname: string;
  ready?: boolean;
  connected?: boolean;
  /** Friend challenge rooms: this player's app starts without a Ready tap. Missing in other rooms and from a v106 player. */
  auto?: boolean;
}
export interface Opponent {
  name: string;
  dragons: number;
  hearts: number;
  connected: boolean;
}
export interface H2hResult {
  won: boolean;
  lost: boolean;
  draw: boolean;
  reason: string;
}
export interface H2hState {
  phase: Phase;
  roomCode: string | null;
  slot: number | null;
  players: Player[];
  opponent: Opponent;
  challenged: string | null;
  result: H2hResult | null;
  /** The room was opened by a friend challenge, and which side this player is. Null for room codes and quick match. */
  challenge: 'host' | 'guest' | null;
  /** True when the room starts its countdown by itself (a challenge room where every seated player said auto). */
  auto: boolean;
  /** Why a challenge room is waiting: a countdown was called off, or the guest accepted and never arrived. */
  notice: 'not_connected' | 'guest_missing' | null;
}

/** What the exit hook is told when a session ends, however it ends. */
export interface ExitInfo {
  roomCode: string | null;
  challenge: 'host' | 'guest' | null;
  /** A match board was opened in this session (so the invitation is long settled). */
  started: boolean;
}

export const OPPONENT: Opponent = { name: 'Opponent', dragons: 0, hearts: 3, connected: true };
export const idleState = (): H2hState => ({ phase: 'idle', roomCode: null, slot: null, players: [], opponent: { ...OPPONENT }, challenged: null, result: null, challenge: null, auto: false, notice: null });
/** What the screens draw from. */
export const h2hState = signal<H2hState>(idleState());

const REASONS: Record<string, string> = {
  solved: 'all dragons tucked in',
  forfeit: 'forfeit',
  timeout: 'time ran out',
  disconnect: 'the other dragon dropped',
  abandoned: 'the room closed',
};
/** Plain words for how a match ended. */
export function reasonText(reason: string, won: boolean, lost: boolean): string {
  if (reason === 'solved' && lost) return 'the other dragon tucked them all in first';
  if (reason === 'out_of_hearts') return won ? 'Your opponent ran out of puff' : lost ? 'You ran out of puff' : 'out of puff';
  return REASONS[reason] ?? reason;
}
