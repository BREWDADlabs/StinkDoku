// Optional platform sign-in (Game Center / Play Games) through the app's own small Capacitor plugin, GameServices. Every call RESOLVES and never throws, reporting available:false
// with a reason when there is no store-side setup, so the game never blocks on sign-in.
import { call, plugin, platformKind } from './nativeBridge';

type Obj = Record<string, unknown>;
type GamePlugin = Record<'isAvailable' | 'signIn' | 'signOut' | 'getIdentity' | 'getFriends', () => unknown>;
const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object';

async function run(method: keyof GamePlugin, missing: Obj, failed: Obj): Promise<Obj> {
  const GS = plugin<GamePlugin>('GameServices');
  if (!GS) return missing;
  const result = await call(() => GS[method]());
  return isObj(result) ? result : failed;
}

export const gameServices = {
  /** -> { available, platform, reason } */
  async isAvailable(): Promise<Obj> {
    const GS = plugin<GamePlugin>('GameServices');
    if (!GS) return { available: false, platform: platformKind(), reason: 'web' };
    const result = await call(() => GS.isAvailable());
    if (isObj(result) && typeof result.available === 'boolean') return result;
    return { available: false, platform: platformKind(), reason: 'unavailable' };
  },
  /** -> { signedIn, displayName, playerId, reason } */
  signIn: (): Promise<Obj> => run('signIn', { signedIn: false, reason: 'web' }, { signedIn: false, reason: 'unavailable' }),
  /** -> { signedOut, reason } (Game Center cannot be signed out programmatically) */
  signOut: (): Promise<Obj> => run('signOut', { signedOut: false, reason: 'web' }, { signedOut: false, reason: 'unavailable' }),
  /** -> { ok, playerId, publicKeyUrl, signature, salt, timestamp }: Apple's signed proof for the server's identity check. */
  getIdentity: (): Promise<Obj> => run('getIdentity', { ok: false, reason: 'web' }, { ok: false, reason: 'unavailable' }),
  /** -> { friends: [{ playerId, teamPlayerId, displayName }] } (`teamPlayerId` on iOS only) */
  async getFriends(): Promise<{ friends: Obj[] }> {
    const GS = plugin<GamePlugin>('GameServices');
    if (!GS) return { friends: [] };
    const result = await call(() => GS.getFriends());
    return isObj(result) && Array.isArray(result.friends) ? (result as { friends: Obj[] }) : { friends: [] };
  },
};
