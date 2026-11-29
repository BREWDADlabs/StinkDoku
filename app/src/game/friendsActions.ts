// Friends actions: the friend list and code, add / remove / new code, incoming friend requests, and the incoming challenges.
// challengeFriend and acceptChallenge serve the classic Friends screen (screens/FriendsClassic.tsx). With Friends
// Live on (live/liveSwitch.ts), sending and joining a challenge go through live/inviteFlow.ts instead, which sets
// the open game aside first.
// Helpers are passed in so tests need no network. Every failure becomes a plain-language message.
import { t } from '../brand/strings';
import type { Challenge, FriendsList } from '../platform/apiTypes';
import { formatFriendCode, friendErrorMessage, friendsApi, isFriendCode, normalizeFriendCode } from '../platform/friends';
import { h2hIntent } from './h2hIntent';

export interface FriendsDeps {
  /**
   * `challenge` and `dismissChallenge` are called only by challengeFriend and acceptChallenge below (the classic
   * Friends screen). The live Friends screen must never reach them, and its tests check that through these fakes.
   */
  api: Pick<typeof friendsApi, 'list' | 'add' | 'remove' | 'acceptRequest' | 'declineRequest' | 'rotateCode' | 'challenges' | 'dismissChallenge' | 'challenge'>;
  /** Registers this device first when it has no online identity yet, so Friends works on a fresh install. */
  ensureIdentity: () => Promise<unknown>;
}

export const realFriendsDeps = (ensureIdentity: () => Promise<unknown>): FriendsDeps => ({ api: friendsApi, ensureIdentity });

export interface FriendsView extends FriendsList {
  challenges: Challenge[];
}

export interface Outcome {
  ok: boolean;
  message: string;
}

type ErrorLike = { code?: string; message?: string } | null | undefined;
const fail = (error: unknown): Outcome => ({ ok: false, message: friendErrorMessage(error as ErrorLike) });

export async function loadFriends(deps: FriendsDeps): Promise<FriendsView | Outcome> {
  try {
    await deps.ensureIdentity();
    const [list, incoming] = await Promise.all([deps.api.list(), deps.api.challenges()]);
    return { ...list, challenges: incoming?.challenges ?? [] };
  } catch (error) {
    return fail(error);
  }
}

export async function addFriend(deps: FriendsDeps, input: string): Promise<Outcome> {
  const code = normalizeFriendCode(input);
  if (!isFriendCode(code)) return { ok: false, message: t('msg.friendCodeLength') };
  try {
    const res = await deps.api.add(code);
    // Usually a request the other player answers; a friendship at once only when they had already asked.
    if (res && 'requested' in res) return { ok: true, message: t('msg.friendRequested') };
    return { ok: true, message: t('msg.friendAdded', { name: res?.friend?.nickname || t('msg.friend') }) };
  } catch (error) {
    return fail(error);
  }
}

/** Accepts a friend request: the two are friends from now on. */
export async function acceptRequest(deps: FriendsDeps, id: string, name: string): Promise<Outcome> {
  try {
    await deps.api.acceptRequest(id);
    return { ok: true, message: t('msg.friendAdded', { name: name || t('msg.friend') }) };
  } catch (error) {
    return (error as ErrorLike)?.code === 'no_request' ? { ok: true, message: t('msg.requestGone') } : fail(error);
  }
}

/** Declines a friend request. The asker is not told. */
export async function declineRequest(deps: FriendsDeps, id: string): Promise<Outcome> {
  try {
    await deps.api.declineRequest(id);
    return { ok: true, message: t('msg.requestDeclined') };
  } catch (error) {
    return fail(error);
  }
}

export async function removeFriend(deps: FriendsDeps, id: string, name: string): Promise<Outcome> {
  try {
    await deps.api.remove(id);
    return { ok: true, message: t('msg.friendRemoved', { name: name || t('msg.friend') }) };
  } catch (error) {
    return fail(error);
  }
}

export async function newFriendCode(deps: FriendsDeps): Promise<Outcome> {
  try {
    const res = await deps.api.rotateCode();
    return { ok: true, message: t('msg.newFriendCode', { code: formatFriendCode(res.friendCode) }) };
  } catch (error) {
    return fail(error);
  }
}

/** Challenges a friend to a 9x9 head-to-head race (the usual size; the board comes from the server's pool): the room is made, and the match screens host it. */
export async function challengeFriend(deps: FriendsDeps, id: string, name: string): Promise<Outcome> {
  try {
    const res = await deps.api.challenge(id, 9);
    h2hIntent.value = { kind: 'host', roomCode: res.roomCode, challenged: name };
    return { ok: true, message: t('msg.challengeSent', { name }) };
  } catch (error) {
    return fail(error);
  }
}

/** Accepts a challenge: the invite is used up, and the match screens join its room. */
export async function acceptChallenge(deps: FriendsDeps, roomCode: string): Promise<Outcome> {
  try {
    await deps.api.dismissChallenge(roomCode);
  } catch {
    /* the room can still be joined */
  }
  h2hIntent.value = { kind: 'join', roomCode };
  return { ok: true, message: '' };
}

/** "Add me on StinkDoku! My friend code is ABC 123" */
export const shareText = (code: string): string => `Add me on StinkDoku! My friend code is ${formatFriendCode(code)}`;
