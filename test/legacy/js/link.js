// Cross-device linking client helpers.
//
// Pure helpers first (unit-tested without a DOM or network), then thin API wrappers.
// Nothing here is required to play: the single-player game and the daily race work
// exactly as before with no linking at all.

import { api, apiErrorMessage } from './api.js';

// Same unambiguous alphabet as room + friend codes (no 0/O/1/I/L).
export const LINK_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const LINK_CODE_LENGTH = 8;

// Upper-cases and keeps only code-alphabet characters ("abcd-efgh" → "ABCDEFGH").
export function normalizeLinkCode(input) {
  return String(input == null ? '' : input)
    .toUpperCase()
    .split('')
    .filter((char) => LINK_CODE_ALPHABET.includes(char))
    .join('')
    .slice(0, LINK_CODE_LENGTH);
}

export function isLinkCode(value) {
  const code = String(value == null ? '' : value);
  return code.length === LINK_CODE_LENGTH && code.split('').every((char) => LINK_CODE_ALPHABET.includes(char));
}

// 'ABCDEFGH' → 'ABCD EFGH' — easier to read back to somebody out loud.
export function formatLinkCode(code) {
  const normalized = normalizeLinkCode(code);
  if (normalized.length !== LINK_CODE_LENGTH) return normalized;
  return `${normalized.slice(0, 4)} ${normalized.slice(4)}`;
}

// Friendly label for a device in the "Devices" list.
export function deviceLabel(platform) {
  if (platform === 'ios') return 'iPhone';
  if (platform === 'android') return 'Android';
  if (platform === 'web') return 'Web browser';
  return 'Device';
}

export const linkApi = {
  createCode: () => api.post('/link/code'),
  join: (code) => api.post('/link/join', { code: normalizeLinkCode(code) }),
  // Game Center auto-sync: Apple's signed identity → recognise / merge by account.
  platform: (identity) => api.post('/link/platform', {
    platform: 'ios',
    playerId: identity.playerId,
    publicKeyUrl: identity.publicKeyUrl,
    signature: identity.signature,
    salt: identity.salt,
    timestamp: identity.timestamp,
  }),
  devices: () => api.get('/link/devices'),
  unlink: (id) => api.del(`/link/devices/${encodeURIComponent(id)}`),
};

// Friendly text for the error codes the link endpoints return.
export function linkErrorMessage(error) {
  switch (error && error.code) {
    case 'bad_code':
      return 'That code looks wrong — 8 letters and numbers, no 0, 1, O or L.';
    case 'no_code':
      return 'That code was not found. Ask for a fresh one.';
    case 'expired':
      return 'That code has expired — codes last 10 minutes.';
    case 'used':
      return 'That code was already used — codes work once.';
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
      return error.message;
    default:
      return apiErrorMessage(error, 'Dragons could not link that right now.');
  }
}

// What the player is told after a Game Center sign-in (res = POST /link/platform's reply).
// "Apple devices" is literal: Game Center only syncs iPhone, iPad and Mac; web and Android use a link code.
export function gameCenterConfirmation(res) {
  if (res && res.merged) {
    return {
      title: `Welcome back, ${res.nickname || 'dragon'}!`,
      text: 'Your two dragons were joined — nothing was lost. Your progress now follows you across your Apple devices.',
    };
  }
  return {
    title: 'Game Center is connected',
    text: 'Your progress now follows you across your Apple devices. Sign in to the same Game Center account on another iPhone or iPad and your dragon will be waiting.',
  };
}

// The win sheet suggests a second device about every 10 wins, and never once the player has synced.
export const SYNC_NUDGE_EVERY = 10;
export function syncNudgeDue(wins, alreadySynced) {
  const n = Number(wins);
  return !alreadySynced && Number.isInteger(n) && n > 0 && n % SYNC_NUDGE_EVERY === 0;
}
