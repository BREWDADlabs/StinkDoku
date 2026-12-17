// The race result on the play screen.
import { useState } from 'preact/hooks';
import { accountServices } from '../accountServices';
import { useGame } from '../context';
import { raceResult, raceSending, raceSendFailed, raceSendFailure, submitRace } from './controller';
import { LeaderboardSheet } from './LeaderboardSheet';
import { RaceDoneSheet, RaceSendFailedSheet } from './RaceSheets';
import { practicePuzzle } from '../../core/practice';
import { todayUTC } from '../../core/puzzle';

/** On the play screen of a race: nothing until the result arrives (or Retry when sending failed), then the result and a way to the board. */
export function RaceDone() {
  const { store, nav } = useGame();
  const [board, setBoard] = useState(false);
  const result = raceResult.value;
  if (store.mode.value !== 'race') return null;
  if (!result) {
    if (!raceSendFailed.value || !store.race.value) return null;
    const leave = (): void => {
      store.setRace(null);
      nav.reset('home');
    };
    // Nothing to send again: a practice puzzle is offered, as on the Daily screen.
    const practice = (): void => {
      leave();
      store.startPlay({ mode: 'daily', puzzle: practicePuzzle(), date: todayUTC() });
      nav.push('play');
    };
    return <RaceSendFailedSheet onPractice={practice} failure={raceSendFailure.value} sending={raceSending.value} onRetry={() => void submitRace(store, accountServices().race)} onHome={leave} />;
  }
  const back = (): void => {
    store.setRace(null);
    nav.reset('home'); // Daily goes on top of Home, so Back from it has somewhere to go
    nav.push('daily');
  };
  const home = (): void => {
    store.setRace(null);
    nav.reset('home');
  };
  return board ? (
    <LeaderboardSheet open deps={accountServices().race} onClose={() => setBoard(false)} />
  ) : (
    <RaceDoneSheet result={result} onBoard={() => setBoard(true)} onBack={back} onHome={home} />
  );
}
