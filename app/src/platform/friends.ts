// Friends helpers: pure code helpers, platform-id hashing, the friends endpoints
// and the text for their errors. If the server is unreachable the caller shows a message and the game carries on.
import { apiErrorMessage } from './api';
import { routes } from './apiRoutes';

export const FRIEND_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const FRIEND_CODE_LENGTH = 6;

export function normalizeFriendCode(input: unknown): string {
  return String(input == null ? '' : input)
    .toUpperCase()
    .split('')
    .filter((char) => FRIEND_CODE_ALPHABET.includes(char))
    .join('')
    .slice(0, FRIEND_CODE_LENGTH);
}

export function isFriendCode(value: unknown): boolean {
  const code = String(value == null ? '' : value);
  return code.length === FRIEND_CODE_LENGTH && code.split('').every((char) => FRIEND_CODE_ALPHABET.includes(char));
}

/** "ABC123" to "ABC 123". */
export function formatFriendCode(code: unknown): string {
  const normalized = normalizeFriendCode(code);
  return normalized.length === FRIEND_CODE_LENGTH ? `${normalized.slice(0, 3)} ${normalized.slice(3)}` : normalized;
}

export const PLATFORM_LABELS: Record<string, string> = { ios: 'Game Center', android: 'Play Games' };

export function platformLabel(platform: string): string {
  return PLATFORM_LABELS[platform] || 'your platform account';
}

/**
 * sha256("<platform>:<raw player id>") as lowercase hex. Only the hash is ever sent, so a raw Game Center or Play
 * Games id never leaves the device. Null when WebCrypto or the id is missing, so callers skip platform sync.
 */
export async function platformHash(platform: string, rawId: string | null | undefined): Promise<string | null> {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle || !rawId) return null;
  try {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(`${platform}:${rawId}`));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/**
 * The tag Game Center friends' team player ids are hashed with. It is the form the server stores for an account it
 * verified with Apple's signature (gcIdentityHash in src/worker/gamecenter.js), and the server matches friends only
 * on verified accounts.
 */
export const GC_FRIEND_TAG = 'gc-team';

/** The body for POST /friends/platform, or null when hashing is unavailable. Friend ids are hashed with `friendTag`. */
export async function buildPlatformSync(
  platform: string,
  selfPlayerId: string,
  friendPlayerIds: readonly string[] = [],
  friendTag: string = platform,
): Promise<{ platform: string; selfHash: string; friendHashes: string[] } | null> {
  const selfHash = await platformHash(platform, selfPlayerId);
  if (!selfHash) return null;
  const friendHashes: string[] = [];
  for (const id of friendPlayerIds) {
    const hash = await platformHash(friendTag, id);
    if (hash) friendHashes.push(hash);
  }
  return { platform, selfHash, friendHashes };
}

export const friendsApi = {
  list: () => routes.friendsList(),
  add: (code: string) => routes.addFriend(normalizeFriendCode(code)),
  remove: (id: string) => routes.removeFriend(id),
  acceptRequest: (id: string) => routes.acceptFriendRequest(id),
  declineRequest: (id: string) => routes.declineFriendRequest(id),
  rotateCode: () => routes.rotateFriendCode(),
  challenges: () => routes.challenges(),
  dismissChallenge: (code: string) => routes.dismissChallenge(code),
  challenge: (friendId: string, n = 6) => routes.h2hChallenge(friendId, n),
  syncPlatform: (payload: Record<string, unknown>) => routes.syncPlatformFriends(payload),
  friendsLeaderboard: (date: string, limit = 50) => routes.dailyLeaderboard(date, { scope: 'friends', limit }),
  randomNickname: () => routes.randomNickname(),
};

type ErrorLike = { code?: string; status?: number; message?: string } | null | undefined;

/** Friendly text for the error codes the friends endpoints return. */
export function friendErrorMessage(error: ErrorLike): string {
  switch (error && error.code) {
    case 'bad_code':
      return 'That code looks wrong. It has 6 letters and numbers, no 0, 1, O or L.';
    case 'no_code':
      return 'No dragon found with that code.';
    case 'already_friends':
      return 'You are already friends!';
    case 'self_code':
      return 'That is your own code!';
    case 'too_many_friends':
    case 'friend_list_full':
      return 'That friends list is full (100 dragons).';
    case 'rate_limited':
      return 'Slow down a moment, then try again.';
    case 'not_friends':
      return 'You can only challenge a friend.';
    case 'network':
      return error?.message || 'Dragons need internet for that.';
    default:
      return apiErrorMessage(error, 'Dragons could not do that right now.');
  }
}
