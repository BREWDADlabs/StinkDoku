// One typed function per game route of src/worker/index.js. ROUTE_COVERAGE lists each route with the
// function that calls it; a test compares it with the Worker's own route table, so a new server route
// cannot be forgotten here. Not listed on purpose: the WebSocket routes (platform/h2hClient.ts and
// platform/liveClient.ts), the admin route and the tester sign-up routes (the client never calls them).
import { api } from './api';
import type * as T from './apiTypes';

const enc = encodeURIComponent;

export const routes = {
  health: () => api.get<T.Health>('/health', { auth: false }),
  nicknameOptions: () => api.get<T.NicknameOptions>('/nicknames/options', { auth: false }),
  randomNickname: () => api.get<T.RandomNickname>('/nicknames/random', { auth: false }),
  /** Is this today's tester code? Asked without the device credential; only the server knows the code. */
  testerCheck: (code: string) => api.post<T.TesterCheck>('/tester/check', { code }, { auth: false }),

  createDevice: (nickname?: string, platform?: string) =>
    api.post<T.DeviceCreated>('/device', { ...(nickname ? { nickname } : {}), ...(platform ? { platform } : {}) }, { auth: false }),
  getDevice: () => api.get<T.DeviceInfo>('/device'),
  deleteDevice: () => api.del<T.Deleted>('/device'),
  setNickname: (nickname: string) => api.put<T.NicknameSet>('/device/nickname', { nickname }),
  setPrivacy: (change: T.PrivacyChange) => api.put<T.Privacy>('/device/privacy', change),

  /** Today's board, or (with a date) yesterday's, for a race that was started before midnight UTC and is being resumed. */
  dailyToday: (date?: string) => api.get<T.DailyToday>(date ? `/daily/today?date=${enc(date)}` : '/daily/today'),
  dailyStart: (date: string) => api.post<T.DailyStart>('/daily/start', { date }),
  dailySubmit: (body: T.DailySubmitBody) => api.post<T.DailyResult>('/daily/submit', body),
  dailyLeaderboard: (date: string, o: { scope?: 'friends'; limit?: number } = {}) =>
    api.get<T.Leaderboard>(`/daily/leaderboard?date=${enc(date)}${o.scope ? `&scope=${o.scope}` : ''}&limit=${o.limit ?? 50}`),

  h2hCreateRoom: (n: number) => api.post<T.RoomCreated>('/h2h/rooms', { n }),
  h2hStats: () => api.get<Record<string, unknown>>('/h2h/stats'),
  h2hChallenge: (friendId: string, n: number) => api.post<T.ChallengeSent>('/h2h/challenge', { friendId, n }),

  friendsList: () => api.get<T.FriendsList>('/friends'),
  addFriend: (code: string) => api.post<T.FriendAdded>('/friends', { code }),
  acceptFriendRequest: (id: string) => api.post<T.RequestAccepted>(`/friends/requests/${enc(id)}/accept`),
  declineFriendRequest: (id: string) => api.post<T.RequestDeclined>(`/friends/requests/${enc(id)}/decline`),
  rotateFriendCode: () => api.post<T.FriendCode>('/friends/code/rotate'),
  syncPlatformFriends: (payload: Record<string, unknown>) => api.post<T.PlatformFriendsSynced>('/friends/platform', payload),
  challenges: () => api.get<T.ChallengeList>('/friends/challenges'),
  dismissChallenge: (code: string) => api.del<Record<string, unknown>>(`/friends/challenges/${enc(code)}`),
  acceptChallenge: (code: string) => api.post<T.ChallengeAccepted>(`/friends/challenges/${enc(code)}/accept`),
  declineChallenge: (code: string) => api.post<T.ChallengeState<'declined'>>(`/friends/challenges/${enc(code)}/decline`),
  deferChallenge: (code: string) => api.post<T.ChallengeState<'deferred'>>(`/friends/challenges/${enc(code)}/defer`),
  challengeShown: (code: string) => api.post<T.ChallengeState<'pending' | 'deferred'>>(`/friends/challenges/${enc(code)}/shown`),
  cancelChallenge: (code: string) => api.del<T.ChallengeState<'canceled'>>(`/h2h/challenge/${enc(code)}`),
  /** A single-use ticket for the live socket, or the mode alone when the socket is switched off. */
  liveTicket: () => api.post<T.LiveTicket>('/live/ticket'),
  removeFriend: (id: string) => api.del<T.FriendRemoved>(`/friends/${enc(id)}`),

  linkCode: () => api.post<T.LinkCode>('/link/code'),
  linkJoin: (code: string) => api.post<T.LinkJoined>('/link/join', { code }),
  claimPlatform: (payload: Record<string, unknown>) => api.post<Record<string, unknown>>('/link/platform', payload),
  linkDevices: () => api.get<T.LinkDevices>('/link/devices'),
  unlinkDevice: (id: string) => api.del<T.Unlinked>(`/link/devices/${enc(id)}`),

  getProgress: () => api.get<T.ProgressGet>('/progress'),
  putProgress: (progress: unknown, seq: number) => api.put<T.ProgressPut>('/progress', { progress, seq, delta: true }) /* delta: the stats are the gain since the last reply */,
  deleteProgress: () => api.del<T.ProgressReset>('/progress'),
};

export interface RouteCoverage {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** The path as written in src/worker/index.js (a dynamic part is :param). */
  path: string;
  fn: keyof typeof routes;
}

export const ROUTE_COVERAGE: readonly RouteCoverage[] = [
  { method: 'GET', path: '/api/v1/health', fn: 'health' },
  { method: 'GET', path: '/api/v1/nicknames/options', fn: 'nicknameOptions' },
  { method: 'GET', path: '/api/v1/nicknames/random', fn: 'randomNickname' },
  { method: 'POST', path: '/api/v1/tester/check', fn: 'testerCheck' },
  { method: 'POST', path: '/api/v1/device', fn: 'createDevice' },
  { method: 'GET', path: '/api/v1/device', fn: 'getDevice' },
  { method: 'DELETE', path: '/api/v1/device', fn: 'deleteDevice' },
  { method: 'PUT', path: '/api/v1/device/nickname', fn: 'setNickname' },
  { method: 'PUT', path: '/api/v1/device/privacy', fn: 'setPrivacy' },
  { method: 'GET', path: '/api/v1/daily/today', fn: 'dailyToday' },
  { method: 'POST', path: '/api/v1/daily/start', fn: 'dailyStart' },
  { method: 'POST', path: '/api/v1/daily/submit', fn: 'dailySubmit' },
  { method: 'GET', path: '/api/v1/daily/leaderboard', fn: 'dailyLeaderboard' },
  { method: 'POST', path: '/api/v1/h2h/rooms', fn: 'h2hCreateRoom' },
  { method: 'GET', path: '/api/v1/h2h/stats', fn: 'h2hStats' },
  { method: 'POST', path: '/api/v1/h2h/challenge', fn: 'h2hChallenge' },
  { method: 'GET', path: '/api/v1/friends', fn: 'friendsList' },
  { method: 'POST', path: '/api/v1/friends', fn: 'addFriend' },
  { method: 'POST', path: '/api/v1/friends/requests/:id/accept', fn: 'acceptFriendRequest' },
  { method: 'POST', path: '/api/v1/friends/requests/:id/decline', fn: 'declineFriendRequest' },
  { method: 'POST', path: '/api/v1/friends/code/rotate', fn: 'rotateFriendCode' },
  { method: 'POST', path: '/api/v1/friends/platform', fn: 'syncPlatformFriends' },
  { method: 'GET', path: '/api/v1/friends/challenges', fn: 'challenges' },
  { method: 'DELETE', path: '/api/v1/friends/challenges/:code', fn: 'dismissChallenge' },
  { method: 'POST', path: '/api/v1/friends/challenges/:code/accept', fn: 'acceptChallenge' },
  { method: 'POST', path: '/api/v1/friends/challenges/:code/decline', fn: 'declineChallenge' },
  { method: 'POST', path: '/api/v1/friends/challenges/:code/defer', fn: 'deferChallenge' },
  { method: 'POST', path: '/api/v1/friends/challenges/:code/shown', fn: 'challengeShown' },
  { method: 'DELETE', path: '/api/v1/h2h/challenge/:code', fn: 'cancelChallenge' },
  { method: 'POST', path: '/api/v1/live/ticket', fn: 'liveTicket' },
  { method: 'DELETE', path: '/api/v1/friends/:id', fn: 'removeFriend' },
  { method: 'POST', path: '/api/v1/link/code', fn: 'linkCode' },
  { method: 'POST', path: '/api/v1/link/join', fn: 'linkJoin' },
  { method: 'POST', path: '/api/v1/link/platform', fn: 'claimPlatform' },
  { method: 'GET', path: '/api/v1/link/devices', fn: 'linkDevices' },
  { method: 'DELETE', path: '/api/v1/link/devices/:id', fn: 'unlinkDevice' },
  { method: 'GET', path: '/api/v1/progress', fn: 'getProgress' },
  { method: 'PUT', path: '/api/v1/progress', fn: 'putProgress' },
  { method: 'DELETE', path: '/api/v1/progress', fn: 'deleteProgress' },
];
