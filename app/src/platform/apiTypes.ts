// Request and response shapes of the Worker API (/api/v1), from src/worker. Fields the client does not use yet
// are left as unknown.
import type { ProgressBlob } from '../core/progress';

export interface Health { ok: boolean; engine: number }
export interface TesterCheck { ok: boolean }
export interface NicknameOptions { options: string[]; customAllowed: boolean }
export interface RandomNickname { nickname: string }
export interface DeviceCreated { deviceId: string; deviceKey: string; nickname: string }
export interface DeviceInfo {
  deviceId: string;
  nickname: string;
  streak: number;
  bestStreak: number;
  dailyPlayed: number;
  h2h: unknown;
  /** Friends Live privacy switches. Missing on a server older than migration 0009. */
  showOnline?: boolean;
  allowChallenges?: boolean;
}
export interface Privacy { showOnline: boolean; allowChallenges: boolean }
/** At least one of the two; the server refuses an empty change. */
export type PrivacyChange = { showOnline: boolean; allowChallenges?: boolean } | { showOnline?: boolean; allowChallenges: boolean };
export interface NicknameSet { nickname: string }
export interface Deleted { deleted: true }

export interface DailyToday { date: string; n: number; regions: number[]; engine: number; serverNow: number }
export interface DailyStart { date: string; startToken: string; startedAt: number }
export interface DailySubmitBody { date: string; startToken: string; marks?: number[]; hints: number; mistakes: number; [key: string]: unknown }
export interface DailyResult {
  accepted: boolean;
  elapsedMs: number;
  penaltyMs: number;
  adjustedMs: number;
  rank: number;
  total: number;
  streak: number;
  bestStreak: number;
  flagged: boolean;
}
export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  elapsedMs: number;
  penaltyMs: number;
  adjustedMs: number;
  hints: number;
  mistakes: number;
}
export interface Leaderboard {
  date: string;
  scope: string;
  total: number;
  entries: LeaderboardEntry[];
  me: { rank: number; elapsedMs: number; penaltyMs: number; adjustedMs: number } | null;
}

export interface Friend {
  id: string;
  nickname: string;
  streak?: number;
  bestStreak?: number;
  playedToday?: boolean;
  vsMe?: { wins: number; losses: number };
  /** Friends Live: what the friend is doing, if they chose to be seen. Missing on an older server. */
  state?: 'online' | 'match' | null;
  /** Friends Live: the friend lets friends challenge them. Missing on an older server. */
  challengeable?: boolean;
  [key: string]: unknown;
}
/** A friend request to this player: the asker's id (to answer it) and public name, nothing more. */
export interface FriendRequest { id: string; nickname: string }
/** `requests` is missing on a server older than friend requests. */
export interface FriendsList { friendCode: string; friends: Friend[]; pendingChallenges: number; requests?: FriendRequest[] }
/** An add by code: a request for the other player to answer, or a friendship when they had already asked. */
export type FriendAdded = { added: true; friend: Friend } | { requested: true; friend: { nickname: string } };
export interface RequestAccepted { added: true; friend: Friend }
export interface RequestDeclined { declined: true }
export interface FriendRemoved { removed: true }
export interface FriendCode { friendCode: string }
/** Stored invitation states; `expired` is never stored, it is what a 410 answer reports. */
export type InviteState = 'pending' | 'deferred' | 'accepted' | 'declined' | 'canceled';
/** An invitation to this player. The fields after `n` are missing on a server older than Friends Live. */
export interface Challenge {
  roomCode: string;
  fromNickname: string;
  n?: number;
  fromId?: string;
  createdAt?: number;
  expiresAt?: number;
  state?: 'pending' | 'deferred';
  shownAt?: number | null;
  [key: string]: unknown;
}
/** This player's own invitation, as much as they may know about it. */
export interface OutgoingChallenge {
  roomCode: string;
  n: number;
  toId: string;
  toNickname: string;
  createdAt: number;
  expiresAt: number;
  status: 'sent' | 'shown' | 'deferred' | 'declined' | 'accepted';
}
export interface ChallengeList { challenges: Challenge[]; outgoing?: OutgoingChallenge[] }
export interface ChallengeAccepted { state: 'accepted'; roomCode: string; n: number }
export interface ChallengeState<S extends InviteState = InviteState> { state: S }
/** `POST /live/ticket`. The ticket lives 30 seconds and opens one socket; `poll` and `off` come with no ticket. */
export type LiveTicket =
  | { mode: 'ws'; ticket: string; expiresAt: number; renewS: number; leaseS: number }
  | { mode: 'poll' | 'off' };
/** Body of a 409 (`invite_conflict`) or 410 (`invite_expired`) answer of the invitation routes. */
export interface ChallengeRefused { error: 'invite_conflict' | 'invite_expired'; state: InviteState | 'expired' }
export interface ChallengeSent { roomCode: string; [key: string]: unknown }
export interface PlatformFriendsSynced { linked: number; [key: string]: unknown }

export interface RoomCreated { roomCode: string }
export interface LinkCode { code: string; expiresAt: number }
export interface LinkJoined { linked: true; nickname: string | null; deviceCount: number }
export interface LinkedDevice { id: string; [key: string]: unknown }
export interface LinkDevices { devices: LinkedDevice[]; count: number }
export interface Unlinked { unlinked: true; self: boolean }

export interface ProgressGet { progress: ProgressBlob | null; updatedAt: number }
export interface ProgressPut { progress: ProgressBlob; updatedAt: number }
export interface ProgressReset { reset: true; updatedAt: number; r: number }
