// Cross-device linking helpers: pure code helpers, the link endpoints, and the
// player-facing text for their errors. Nothing here is required to play.
import { apiErrorMessage } from './api';
import { routes } from './apiRoutes';

// The same unambiguous alphabet as room and friend codes (no 0, O, 1, I, L).
export const LINK_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const LINK_CODE_LENGTH = 8;

/** Upper-cases and keeps only code-alphabet characters ("abcd-efgh" gives "ABCDEFGH"). */
export function normalizeLinkCode(input: unknown): string {
  return String(input == null ? '' : input)
    .toUpperCase()
    .split('')
    .filter((char) => LINK_CODE_ALPHABET.includes(char))
    .join('')
    .slice(0, LINK_CODE_LENGTH);
}

export function isLinkCode(value: unknown): boolean {
  const code = String(value == null ? '' : value);
  return code.length === LINK_CODE_LENGTH && code.split('').every((char) => LINK_CODE_ALPHABET.includes(char));
}

/** "ABCDEFGH" to "ABCD EFGH", easier to read out loud. */
export function formatLinkCode(code: unknown): string {
  const normalized = normalizeLinkCode(code);
  return normalized.length === LINK_CODE_LENGTH ? `${normalized.slice(0, 4)} ${normalized.slice(4)}` : normalized;
}

/** Friendly label for a device in the Devices list. */
export function deviceLabel(platform: string | null | undefined): string {
  if (platform === 'ios') return 'iPhone';
  if (platform === 'android') return 'Android';
  if (platform === 'web') return 'Web browser';
  return 'Device';
}

export interface GameCenterIdentity {
  playerId: string;
  publicKeyUrl: string;
  signature: string;
  salt: string;
  timestamp: number;
  [key: string]: unknown;
}

export const linkApi = {
  createCode: () => routes.linkCode(),
  join: (code: string) => routes.linkJoin(normalizeLinkCode(code)),
  /** Game Center auto-sync: only Apple's signed identity is sent. */
  platform: (identity: GameCenterIdentity) =>
    routes.claimPlatform({
      platform: 'ios',
      playerId: identity.playerId,
      publicKeyUrl: identity.publicKeyUrl,
      signature: identity.signature,
      salt: identity.salt,
      timestamp: identity.timestamp,
    }),
  devices: () => routes.linkDevices(),
  unlink: (id: string) => routes.unlinkDevice(id),
};

type ErrorLike = { code?: string; status?: number; message?: string } | null | undefined;

/** Friendly text for the error codes the link endpoints return. */
export function linkErrorMessage(error: ErrorLike): string {
  switch (error && error.code) {
    case 'bad_code':
      return 'That code looks wrong. It has 8 letters and numbers, no 0, 1, O or L.';
    case 'no_code':
      return 'That code was not found. Ask for a fresh one.';
    case 'expired':
      return 'That code has expired. Codes last 10 minutes.';
    case 'used':
      return 'That code was already used. Codes work once.';
    case 'self_code':
      return 'That is your own code! Use it on your other device.';
    case 'last_device':
      return 'This is your only linked device. Use “Delete my data” instead.';
    case 'no_device':
      return 'That device is not linked to you any more.';
    case 'rate_limited':
      return 'Slow down a moment, then try again.';
    case 'platform_mismatch':
      return 'This device is already tied to a different Game Center account.';
    case 'bad_signature':
    case 'stale_signature':
    case 'bad_identity':
      return 'Game Center could not confirm who you are. Try again in a moment.';
    case 'verify_unavailable':
    case 'conflict':
      return 'Could not sync with Game Center right now. Try again later.';
    case 'banned':
      return 'This dragon cannot sync right now.';
    case 'network':
      return error?.message || 'Dragons need internet for that.';
    default:
      return apiErrorMessage(error, 'Dragons could not link that right now.');
  }
}

/** What the player is told after a Game Center sign-in. "Apple devices" is literal: web and Android use a link code. */
export function gameCenterConfirmation(res: { merged?: boolean; nickname?: string } | null | undefined): { title: string; text: string } {
  if (res && res.merged) {
    return {
      title: `Welcome back, ${res.nickname || 'dragon'}!`,
      text: 'Your two dragons were joined. Nothing was lost. Your progress now follows you across your Apple devices.',
    };
  }
  return {
    title: 'Game Center is connected',
    text: 'Your progress now follows you across your Apple devices. Sign in to the same Game Center account on another iPhone or iPad and your dragon will be waiting.',
  };
}

/** The win sheet suggests a second device about every 10 wins, and never once the player has synced. */
export const SYNC_NUDGE_EVERY = 10;
export function syncNudgeDue(wins: unknown, alreadySynced: boolean): boolean {
  const n = Number(wins);
  return !alreadySynced && Number.isInteger(n) && n > 0 && n % SYNC_NUDGE_EVERY === 0;
}
