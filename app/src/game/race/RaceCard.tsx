// The race part of the Daily screen.
import { useState } from 'preact/hooks';
import { Icon } from '../../brand/Icon';
import { t } from '../../brand/strings';
import { Button, showToast } from '../../brand/ui';
import { todayUTC } from '../../core/puzzle';
import { accountServices } from '../accountServices';
import { useGame } from '../context';
import { useOnline } from '../useOnline';
import { beginRace, prepareRace, raceErrorMessage, resumeRace, waitingRaceDate, type RaceBoard, type RaceResultView } from './controller';
import { LeaderboardSheet } from './LeaderboardSheet';
import { ReadySheet, ResultStats } from './RaceSheets';
import { cueGo } from '../rewardCues';

/** False only when the browser says it is offline; a missing navigator counts as online. */
const online = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;

/** The race part of the Daily screen: start, resume, or today's result with the leaderboard. */
export function RaceCard() {
  const { store, nav } = useGame();
  const deps = accountServices().race;
  const [board, setBoard] = useState<RaceBoard | null>(null);
  const [lb, setLb] = useState(false);
  const net = useOnline();
  const save = store.save.value;
  const today = todayUTC();
  const result = save.raceResult && save.raceResult.date === today ? (save.raceResult as unknown as RaceResultView) : null;
  const racing = waitingRaceDate(save) !== null;
  const offline = (): void => showToast(raceErrorMessage({ code: 'network' }).message);
  const prepare = async (): Promise<void> => {
    if (!online()) return offline();
    const res = await prepareRace(deps);
    if ('board' in res) setBoard(res.board);
    else showToast(res.message);
  };
  // The answer to a start or a resume can come seconds later. If the player has gone Back in the meantime, the board is
  // not pushed over the screen they went to; the race is started and Resume on the Daily card picks it up.
  const go = async (): Promise<void> => {
    if (!board) return;
    const from = nav.current.value;
    const out = await beginRace(store, deps, board);
    setBoard(null);
    const here = nav.current.value === from;
    if (!out.ok || here) showToast(out.message);
    if (out.ok && here) {
      cueGo();
      nav.push('play');
    }
  };
  const resume = async (): Promise<void> => {
    if (!online()) return offline();
    const from = nav.current.value;
    if (await resumeRace(store, deps)) {
      if (nav.current.value === from) nav.push('play');
    } else showToast(raceErrorMessage({}).message);
  };
  return (
    <section class="settings-group" aria-label={t('race.resultCard')}>
      {result && <ResultStats result={result} />}
      {!net.online && !result && (
        <p class="note offline-note" role="status">
          {t('race.offlineNote')}
        </p>
      )}
      <Button variant={net.online || result ? 'primary' : 'secondary'} full onClick={() => (result ? setLb(true) : void (racing ? resume() : prepare()))}>
        <Icon name={result ? 'trophy' : 'race'} inline /> {t(result ? 'race.board' : racing ? 'race.resume' : 'race.start')}
      </Button>
      <ReadySheet open={board !== null} size={board ? Math.round(Math.sqrt(board.regions.length)) : 6} onGo={() => void go()} onClose={() => setBoard(null)} />
      <LeaderboardSheet open={lb} deps={deps} onClose={() => setLb(false)} />
    </section>
  );
}
