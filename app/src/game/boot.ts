// Starting the game: load storage, build the store and navigation, and apply the launch decision.
import { todayUTC } from '../core/puzzle';
import { t } from '../brand/strings';
import { showToast } from '../brand/ui';
import { loadCreds, onIdentityReset } from '../platform/api';
import { loadBuild, refreshApiBase } from '../platform/config';
import { minimizeApp, onAppResume, platform, statusBar } from '../platform/native';
import { loadExtras, loadSettings, onSaveAdopted, openSave, writeExtras, writeSave, writeSettings } from '../platform/save';
import { storage } from '../platform/storage';
import { installGlobalErrorHandlers } from './errors';
import { createPuzzleSource } from '../platform/gen';
import { decideLaunch, type Launch } from './launch';
import { createParking, setParking, type Parking } from './live/parked';
import { afterBootRace } from './live/parkedRace';
import { liveOn } from './live/liveSwitch';
import { startInvites, startLive } from './live/liveBoot';
import { setPuzzleSource, startCampaign } from './levelFlow';
import { createNav, type Nav } from './nav';
import { createGameStore } from './store/store';
import { effect } from '@preact/signals';
import { accountServices, createAccountServices, setAccountServices } from './accountServices';
import { watchLeaderboards } from './leaderboardWatch';
import { resumeRace, waitingRaceDate, watchRaceLog, watchRaceResend, watchRaceWin } from './race/controller';
import { watchAppearance } from './appearance';
import { createProgressSync, realSyncDeps, watchProgressSync } from './progressSync';
import { watchBadges } from './badgeWatch';
import { watchOnline } from './onlineWatch';
import { grantVeteranLessons } from './lessonsGrant';
import { watchReminder } from './reminder';
import type { GameStore, Persistence } from './store/types';

export const realPersistence: Persistence = {
  loadSave: openSave,
  writeSave,
  loadSettings,
  writeSettings,
  loadExtras,
  writeExtras,
};

/** Applies the launch decision to the store and navigation. */
export async function applyLaunch(launch: Launch, store: GameStore, nav: Nav): Promise<void> {
  // An unfinished game opens on Home too: its big button reads "Resume ..." (screens/Home.tsx).
  if (launch.kind === 'firstRun') {
    // A new player goes straight into level 1, where the coach teaches by playing. The stored flag is what
    // needsFirstRun (core/firstrun.ts) reads, so this happens once per install.
    storage.set('stinky-seen-how', '1');
    await startCampaign(store, 1);
    nav.reset('play');
  }
}

/**
 * What the app opens into. A game that was set aside for a friend match comes first: if the app was closed during
 * the match, the parked game is put back as it was and the usual launch decision is skipped.
 * One thing goes before it: a Daily Race started today and not finished (it runs on the server's clock and is never
 * paused). Then the parked game is left parked here, and startAccount deals with it after the race step
 * (live/parkedRace.ts). A parked game that is older than the normal save is not put back either ('superseded');
 * the usual launch decision then resumes the newer game.
 */
export async function launchGame(store: GameStore, nav: Nav, parked: Parking): Promise<Launch> {
  const racing = waitingRaceDate(store.save.value) !== null;
  if (!racing && (await parked.restore()).status === 'restored') return { kind: 'parked' };
  const launch = decideLaunch(store.save.value, storage.get, todayUTC());
  await applyLaunch(launch, store, nav);
  return launch;
}

/** Progress sync and the account helpers: a sync soon after boot, and after wins, setting changes and links. */
function startAccount(store: GameStore, nav: Nav, parked: Parking, waiting: boolean): void {
  const sync = createProgressSync(
    store,
    realSyncDeps(() => {
      showToast(t('sync.remoteReset'));
      if (store.mode.peek() === 'campaign' || store.mode.peek() === 'daily') void startCampaign(store, store.save.peek().unlocked);
    }),
  );
  setAccountServices(createAccountServices(sync, () => void startCampaign(store, 1).then(() => nav.reset('home')), store));
  onIdentityReset((_creds, lost) => {
    sync.identityReset();
    storage.remove('stinky-synced');
    if (lost) showToast(t('link.noLongerLinked'));
  });
  watchProgressSync(store, sync);
  watchLeaderboards(store);
  watchRaceWin(store, accountServices().race, effect);
  watchRaceLog(store, accountServices().race, effect);
  watchRaceResend(store, accountServices().race, {
    onOnline: (fn) => (window.addEventListener('online', fn), () => window.removeEventListener('online', fn)),
    onResume: onAppResume,
  });
  void resumeRace(store, accountServices().race).then((resumed) => afterBootRace({ resumed, waiting, store, nav, parked, watch: effect }));
  if (loadCreds()) setTimeout(() => void sync.now(), 1500);
}

export async function bootGame(): Promise<{ store: GameStore; nav: Nav; launch: Launch }> {
  installGlobalErrorHandlers();
  await storage.init();
  storage.onSaveError(() => showToast(t('msg.deviceFull'), 7000)); // once per full-device episode
  refreshApiBase();
  void loadBuild();
  const store = createGameStore({ persistence: realPersistence });
  onSaveAdopted((save) => {
    store.save.value = save; // another tab reset or deleted: show what is really stored
  });
  setPuzzleSource(
    createPuzzleSource({
      knownAttempt: (level) => store.extras.value.attempts[String(level)],
      onAttempt: (level, attempt) => {
        // Boards past level 1000 search for a solvable attempt; remember it so the search is not repeated.
        if (level > 1000 && store.extras.value.attempts[String(level)] !== attempt) {
          store.updateExtras((e) => ({ ...e, attempts: { ...e.attempts, [String(level)]: attempt } }));
        }
      },
    }),
  );
  const nav = createNav({ minimize: () => void minimizeApp() });
  grantVeteranLessons(store);
  const parked = createParking({ store, nav });
  setParking(parked);
  const raceWasWaiting = waitingRaceDate(store.save.value) !== null; // read before launch: launch may change the save
  const launch = await launchGame(store, nav, parked);
  watchReminder(store);
  watchOnline(store);
  if (liveOn()) {
    startLive(); // the live socket, only for a device that already has a credential
    startInvites(store, nav, () => accountServices().h2h);
  }
  startAccount(store, nav, parked, raceWasWaiting);
  watchAppearance(store);
  // Android draws the status bar over the dark brand color in both themes, so its clock and icons must be light.
  if (platform === 'android') void statusBar('dark');
  watchBadges(store);
  return { store, nav, launch };
}
